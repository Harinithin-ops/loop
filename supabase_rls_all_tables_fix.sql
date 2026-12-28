-- Apply after supabase_messages_fix.sql in a managed Supabase environment.
BEGIN;

DO $content$
DECLARE
  relation text;
  owner_column text;
  policy record;
BEGIN
  FOR relation, owner_column IN
    SELECT * FROM (VALUES ('posts', 'authorId'), ('stories', 'userId'), ('reels', 'userId')) AS content(name, owner_column)
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = relation
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', policy.policyname, relation);
    END LOOP;
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon', relation);
    EXECUTE format('REVOKE TRUNCATE ON public.%I FROM authenticated', relation);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', relation);
    EXECUTE format('GRANT INSERT, UPDATE, DELETE ON public.%I TO authenticated', relation);
    EXECUTE format(
      'CREATE POLICY content_read ON public.%I FOR SELECT TO anon, authenticated USING (%s)',
      relation, CASE WHEN relation = 'stories' THEN '"expiresAt" > now() OR "userId" = (SELECT auth.uid())' ELSE 'true' END
    );
    EXECUTE format('CREATE POLICY content_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (%I = (SELECT auth.uid()))', relation, owner_column);
    EXECUTE format('CREATE POLICY content_update ON public.%I FOR UPDATE TO authenticated USING (%I = (SELECT auth.uid())) WITH CHECK (%I = (SELECT auth.uid()))', relation, owner_column, owner_column);
    EXECUTE format('CREATE POLICY content_delete ON public.%I FOR DELETE TO authenticated USING (%I = (SELECT auth.uid()))', relation, owner_column);
  END LOOP;
END
$content$;

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receiver_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL,
  related_id text,
  content text,
  is_read boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
DO $notifications$
DECLARE
  policy record;
  columns text;
BEGIN
  FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.notifications', policy.policyname);
  END LOOP;
  SELECT string_agg(quote_ident(column_name), ', ') INTO columns
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications';
  EXECUTE format('REVOKE ALL (%s) ON public.notifications FROM PUBLIC, anon, authenticated', columns);
END
$notifications$;
REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.notifications TO authenticated;
GRANT UPDATE (is_read) ON public.notifications TO authenticated;
GRANT INSERT ON public.notifications TO service_role;
CREATE POLICY notification_read ON public.notifications FOR SELECT TO authenticated
  USING (receiver_id = (SELECT auth.uid()));
CREATE POLICY notification_update ON public.notifications FOR UPDATE TO authenticated
  USING (receiver_id = (SELECT auth.uid())) WITH CHECK (receiver_id = (SELECT auth.uid()));
CREATE POLICY notification_delete ON public.notifications FOR DELETE TO authenticated
  USING (receiver_id = (SELECT auth.uid()));
CREATE INDEX IF NOT EXISTS loop_notifications_receiver_created_idx ON public.notifications (receiver_id, created_at DESC);

-- Existing public URLs remain valid. Legacy owners can still delete or update their objects.
INSERT INTO storage.buckets (id, name, public) VALUES ('media', 'media', true)
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "Public Access" ON storage.objects;
DROP POLICY IF EXISTS "Allow uploads to media bucket" ON storage.objects;
DROP POLICY IF EXISTS "Allow updates to media bucket" ON storage.objects;
DROP POLICY IF EXISTS "Allow deletions from media bucket" ON storage.objects;
DROP POLICY IF EXISTS loop_media_insert_guard ON storage.objects;
DROP POLICY IF EXISTS loop_media_update_guard ON storage.objects;
DROP POLICY IF EXISTS loop_media_delete_guard ON storage.objects;
DROP POLICY IF EXISTS loop_media_owner_read ON storage.objects;
DROP POLICY IF EXISTS loop_media_owner_insert ON storage.objects;
DROP POLICY IF EXISTS loop_media_owner_update ON storage.objects;
DROP POLICY IF EXISTS loop_media_owner_delete ON storage.objects;

CREATE POLICY loop_media_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id <> 'media' OR (
    owner_id = (SELECT auth.uid())::text AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  ));
CREATE POLICY loop_media_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (bucket_id <> 'media' OR owner_id = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id <> 'media' OR (
    owner_id = (SELECT auth.uid())::text AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  ));
CREATE POLICY loop_media_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (bucket_id <> 'media' OR owner_id = (SELECT auth.uid())::text);

CREATE POLICY loop_media_owner_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'media' AND owner_id = (SELECT auth.uid())::text);
CREATE POLICY loop_media_owner_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'media' AND owner_id = (SELECT auth.uid())::text);
CREATE POLICY loop_media_owner_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'media' AND owner_id = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id = 'media' AND owner_id = (SELECT auth.uid())::text);
CREATE POLICY loop_media_owner_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'media' AND owner_id = (SELECT auth.uid())::text);

NOTIFY pgrst, 'reload schema';
COMMIT;
