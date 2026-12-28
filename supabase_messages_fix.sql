-- Apply in the Supabase SQL editor before deploying the authenticated clients.
BEGIN;

CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "senderId" uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  "receiverId" uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL,
  "createdAt" timestamptz DEFAULT now(),
  "isRead" boolean DEFAULT false,
  status text DEFAULT 'sent'
);

CREATE TABLE IF NOT EXISTS public.follow_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "senderId" uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  "receiverId" uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text DEFAULT 'pending',
  "createdAt" timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS verified boolean NOT NULL DEFAULT false;

-- Retain messages from installations that used either naming convention.
DO $migration$
DECLARE
  column_pair record;
  has_legacy boolean;
  has_canonical boolean;
BEGIN
  FOR column_pair IN
    SELECT * FROM (VALUES
      ('sender_id', 'senderId'),
      ('receiver_id', 'receiverId'),
      ('created_at', 'createdAt'),
      ('is_read', 'isRead')
    ) AS names(legacy, canonical)
  LOOP
    SELECT EXISTS (
      SELECT FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'messages' AND column_name = column_pair.legacy
    ) INTO has_legacy;
    CONTINUE WHEN NOT has_legacy;
    SELECT EXISTS (
      SELECT FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'messages' AND column_name = column_pair.canonical
    ) INTO has_canonical;

    IF NOT has_canonical THEN
      EXECUTE format('ALTER TABLE public.messages RENAME COLUMN %I TO %I', column_pair.legacy, column_pair.canonical);
    ELSE
      EXECUTE format('ALTER TABLE public.messages ALTER COLUMN %I DROP NOT NULL', column_pair.legacy);
      IF column_pair.canonical = 'isRead' THEN
        EXECUTE format(
          'UPDATE public.messages SET %1$I = coalesce(%1$I, false) OR coalesce(%2$I, false) WHERE %2$I IS TRUE',
          column_pair.canonical, column_pair.legacy
        );
      ELSE
        EXECUTE format('UPDATE public.messages SET %1$I = %2$I WHERE %1$I IS NULL AND %2$I IS NOT NULL',
          column_pair.canonical, column_pair.legacy);
      END IF;
    END IF;
  END LOOP;
END
$migration$;

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS "senderId" uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "receiverId" uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "createdAt" timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS "isRead" boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'sent';
ALTER TABLE public.messages
  ALTER COLUMN "createdAt" SET DEFAULT now(),
  ALTER COLUMN "isRead" SET DEFAULT false,
  ALTER COLUMN status SET DEFAULT 'sent';
UPDATE public.messages SET "isRead" = true, status = 'read'
WHERE "isRead" IS TRUE OR status = 'read';

CREATE INDEX IF NOT EXISTS loop_messages_participants_idx ON public.messages ("senderId", "receiverId", "createdAt");
CREATE INDEX IF NOT EXISTS loop_messages_unread_idx ON public.messages ("receiverId") WHERE "isRead" IS NOT TRUE;
CREATE INDEX IF NOT EXISTS loop_follow_sender_idx ON public.follow_requests ("senderId", "receiverId", status);
CREATE INDEX IF NOT EXISTS loop_follow_receiver_idx ON public.follow_requests ("receiverId", status);
CREATE INDEX IF NOT EXISTS loop_push_user_idx ON public.push_subscriptions (user_id) WHERE verified;

-- Protect profile IDs that own private rows through foreign keys.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS loop_profile_insert_guard ON public.profiles;
DROP POLICY IF EXISTS loop_profile_update_guard ON public.profiles;
DROP POLICY IF EXISTS loop_profile_delete_guard ON public.profiles;
DROP POLICY IF EXISTS loop_profile_own_insert ON public.profiles;
DROP POLICY IF EXISTS loop_profile_own_update ON public.profiles;
CREATE POLICY loop_profile_insert_guard ON public.profiles AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY loop_profile_update_guard ON public.profiles AS RESTRICTIVE FOR UPDATE
  USING ((SELECT auth.uid()) = id) WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY loop_profile_delete_guard ON public.profiles AS RESTRICTIVE FOR DELETE
  USING ((SELECT auth.uid()) = id);
