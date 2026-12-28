BEGIN;
INSERT INTO public.profiles(id, username, gmail)
VALUES ('00000000-0000-0000-0000-000000000001','alice','alice@example.invalid'),
       ('00000000-0000-0000-0000-000000000002','bob','bob@example.invalid'),
       ('00000000-0000-0000-0000-000000000003','eve','eve@example.invalid');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT public.loop_change_follow_request('send',null,'00000000-0000-0000-0000-000000000002');

DO $alice$
BEGIN
  IF public.loop_own_contact() <> 'alice@example.invalid' THEN RAISE EXCEPTION 'Owner contact missing'; END IF;
  BEGIN
    PERFORM gmail FROM public.profiles;
    RAISE EXCEPTION 'Private contact column exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.messages ("senderId","receiverId",content)
    VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','blocked');
    RAISE EXCEPTION 'Pre-connection message allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO public.posts (id,"authorId")
  VALUES ('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000001');
  INSERT INTO public.post_reactions (item_id,user_id)
  VALUES ('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000001');
  INSERT INTO public.post_comments (post_id,author_id,content)
  VALUES ('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000001','fixture comment');
END
$alice$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
SELECT public.loop_change_follow_request('send',null,'00000000-0000-0000-0000-000000000001');

DO $bob$
DECLARE
  count_rows integer;
  allowed integer := 0;
BEGIN
  IF (SELECT count(*) FROM follow_requests WHERE status='accepted') <> 2 THEN RAISE EXCEPTION 'Crossed request did not connect'; END IF;
  INSERT INTO public.messages ("senderId","receiverId",content)
  SELECT '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','fixture'
  FROM generate_series(1, 55);
  UPDATE public.posts SET "authorId" = '00000000-0000-0000-0000-000000000002';
  GET DIAGNOSTICS count_rows = ROW_COUNT;
  IF count_rows <> 0 THEN RAISE EXCEPTION 'Non-owner could modify post'; END IF;
  IF (SELECT likes FROM public.loop_reaction_counts('post', ARRAY['00000000-0000-0000-0000-000000000100'::uuid])) <> 1
    THEN RAISE EXCEPTION 'Reaction not shared'; END IF;
  IF (SELECT count(*) FROM public.post_comments) <> 1 THEN RAISE EXCEPTION 'Comment not shared'; END IF;
  FOR attempt IN 1..13 LOOP
    IF public.loop_take_ai_slot() THEN allowed := allowed + 1; END IF;
  END LOOP;
  IF allowed <> 12 THEN RAISE EXCEPTION 'AI quota not enforced'; END IF;

  INSERT INTO storage.objects(bucket_id,name,owner_id)
  VALUES ('story-media','00000000-0000-0000-0000-000000000002/stories/file.jpg','00000000-0000-0000-0000-000000000002');
  IF EXISTS (SELECT FROM storage.objects WHERE bucket_id='story-media') THEN RAISE EXCEPTION 'Unsigned story object exposed'; END IF;
  INSERT INTO public.stories(id,"userId","mediaUrl","expiresAt")
  VALUES ('00000000-0000-0000-0000-000000000200','00000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000002/stories/file.jpg',now() + interval '5 years');
  IF (SELECT "expiresAt" FROM public.stories) > now() + interval '25 hours' THEN RAISE EXCEPTION 'Story lifetime not bounded'; END IF;
END
$bob$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
DO $chat$
DECLARE
  cursor_row record;
  updated integer;
BEGIN
  IF (SELECT unread FROM public.loop_chat_list()) <> 55 THEN RAISE EXCEPTION 'Incorrect unread total'; END IF;
  IF (SELECT jsonb_array_length(messages) FROM public.loop_chat_list('00000000-0000-0000-0000-000000000002')) <> 50
    THEN RAISE EXCEPTION 'Open thread page not bounded'; END IF;
  SELECT id,"createdAt" INTO cursor_row FROM public.loop_conversation_page('00000000-0000-0000-0000-000000000002')
  OFFSET 49 LIMIT 1;
  IF (SELECT count(*) FROM public.loop_conversation_page('00000000-0000-0000-0000-000000000002',cursor_row."createdAt",cursor_row.id)) <> 5
    THEN RAISE EXCEPTION 'Stable cursor lost older messages'; END IF;
  updated := public.loop_read_visible_messages(ARRAY[cursor_row.id]);
  IF updated <> 1 THEN RAISE EXCEPTION 'Visible receipt was not saved'; END IF;
  PERFORM public.loop_change_follow_request('unfollow',null,'00000000-0000-0000-0000-000000000002');
  IF NOT EXISTS (SELECT FROM public.loop_chat_list() WHERE NOT connected AND unread = 54)
    THEN RAISE EXCEPTION 'Disconnected history or unread count lost'; END IF;
END
$chat$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
DO $outsider$
BEGIN
  IF EXISTS (SELECT FROM public.loop_chat_list()) OR EXISTS (SELECT FROM public.messages)
    THEN RAISE EXCEPTION 'Outsider can see a private conversation'; END IF;
  BEGIN
    INSERT INTO public.post_comments (post_id,author_id,content)
    VALUES ('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000001','spoof');
    RAISE EXCEPTION 'Comment impersonation allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END
$outsider$;
RESET ROLE;
ROLLBACK;
