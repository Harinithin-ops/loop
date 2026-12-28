-- Apply after the existing authorization migrations.
BEGIN;

-- Keep one row per direction, preferring accepted then pending records.
WITH duplicates AS (
  SELECT id, row_number() OVER (
    PARTITION BY "senderId", "receiverId"
    ORDER BY CASE status WHEN 'accepted' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
      "createdAt" DESC NULLS LAST, id
  ) AS position
  FROM public.follow_requests
)
DELETE FROM public.follow_requests WHERE id IN (SELECT id FROM duplicates WHERE position > 1);

CREATE UNIQUE INDEX IF NOT EXISTS loop_follow_direction_key ON public.follow_requests ("senderId", "receiverId");

-- Crossed pending requests express mutual consent.
UPDATE public.follow_requests AS request
SET status = 'accepted'
WHERE request.status = 'pending' AND EXISTS (
  SELECT FROM public.follow_requests AS reverse
  WHERE reverse."senderId" = request."receiverId" AND reverse."receiverId" = request."senderId"
    AND reverse.status IN ('pending', 'accepted')
);

UPDATE public.messages SET "createdAt" = 'epoch'::timestamptz WHERE "createdAt" IS NULL;

CREATE INDEX IF NOT EXISTS loop_messages_conversation_page_idx
  ON public.messages ("senderId", "receiverId", "createdAt" DESC, id DESC);
CREATE INDEX IF NOT EXISTS loop_messages_received_page_idx
  ON public.messages ("receiverId", "senderId", "createdAt" DESC, id DESC);
CREATE INDEX IF NOT EXISTS loop_posts_feed_idx ON public.posts ("createdAt" DESC, id DESC);
CREATE INDEX IF NOT EXISTS loop_reels_feed_idx ON public.reels ("createdAt" DESC, id DESC);
CREATE INDEX IF NOT EXISTS loop_stories_expiry_idx ON public.stories ("expiresAt");

CREATE OR REPLACE FUNCTION public.loop_conversation_page(
  partner_id uuid, before_time timestamptz DEFAULT NULL, before_id uuid DEFAULT NULL
) RETURNS TABLE (id uuid, "senderId" uuid, content text, "createdAt" timestamptz, "isRead" boolean, status text)
LANGUAGE sql STABLE SET search_path = '' AS $function$
  SELECT m.id, m."senderId", m.content, m."createdAt", m."isRead", m.status
  FROM public.messages m
  WHERE ((m."senderId" = (SELECT auth.uid()) AND m."receiverId" = partner_id)
    OR (m."receiverId" = (SELECT auth.uid()) AND m."senderId" = partner_id))
    AND (before_time IS NULL OR (m."createdAt", m.id) < (before_time, before_id))
  ORDER BY m."createdAt" DESC, m.id DESC
  LIMIT 50
$function$;

CREATE OR REPLACE FUNCTION public.loop_chat_list(open_partner uuid DEFAULT NULL)
RETURNS TABLE (partner_id uuid, name text, username text, avatar text, connected boolean,
  unread bigint, latest_at timestamptz, messages jsonb)
LANGUAGE sql STABLE SET search_path = '' AS $function$
  WITH actor AS (SELECT auth.uid() AS id),
  connections AS (
    SELECT CASE WHEN f."senderId" = actor.id THEN f."receiverId" ELSE f."senderId" END AS partner_id
    FROM public.follow_requests f CROSS JOIN actor
    WHERE f.status = 'accepted' AND actor.id IN (f."senderId", f."receiverId")
  ), peers AS (
    SELECT connections.partner_id FROM connections
    UNION SELECT m."receiverId" FROM public.messages m, actor WHERE m."senderId" = actor.id
    UNION SELECT m."senderId" FROM public.messages m, actor WHERE m."receiverId" = actor.id
  )
  SELECT peers.partner_id, p.full_name::text, p.username::text, p.avatar_url::text,
    EXISTS (SELECT FROM connections WHERE connections.partner_id = peers.partner_id),
    incoming.unread, recent.latest_at, coalesce(recent.messages, '[]'::jsonb)
  FROM peers CROSS JOIN actor
  LEFT JOIN public.profiles p ON p.id = peers.partner_id
  CROSS JOIN LATERAL (
    SELECT count(*) AS unread FROM public.messages m
    WHERE m."senderId" = peers.partner_id AND m."receiverId" = actor.id AND m."isRead" IS NOT TRUE
  ) incoming
  CROSS JOIN LATERAL (
    SELECT max(page."createdAt") AS latest_at,
      jsonb_agg(to_jsonb(page) ORDER BY page."createdAt", page.id) AS messages
    FROM (
      SELECT * FROM public.loop_conversation_page(peers.partner_id)
      LIMIT CASE WHEN peers.partner_id = open_partner THEN 50 ELSE 1 END
    ) page
  ) recent
  WHERE peers.partner_id IS NOT NULL
  ORDER BY recent.latest_at DESC NULLS LAST, peers.partner_id