CREATE POLICY loop_profile_own_insert ON public.profiles FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY loop_profile_own_update ON public.profiles FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = id) WITH CHECK ((SELECT auth.uid()) = id);

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Existing permissive policies combine with OR, so replace every policy on these tables.
DO $policies$
DECLARE
  policy record;
  relation text;
  columns text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['messages', 'follow_requests', 'push_subscriptions'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', relation);
    SELECT string_agg(quote_ident(column_name), ', ')
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = relation
      INTO columns;
    EXECUTE format('REVOKE ALL (%s) ON public.%I FROM PUBLIC, anon, authenticated, service_role', columns, relation);
    FOR policy IN SELECT tablename, policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = relation
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', policy.policyname, policy.tablename);
    END LOOP;
  END LOOP;
END
$policies$;

-- The updated API uses caller tokens. Retire the old service-role routes at cutover.
GRANT SELECT ON public.messages, public.follow_requests TO authenticated;
GRANT INSERT ("senderId", "receiverId", content) ON public.messages TO authenticated;
GRANT SELECT, DELETE ON public.push_subscriptions TO service_role;

CREATE POLICY loop_messages_select ON public.messages FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IN ("senderId", "receiverId"));
CREATE POLICY loop_messages_insert ON public.messages FOR INSERT TO authenticated
  WITH CHECK (
    "senderId" = (SELECT auth.uid()) AND "receiverId" <> "senderId" AND length(btrim(content)) > 0
    AND EXISTS (
      SELECT 1 FROM public.follow_requests AS connection
      WHERE connection.status = 'accepted' AND (
        (connection."senderId" = messages."senderId" AND connection."receiverId" = messages."receiverId")
        OR (connection."receiverId" = messages."senderId" AND connection."senderId" = messages."receiverId")
      )
    )
  );
CREATE POLICY loop_follow_select ON public.follow_requests FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IN ("senderId", "receiverId"));

