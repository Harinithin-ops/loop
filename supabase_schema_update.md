# Supabase schema updates

## Messaging, content, notifications, and media

Apply [supabase_messages_fix.sql](supabase_messages_fix.sql) followed by [supabase_rls_all_tables_fix.sql](supabase_rls_all_tables_fix.sql) to an approved Supabase environment. The content migration assumes the existing profiles, posts, stories, and reels tables.

Deploy the web and mobile upload changes together with the content migration. Both clients write media inside their authenticated user directory. Existing public media URLs remain accessible. Only trusted server processes can insert notifications.
