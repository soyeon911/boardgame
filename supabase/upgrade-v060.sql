-- TABLE/ON 0.6.0 — room lifecycle, persistent room logs, and presence.
-- Maintenance window recommended. Existing closed rooms are permanently deleted.
-- Existing non-closed rooms are retained and given a fresh one-hour grace period
-- on first installation. Safe to rerun. Run as the Supabase database administrator.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

-- Generated metadata: no second source of truth for the game engine.
ALTER TABLE public.game_rooms
  ADD COLUMN IF NOT EXISTS game_type text GENERATED ALWAYS AS (state->>'game') STORED,
  ADD COLUMN IF NOT EXISTS status text GENERATED ALWAYS AS (state->>'status') STORED,
  ADD COLUMN IF NOT EXISTS host_id text GENERATED ALWAYS AS (state->>'host') STORED,
  ADD COLUMN IF NOT EXISTS participants jsonb GENERATED ALWAYS AS (state->'players') STORED,
  ADD COLUMN IF NOT EXISTS lifecycle_started_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS tableon_room_lifecycle_idx ON public.game_rooms(lifecycle_started_at);

-- The older schema already declares these foreign keys ON DELETE CASCADE.
-- Fail atomically if a manually modified live schema does not have them.
DO $fk_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.room_chat'::regclass
      AND confrelid='public.game_rooms'::regclass AND contype='f' AND confdeltype='c'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.room_events'::regclass
      AND confrelid='public.game_rooms'::regclass AND contype='f' AND confdeltype='c'
  ) THEN
    RAISE EXCEPTION 'Expected ON DELETE CASCADE foreign keys from room_chat and room_events to game_rooms';
  END IF;
END;
$fk_check$;

CREATE TABLE IF NOT EXISTS public.room_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL REFERENCES public.game_rooms(code) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  version bigint NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tableon_room_logs_code_id_idx ON public.room_logs(code,id DESC);

-- Each browser tab has its own lease. A detached lease is a tombstone so a
-- delayed polling request cannot revive a tab after its explicit lobby exit.
CREATE TABLE IF NOT EXISTS public.room_presence (
  code text NOT NULL REFERENCES public.game_rooms(code) ON DELETE CASCADE,
  player_id uuid NOT NULL,
  session_id uuid NOT NULL,
  lease_until timestamptz NOT NULL,
  detached boolean NOT NULL DEFAULT false,
  PRIMARY KEY (code,player_id,session_id)
);
CREATE INDEX IF NOT EXISTS tableon_room_presence_lease_idx ON public.room_presence(code,lease_until);
ALTER TABLE public.room_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_logs,public.room_presence FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.room_logs,public.room_presence TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.room_logs_id_seq TO service_role;

-- The engine generates NEW messages only. Transfer them in the same transaction
-- as the versioned state write. Retain an empty logs array for old-engine compatibility.
CREATE OR REPLACE FUNCTION public.tableon_extract_room_logs()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $logs$
BEGIN
  IF jsonb_typeof(NEW.state->'logs') = 'array' THEN
    INSERT INTO public.room_logs(code,version,message)
      SELECT NEW.code,NEW.version,l.message
      FROM jsonb_array_elements_text(NEW.state->'logs') WITH ORDINALITY AS l(message,ord)
      ORDER BY l.ord DESC;
  END IF;
  NEW.state := jsonb_set(NEW.state,'{logs}','[]'::jsonb,true);
  RETURN NEW;
END;
$logs$;
REVOKE ALL ON FUNCTION public.tableon_extract_room_logs() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS tableon_extract_room_logs ON public.game_rooms;
CREATE TRIGGER tableon_extract_room_logs BEFORE INSERT OR UPDATE OF state ON public.game_rooms
FOR EACH ROW EXECUTE FUNCTION public.tableon_extract_room_logs();

-- Permanent member removal must invalidate that member's leases. Lobby detach
-- does not remove the member or alter the game state.
CREATE OR REPLACE FUNCTION public.tableon_drop_removed_presence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $removed$
BEGIN
  UPDATE public.room_presence p SET detached=true,lease_until=least(p.lease_until,clock_timestamp())
  WHERE p.code=NEW.code AND NOT p.detached AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.state->'players') AS j(value)
    WHERE j.value->>'id'=p.player_id::text
  );
  RETURN NEW;
END;
$removed$;
REVOKE ALL ON FUNCTION public.tableon_drop_removed_presence() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS tableon_drop_removed_presence ON public.game_rooms;
CREATE TRIGGER tableon_drop_removed_presence AFTER UPDATE OF state ON public.game_rooms
FOR EACH ROW WHEN ((OLD.state->'players') IS DISTINCT FROM (NEW.state->'players'))
EXECUTE FUNCTION public.tableon_drop_removed_presence();

