-- Run only in a staging/test project after upgrade-v060.sql.
-- All fixture changes roll back. The cleanup routine can lock other expired rows
-- during this transaction; do not run this in a busy production project.
BEGIN;
DO $test$
DECLARE
  a text := upper(substr(md5(random()::text),1,6));
  b text := upper(substr(md5(random()::text),1,6));
  u uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  s1 uuid := '11111111-1111-4111-8111-111111111111';
  s2 uuid := '22222222-2222-4222-8222-222222222222';
  v jsonb;
  room_state jsonb := jsonb_build_object('game','tiles','status','waiting','host',u::text,'players',jsonb_build_array(jsonb_build_object('id',u::text,'name','fixture')),'logs',jsonb_build_array('second','first'));
BEGIN
  INSERT INTO public.game_rooms(code,state,version) VALUES(a,room_state,0),(b,room_state,0);
  IF (SELECT state->'logs' FROM public.game_rooms WHERE code=a) <> '[]'::jsonb THEN RAISE EXCEPTION 'logs not extracted'; END IF;
  IF (SELECT count(*) FROM public.room_logs WHERE code=a) <> 2 THEN RAISE EXCEPTION 'wrong log count'; END IF;
  v := public.tableon_room_access(a,u,s1,'attach');
  IF v->'state'->'logs' <> '["second","first"]'::jsonb THEN RAISE EXCEPTION 'wrong log order'; END IF;
  PERFORM public.tableon_room_access(a,u,s2,'attach');
  PERFORM public.tableon_room_access(a,u,s1,'detach');
  PERFORM public.tableon_room_access(a,u,s1,'touch');
  IF NOT (SELECT detached FROM public.room_presence WHERE code=a AND session_id=s1) THEN RAISE EXCEPTION 'late heartbeat revived session'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.room_presence WHERE code=a AND session_id=s2 AND NOT detached AND lease_until>now()) THEN RAISE EXCEPTION 'other tab disconnected'; END IF;
  PERFORM public.tableon_room_access(a,u,s2,'detach');
  PERFORM public.tableon_room_access(a,u,s1,'attach');
  IF (SELECT detached FROM public.room_presence WHERE code=a AND session_id=s1) THEN RAISE EXCEPTION 'reattach failed'; END IF;
  PERFORM public.tableon_room_access(a,u,s1,'detach');
  PERFORM public.tableon_room_access(b,u,s1,'attach');
  INSERT INTO public.room_chat(code,sender,nickname,body) VALUES(a,u,'fixture','message');
  UPDATE public.game_rooms SET lifecycle_started_at=now()-interval '2 hours',updated_at=now()-interval '2 hours' WHERE code IN(a,b);
  UPDATE public.room_presence SET lease_until=now()-interval '59 minutes' WHERE code=a;
  PERFORM public.tableon_cleanup_rooms();
  IF NOT EXISTS(SELECT 1 FROM public.game_rooms WHERE code=a) THEN RAISE EXCEPTION 'room deleted early'; END IF;
  UPDATE public.room_presence SET lease_until=now()-interval '61 minutes' WHERE code=a;
  PERFORM public.tableon_cleanup_rooms();
  IF EXISTS(SELECT 1 FROM public.game_rooms WHERE code=a) OR EXISTS(SELECT 1 FROM public.room_logs WHERE code=a) OR EXISTS(SELECT 1 FROM public.room_chat WHERE code=a) OR EXISTS(SELECT 1 FROM public.room_presence WHERE code=a) OR EXISTS(SELECT 1 FROM public.room_events WHERE code=a) THEN RAISE EXCEPTION 'cascade failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.game_rooms WHERE code=b) THEN RAISE EXCEPTION 'active room deleted'; END IF;
  IF has_table_privilege('anon','public.room_logs','SELECT') OR has_table_privilege('authenticated','public.room_presence','SELECT') OR has_function_privilege('authenticated','public.tableon_room_access(text,uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'unsafe client grant'; END IF;
  RAISE NOTICE 'TABLE/ON lifecycle smoke test passed';
END;
$test$;
ROLLBACK;