-- Keep status and read state consistent and prevent a late delivery receipt from undoing a read.
CREATE OR REPLACE FUNCTION public.loop_message_receipt(
  receipt_status text, message_id uuid DEFAULT NULL, chat_user_id uuid DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF receipt_status IS NULL OR receipt_status NOT IN ('read', 'delivered')
    OR (message_id IS NULL AND (chat_user_id IS NULL OR receipt_status <> 'read'))
    OR (message_id IS NOT NULL AND chat_user_id IS NOT NULL)
  THEN RAISE invalid_parameter_value; END IF;

  UPDATE public.messages AS message
  SET "isRead" = receipt_status = 'read' OR coalesce(message."isRead", false) OR coalesce(message.status = 'read', false),
      status = CASE
        WHEN receipt_status = 'read' OR message."isRead" IS TRUE OR message.status = 'read' THEN 'read'
        ELSE 'delivered'
      END
  WHERE message."receiverId" = actor
    AND (receipt_status = 'read' OR (message."isRead" IS NOT TRUE AND message.status IS DISTINCT FROM 'read'))
    AND (
    (message_id IS NOT NULL AND message.id = message_id)
    OR (message_id IS NULL AND message."senderId" = chat_user_id AND message."isRead" IS NOT TRUE)
  );
  -- A repeated delivery receipt for an already-read message still belongs to this recipient.
  RETURN FOUND OR (
    message_id IS NOT NULL AND EXISTS (
      SELECT FROM public.messages AS message WHERE message.id = message_id AND message."receiverId" = actor
    )
  );
END
$function$;

-- Acceptance creates the reciprocal connection in the same transaction.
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

-- Profiles display aggregate counts without granting access to other users' request rows.
CREATE OR REPLACE FUNCTION public.loop_follow_counts(profile_id uuid)
RETURNS TABLE (followers bigint, following bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $function$
  SELECT count(DISTINCT "senderId") FILTER (WHERE "receiverId" = profile_id),
         count(DISTINCT "receiverId") FILTER (WHERE "senderId" = profile_id)
  FROM public.follow_requests
  WHERE status = 'accepted' AND profile_id IN ("senderId", "receiverId");
$function$;

CREATE OR REPLACE FUNCTION public.loop_register_push_subscription(
  subscription_endpoint text, subscription_p256dh text, subscription_auth text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF subscription_endpoint IS NULL OR length(subscription_endpoint) > 2048
    OR subscription_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$'
    OR subscription_p256dh IS NULL OR subscription_p256dh !~ '^[A-Za-z0-9_-]{87}=?$'
    OR subscription_auth IS NULL OR subscription_auth !~ '^[A-Za-z0-9_-]{22}(==)?$'
  THEN RAISE invalid_parameter_value; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('loop-push:' || subscription_endpoint, 0));
  IF EXISTS (
    SELECT 1 FROM public.push_subscriptions WHERE endpoint = subscription_endpoint AND verified AND user_id <> actor
  ) THEN RAISE insufficient_privilege; END IF;

  UPDATE public.push_subscriptions SET p256dh = subscription_p256dh, auth = subscription_auth,
    user_id = actor, verified = true
    WHERE id = (
      SELECT id FROM public.push_subscriptions WHERE endpoint = subscription_endpoint
      ORDER BY verified DESC, id LIMIT 1
    );
  IF NOT FOUND THEN
    INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, verified)
      VALUES (actor, subscription_endpoint, subscription_p256dh, subscription_auth, true);
  END IF;
END
$function$;

REVOKE ALL ON FUNCTION public.loop_message_receipt(text, uuid, uuid),
  public.loop_change_follow_request(text, uuid, uuid), public.loop_follow_counts(uuid),
  public.loop_register_push_subscription(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loop_message_receipt(text, uuid, uuid),
  public.loop_change_follow_request(text, uuid, uuid), public.loop_follow_counts(uuid),
  public.loop_register_push_subscription(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.loop_follow_counts(uuid) TO anon;

-- Postgres Changes can publish DELETE identifiers without a participant check.
-- Send private invalidation events and let RLS protect the subsequent reads.
CREATE OR REPLACE FUNCTION public.loop_notify_private_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  sender uuid;
  recipient uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    sender := OLD."senderId";
    recipient := OLD."receiverId";
  ELSE
    sender := NEW."senderId";
    recipient := NEW."receiverId";
  END IF;

  IF TG_TABLE_NAME = 'messages' AND TG_OP = 'INSERT' THEN
    PERFORM realtime.send(jsonb_build_object('id', NEW.id), 'received',
      'loop-private:nav:' || recipient::text, true);
  END IF;
  IF sender IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb, 'changed', 'loop-private:messages:' || sender::text, true);
    PERFORM realtime.send('{}'::jsonb, 'changed', 'loop-private:nav:' || sender::text, true);
  END IF;
  IF recipient IS NOT NULL AND recipient IS DISTINCT FROM sender THEN
    PERFORM realtime.send('{}'::jsonb, 'changed', 'loop-private:messages:' || recipient::text, true);
    PERFORM realtime.send('{}'::jsonb, 'changed', 'loop-private:nav:' || recipient::text, true);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Loop private Realtime notification failed (%)', SQLSTATE;
  RETURN NULL;
END
$function$;

REVOKE ALL ON FUNCTION public.loop_notify_private_change() FROM PUBLIC, anon, authenticated;

DO $realtime$
DECLARE
  relation text;
BEGIN
  IF EXISTS (SELECT FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH relation IN ARRAY ARRAY['messages', 'follow_requests', 'push_subscriptions'] LOOP
      IF EXISTS (SELECT FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = relation) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', relation);
      END IF;
    END LOOP;
  END IF;

  -- Hosted projects may reserve ownership of realtime.messages for a managed role.
  -- Keep private Postgres Changes disabled when we cannot install topic policies.
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL
    AND EXISTS (
      SELECT FROM pg_class WHERE oid = to_regclass('realtime.messages')
        AND pg_has_role(current_user, relowner, 'USAGE')
    )
  THEN
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS loop_private_event_guard ON realtime.messages;
    DROP POLICY IF EXISTS loop_private_event_read ON realtime.messages;
    DROP POLICY IF EXISTS loop_private_event_write_guard ON realtime.messages;

    CREATE POLICY loop_private_event_guard ON realtime.messages AS RESTRICTIVE FOR SELECT
      USING (
        topic NOT LIKE 'loop-private:%'
        OR (topic = (SELECT realtime.topic()) AND topic IN (
          'loop-private:messages:' || (SELECT auth.uid())::text,
          'loop-private:nav:' || (SELECT auth.uid())::text
        ))
      );
    CREATE POLICY loop_private_event_read ON realtime.messages FOR SELECT TO authenticated
      USING (topic = (SELECT realtime.topic()) AND topic IN (
        'loop-private:messages:' || (SELECT auth.uid())::text,
        'loop-private:nav:' || (SELECT auth.uid())::text
      ));
    CREATE POLICY loop_private_event_write_guard ON realtime.messages AS RESTRICTIVE FOR INSERT TO anon, authenticated
      WITH CHECK (topic NOT LIKE 'loop-private:%');

    DROP TRIGGER IF EXISTS loop_message_changes ON public.messages;
    CREATE TRIGGER loop_message_changes AFTER INSERT OR UPDATE OR DELETE ON public.messages
      FOR EACH ROW EXECUTE FUNCTION public.loop_notify_private_change();
    DROP TRIGGER IF EXISTS loop_follow_changes ON public.follow_requests;
    CREATE TRIGGER loop_follow_changes AFTER INSERT OR UPDATE OR DELETE ON public.follow_requests
      FOR EACH ROW EXECUTE FUNCTION public.loop_notify_private_change();
  END IF;
END
$realtime$;

CREATE OR REPLACE FUNCTION public.loop_private_events_enabled()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $function$
  SELECT EXISTS (
    SELECT FROM pg_trigger
    WHERE tgrelid = 'public.messages'::regclass AND tgname = 'loop_message_changes'
      AND tgenabled IN ('O', 'A')
  ) AND EXISTS (
    SELECT FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
      AND policyname = 'loop_private_event_guard'
  );
$function$;
REVOKE ALL ON FUNCTION public.loop_private_events_enabled() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loop_private_events_enabled() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
