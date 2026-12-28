# Deploying private messaging and follow requests

1. Take the old Next.js and GraphQL servers out of service for the rollout. The old Next.js routes can bypass database policies, and the old GraphQL startup code can reinstall permissive policies.
2. Apply [supabase_messages_fix.sql](supabase_messages_fix.sql) in the target project's Supabase SQL Editor. Then deploy the updated servers and rebuild the Expo app against the same project. Older client builds may be unable to send messages or change follow requests after the migration.
3. Sign in with Supabase Auth. A demo profile without a Supabase session cannot use messaging or follow requests.
4. If using the separate GraphQL server, set its Supabase URL and publishable key using `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Pass the signed-in user's Supabase bearer token in the HTTP Authorization header or the WebSocket connection parameters.
5. If using Web Push, keep `SUPABASE_SERVICE_ROLE_KEY` and the VAPID private key on the Next.js server. Existing browser subscriptions must be registered again. Message notifications use a generic preview.

Projects whose managed Realtime tables cannot be configured use authenticated polling for private messages and follow requests.

For local web development, run `npm run dev:web` from the repository root after installing dependencies. The web app runs on port 3005. For an end-to-end test, use two Supabase accounts to send and accept a request, exchange messages, and check read receipts. Sign in with a third account to verify it can only read its own requests and conversations.