-- Move only legacy stored messages; previous timestamps cannot be recovered.
-- Closed rooms are removed with all children, including chat and room_events.
DELETE FROM public.game_rooms WHERE status='closed';
UPDATE public.game_rooms SET state=state
WHERE CASE WHEN jsonb_typeof(state->'logs')='array' THEN jsonb_array_length(state->'logs')>0 ELSE false END;

-- The server calls this RPC, not the browser. Parent row locking serializes
-- lease changes with cleanup; no game version change or realtime event on heartbeat.
CREATE OR REPLACE FUNCTION public.tableon_room_access(
  p_code text,p_player uuid,p_session uuid,p_mode text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $access$
DECLARE
  r public.game_rooms%ROWTYPE;
  is_member boolean;
  ts timestamptz;
  history jsonb;
BEGIN
  IF p_mode NOT IN ('read','touch','attach','detach') THEN RAISE EXCEPTION 'Invalid access mode'; END IF;
  SELECT * INTO r FROM public.game_rooms WHERE code=p_code FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ts := clock_timestamp();
  SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(r.state->'players') AS j(value)
    WHERE j.value->>'id'=p_player::text) INTO is_member;
  IF is_member AND r.status <> 'closed' THEN
    IF p_mode='detach' THEN
      INSERT INTO public.room_presence AS p(code,player_id,session_id,lease_until,detached)
      VALUES(p_code,p_player,p_session,ts,true)
      ON CONFLICT(code,player_id,session_id) DO UPDATE
      SET detached=true,lease_until=least(p.lease_until,EXCLUDED.lease_until);
    ELSIF p_mode='attach' THEN
      INSERT INTO public.room_presence AS p(code,player_id,session_id,lease_until,detached)
      VALUES(p_code,p_player,p_session,ts+interval '2 minutes',false)
      ON CONFLICT(code,player_id,session_id) DO UPDATE
      SET detached=false,lease_until=EXCLUDED.lease_until;
    ELSIF p_mode='touch' THEN
      INSERT INTO public.room_presence AS p(code,player_id,session_id,lease_until,detached)
      VALUES(p_code,p_player,p_session,ts+interval '2 minutes',false)
      ON CONFLICT(code,player_id,session_id) DO UPDATE SET lease_until=EXCLUDED.lease_until
      WHERE NOT p.detached AND p.lease_until <= ts+interval '90 seconds';
    END IF;
  END IF;
  IF p_mode='detach' THEN RETURN jsonb_build_object('member',is_member); END IF;
  SELECT coalesce(jsonb_agg(q.message ORDER BY q.id DESC),'[]'::jsonb) INTO history
  FROM (SELECT id,message FROM public.room_logs WHERE code=p_code ORDER BY id DESC LIMIT 25) q;
  RETURN jsonb_build_object('state',jsonb_set(r.state,'{logs}',history,true),'version',r.version,'member',is_member);
END;
$access$;
REVOKE ALL ON FUNCTION public.tableon_room_access(text,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tableon_room_access(text,uuid,uuid,text) TO service_role;

-- A room is removable only when every lease ended at least one hour ago.
-- Lock candidates first, then recheck leases with a fresh statement to avoid
-- deleting a room that has just been re-entered. Skip currently locked rooms.
CREATE OR REPLACE FUNCTION public.tableon_cleanup_rooms()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $cleanup$
DECLARE
  candidate text;
  cutoff timestamptz := clock_timestamp()-interval '1 hour';
  removed integer := 0;
BEGIN
  FOR candidate IN
    SELECT r.code FROM public.game_rooms r
    WHERE r.status='closed' OR (r.lifecycle_started_at<=cutoff AND r.updated_at<=cutoff AND NOT EXISTS(
      SELECT 1 FROM public.room_presence p WHERE p.code=r.code AND p.lease_until>cutoff
    )) ORDER BY r.lifecycle_started_at LIMIT 100 FOR UPDATE OF r SKIP LOCKED
  LOOP
    DELETE FROM public.game_rooms r WHERE r.code=candidate AND
      (r.status='closed' OR (r.lifecycle_started_at<=cutoff AND r.updated_at<=cutoff AND NOT EXISTS(
        SELECT 1 FROM public.room_presence p WHERE p.code=r.code AND p.lease_until>cutoff
      )));
    IF FOUND THEN removed := removed+1; END IF;
  END LOOP;
  RETURN removed;
END;
$cleanup$;
REVOKE ALL ON FUNCTION public.tableon_cleanup_rooms() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tableon_cleanup_rooms() TO service_role;

SELECT cron.schedule('tableon-room-cleanup','* * * * *','SELECT public.tableon_cleanup_rooms();');
-- Old close-state trigger remains as defense in depth. Physical deletion uses FKs.
NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT jobid,jobname,schedule,active FROM cron.job WHERE jobname='tableon-room-cleanup';
