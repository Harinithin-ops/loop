# Deploying private messaging and follow requests

1. Take the old Next.js and GraphQL servers out of service for the rollout. The old Next.js routes can bypass database policies, and the old GraphQL startup code can reinstall permissive policies.
2. Apply [supabase_messages_fix.sql](supabase_messages_fix.sql) in the target project's Supabase SQL Editor. Then deploy the updated servers and rebuild the Expo app against the same project. Older client builds may be unable to send messages or change follow requests after the migration.
3. Sign in with Supabase Auth. A demo profile without a Supabase session cannot use messaging or follow requests.
4. If using the separate GraphQL server, set its Supabase URL and publishable key using `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Pass the signed-in user's Supabase bearer token in the HTTP Authorization header or the WebSocket connection parameters.
5. If using Web Push, keep `SUPABASE_SERVICE_ROLE_KEY` and the VAPID private key on the Next.js server. Existing browser subscriptions must be registered again. Message notifications use a generic preview.

Projects whose managed Realtime tables cannot be configured use authenticated polling for private messages and follow requests.

For local web development, run `npm run dev:web` from the repository root after installing dependencies. The web app runs on port 3005. For an end-to-end test, use two Supabase accounts to send and accept a request, exchange messages, and check read receipts. Sign in with a third account to verify it can only read its own requests and conversations.

## Content authorization and AI rollout

After handling exposed credentials, apply the content and quota SQL in order after the private-messaging migration.

1. Apply [supabase_rls_all_tables_fix.sql](supabase_rls_all_tables_fix.sql) to enforce owner-scoped writes for posts, stories, reels, notifications, and the media bucket.
2. Apply [supabase_request_limits.sql](supabase_request_limits.sql) to install shared AI and push quotas.
3. Apply [supabase_social_consistency.sql](supabase_social_consistency.sql) for follow deduplication, chat paging, profile column protection, shared engagement, and private story media.
4. Release both clients and the servers together. Older mobile builds upload outside the authenticated user's media path. Existing public media URLs remain valid.
5. Check the public web app, owner and non-owner permissions, AI unavailable handling, and push registration on staging before a production rollout.

Keep local credentials in ignored environment files. Rotate the previously committed Supabase service-role credential and PostgreSQL password through approved provider controls, then update the deployed secret stores. Untracking credential files does not remove them from Git history. Run `node scripts/check-secrets.cjs` before publishing changes.

New story uploads use the private `story-media` bucket. Existing public story URLs remain public until the legacy objects are migrated or removed in an approved maintenance run. Keep new story object cleanup on a trusted server and use the Storage API to delete both the stored bytes and object metadata.

For the Capacitor Android wrapper, run `npm exec cap sync android` from `web/`. The checked-in `capacitor-www` folder supplies the local shell. The wrapper loads the hosted Next.js app. The default `npm run build` now builds the web server and its API routes.

For approved story cleanup, run `node scripts/clean-expired-stories.mjs` from `web/` with the target Supabase credentials supplied through the process environment. It reports the size of the eligible batch. Pass `--apply` to remove that batch of up to 100 expired or abandoned objects.
