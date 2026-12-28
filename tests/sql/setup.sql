-- Disposable database only. Production roles already exist, so this fixture fails there.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA auth, storage TO PUBLIC;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
CREATE FUNCTION storage.foldername(path text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT string_to_array(path, '/')
$$;
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY, full_name text, username text, avatar_url text, bio text, gmail text
);
-- Live installations use text post IDs; reels retain UUID coverage.
CREATE TABLE public.posts (id text PRIMARY KEY, "authorId" uuid, "createdAt" timestamptz DEFAULT now());
CREATE TABLE public.stories (
  id uuid PRIMARY KEY, "userId" uuid, "createdAt" timestamptz DEFAULT now(),
  "expiresAt" timestamptz, "mediaUrl" text
);
CREATE TABLE public.reels (id uuid PRIMARY KEY, "userId" uuid, "createdAt" timestamptz DEFAULT now());
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text,
  name text, owner_id text, created_at timestamptz DEFAULT now()
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY legacy_storage ON storage.objects USING (true);
GRANT ALL ON ALL TABLES IN SCHEMA public, storage TO anon, authenticated, service_role;