$function$;

CREATE OR REPLACE FUNCTION public.loop_read_visible_messages(message_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  changed integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  IF coalesce(cardinality(message_ids), 0) NOT BETWEEN 1 AND 50 THEN RAISE invalid_parameter_value; END IF;
  UPDATE public.messages SET "isRead" = true, status = 'read'
  WHERE id = ANY(message_ids) AND "receiverId" = (SELECT auth.uid()) AND "isRead" IS NOT TRUE;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END
$function$;

REVOKE ALL ON FUNCTION public.loop_conversation_page(uuid,timestamptz,uuid),
  public.loop_chat_list(uuid), public.loop_read_visible_messages(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.loop_conversation_page(uuid,timestamptz,uuid),
  public.loop_chat_list(uuid), public.loop_read_visible_messages(uuid[]) TO authenticated;

-- Public reads are limited to profile fields displayed in the application.
DROP POLICY IF EXISTS loop_public_profile_summary ON public.profiles;
CREATE POLICY loop_public_profile_summary ON public.profiles FOR SELECT TO anon, authenticated USING (true);
REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;
DO $columns$
DECLARE columns text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO columns
  FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles';
  EXECUTE format('REVOKE SELECT (%s) ON public.profiles FROM PUBLIC, anon, authenticated', columns);
END
$columns$;
GRANT SELECT (id, full_name, username, avatar_url, bio) ON public.profiles TO anon, authenticated;
CREATE OR REPLACE FUNCTION public.loop_own_contact()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $function$
  SELECT to_jsonb(profile)->>'gmail' FROM public.profiles profile WHERE profile.id = (SELECT auth.uid())
$function$;
REVOKE ALL ON FUNCTION public.loop_own_contact() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.loop_own_contact() TO authenticated;

CREATE OR REPLACE FUNCTION public.loop_change_follow_request(
  request_action text, request_id uuid DEFAULT NULL, target_user_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  actor uuid := auth.uid();
  partner uuid := target_user_id;
  changed_id uuid;
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;

  IF request_action IN ('accept', 'reject') THEN
    SELECT "senderId" FROM public.follow_requests
      WHERE id = request_id AND "receiverId" = actor AND status = 'pending'
      INTO partner;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSIF request_action IS NULL OR request_action NOT IN ('send', 'cancel', 'unfollow') THEN
    RAISE invalid_parameter_value;
  END IF;
  IF partner IS NULL OR partner = actor THEN RAISE invalid_parameter_value; END IF;

  -- Serialize both directions of each pair, including when neither row exists yet.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'loop-follow:' || least(actor, partner)::text || ':' || greatest(actor, partner)::text, 0
  ));

  CASE request_action
    WHEN 'send' THEN
      SELECT id INTO changed_id FROM public.follow_requests
      WHERE "senderId" = partner AND "receiverId" = actor AND status = 'pending';
      IF FOUND THEN
        UPDATE public.follow_requests SET status = 'accepted' WHERE id = changed_id;
        INSERT INTO public.follow_requests ("senderId", "receiverId", status)
          VALUES (actor, partner, 'accepted')
          ON CONFLICT ("senderId", "receiverId") DO UPDATE SET status = 'accepted';
        RETURN changed_id;
      END IF;
      SELECT id FROM public.follow_requests
        WHERE "senderId" = actor AND "receiverId" = partner
        ORDER BY CASE status WHEN 'accepted' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, "createdAt" DESC, id
        LIMIT 1 INTO changed_id;
      IF NOT FOUND THEN
        INSERT INTO public.follow_requests ("senderId", "receiverId", status)
          VALUES (actor, partner, 'pending') RETURNING id INTO changed_id;
      ELSE
        UPDATE public.follow_requests SET status = 'pending'
          WHERE id = changed_id AND status IS DISTINCT FROM 'accepted' AND status IS DISTINCT FROM 'pending';
      END IF;
    WHEN 'cancel' THEN
      DELETE FROM public.follow_requests
        WHERE "senderId" = actor AND "receiverId" = partner AND status = 'pending';
    WHEN 'unfollow' THEN
      DELETE FROM public.follow_requests WHERE status = 'accepted' AND (
        ("senderId" = actor AND "receiverId" = partner) OR ("senderId" = partner AND "receiverId" = actor)
      );
    WHEN 'reject' THEN
      UPDATE public.follow_requests SET status = 'rejected'
        WHERE id = request_id AND "senderId" = partner AND "receiverId" = actor AND status = 'pending'
        RETURNING id INTO changed_id;
    WHEN 'accept' THEN
      UPDATE public.follow_requests SET status = 'accepted'
        WHERE id = request_id AND "senderId" = partner AND "receiverId" = actor AND status = 'pending'
        RETURNING id INTO changed_id;
      IF FOUND THEN
        UPDATE public.follow_requests SET status = 'accepted'
          WHERE "senderId" = actor AND "receiverId" = partner;
        IF NOT FOUND THEN
          INSERT INTO public.follow_requests ("senderId", "receiverId", status) VALUES (actor, partner, 'accepted');
        END IF;
      END IF;
  END CASE;
  RETURN changed_id;
END
$function$;

-- Match existing installations, which may use text or UUID content IDs.
DO $comments$
DECLARE content_id_type text;
BEGIN
  SELECT format_type(atttypid, atttypmod) INTO STRICT content_id_type
    FROM pg_attribute WHERE attrelid = 'public.posts'::regclass AND attname = 'id' AND NOT attisdropped;
  EXECUTE format('CREATE TABLE IF NOT EXISTS public.post_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id %s NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
)', content_id_type);
END
$comments$;
CREATE INDEX IF NOT EXISTS loop_comments_page_idx ON public.post_comments(post_id, created_at DESC, id DESC);
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.post_comments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.post_comments TO anon, authenticated;
GRANT INSERT (post_id, author_id, content) ON public.post_comments TO authenticated;
DROP POLICY IF EXISTS loop_comments_read ON public.post_comments;
DROP POLICY IF EXISTS loop_comments_add ON public.post_comments;
CREATE POLICY loop_comments_read ON public.post_comments FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY loop_comments_add ON public.post_comments FOR INSERT TO authenticated
  WITH CHECK (author_id = (SELECT auth.uid()));

DO $reactions$
DECLARE subject text; content_id_type text;
BEGIN
  FOREACH subject IN ARRAY ARRAY['post','reel'] LOOP
    SELECT format_type(atttypid, atttypmod) INTO STRICT content_id_type
      FROM pg_attribute WHERE attrelid = ('public.' || subject || 's')::regclass AND attname = 'id' AND NOT attisdropped;
    EXECUTE format('CREATE TABLE IF NOT EXISTS public.%1$I (
      item_id %3$s NOT NULL REFERENCES public.%2$I(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
      PRIMARY KEY(item_id, user_id)
    )', subject || '_reactions', subject || 's', content_id_type);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', subject || '_reactions');
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', subject || '_reactions');
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.%I TO authenticated', subject || '_reactions');
    EXECUTE format('DROP POLICY IF EXISTS own_reaction ON public.%I', subject || '_reactions');
    EXECUTE format('CREATE POLICY own_reaction ON public.%I TO authenticated
      USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()))', subject || '_reactions');
  END LOOP;
END
$reactions$;

DROP FUNCTION IF EXISTS public.loop_reaction_counts(text,uuid[]);
CREATE OR REPLACE FUNCTION public.loop_reaction_counts(item_type text, item_ids text[])
RETURNS TABLE (item_id text, likes bigint, liked boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $function$
BEGIN
  IF coalesce(cardinality(item_ids), 0) > 100 THEN RAISE invalid_parameter_value; END IF;
  IF item_type = 'post' THEN
    RETURN QUERY SELECT r.item_id::text, count(*), coalesce(bool_or(r.user_id = auth.uid()), false)
      FROM public.post_reactions r WHERE r.item_id::text = ANY(item_ids) GROUP BY r.item_id;
  ELSIF item_type = 'reel' THEN
    RETURN QUERY SELECT r.item_id::text, count(*), coalesce(bool_or(r.user_id = auth.uid()), false)
      FROM public.reel_reactions r WHERE r.item_id::text = ANY(item_ids) GROUP BY r.item_id;
  ELSE RAISE invalid_parameter_value;
  END IF;
END
$function$;
REVOKE ALL ON FUNCTION public.loop_reaction_counts(text,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loop_reaction_counts(text,text[]) TO anon, authenticated;

-- New story uploads are private. Signed URLs are capped at the remaining story lifetime.
INSERT INTO storage.buckets(id, name, public) VALUES ('story-media', 'story-media', false)
ON CONFLICT (id) DO UPDATE SET public = false;
DROP POLICY IF EXISTS loop_story_media_read ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_write ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_read_guard ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_insert_guard ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_update_guard ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_delete_guard ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_insert ON storage.objects;
DROP POLICY IF EXISTS loop_story_media_delete ON storage.objects;
CREATE POLICY loop_story_media_read_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (bucket_id <> 'story-media');
CREATE POLICY loop_story_media_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id <> 'story-media' OR (
    owner_id = (SELECT auth.uid())::text AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  ));
CREATE POLICY loop_story_media_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (bucket_id <> 'story-media') WITH CHECK (bucket_id <> 'story-media');
CREATE POLICY loop_story_media_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (bucket_id <> 'story-media' OR owner_id = (SELECT auth.uid())::text);
CREATE POLICY loop_story_media_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'story-media' AND owner_id = (SELECT auth.uid())::text);
CREATE POLICY loop_story_media_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'story-media' AND owner_id = (SELECT auth.uid())::text);

-- Trusted cleanup uses the Storage API so object bytes and metadata are removed together.
CREATE OR REPLACE FUNCTION public.loop_expired_story_objects()
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $function$
  SELECT objects.name FROM storage.objects
  WHERE bucket_id = 'story-media' AND created_at < now() - interval '24 hours'
    AND NOT EXISTS (
      SELECT FROM public.stories s WHERE s."mediaUrl" = objects.name AND s."expiresAt" > now()
    )
  ORDER BY created_at
  LIMIT 100
$function$;
REVOKE ALL ON FUNCTION public.loop_expired_story_objects() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loop_expired_story_objects() TO service_role;

CREATE OR REPLACE FUNCTION public.loop_stamp_story()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NOT EXISTS (
        SELECT FROM storage.objects object
        WHERE object.bucket_id = 'story-media' AND object.name = NEW."mediaUrl"
          AND object.owner_id = auth.uid()::text AND object.created_at > now() - interval '1 hour'
      ) THEN RAISE invalid_parameter_value; END IF;
      NEW."createdAt" := now();
      NEW."expiresAt" := NEW."createdAt" + interval '24 hours';
    ELSE
      NEW."createdAt" := OLD."createdAt";
      NEW."expiresAt" := OLD."expiresAt";
      NEW."mediaUrl" := OLD."mediaUrl";
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.loop_stamp_story() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS loop_stamp_story ON public.stories;
CREATE TRIGGER loop_stamp_story BEFORE INSERT OR UPDATE ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public.loop_stamp_story();

DO $publication$
BEGIN
  IF EXISTS (SELECT FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications') THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.notifications;
  END IF;
END
$publication$;

NOTIFY pgrst, 'reload schema';
COMMIT;
