-- Run once in a new Supabase project's SQL Editor. State is never readable by clients.
create table if not exists public.game_rooms (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  version bigint not null default 0,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.room_events (
  code text primary key references public.game_rooms(code) on delete cascade,
  version bigint not null
);
alter table public.game_rooms enable row level security;
alter table public.room_events enable row level security;
revoke all on public.game_rooms from anon, authenticated;
revoke all on public.room_events from anon, authenticated;
grant select on public.room_events to authenticated;
grant all on public.game_rooms,public.room_events to service_role;
create or replace function public.is_room_member(room_code text) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists (select 1 from public.game_rooms r, lateral jsonb_array_elements(r.state->'players') p where r.code=room_code and p->>'id'=auth.uid()::text);
$$;
revoke all on function public.is_room_member(text) from public;
grant execute on function public.is_room_member(text) to authenticated;
drop policy if exists room_event_members on public.room_events;
create policy room_event_members on public.room_events for select to authenticated using (public.is_room_member(code));
create or replace function public.publish_room_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 insert into public.room_events(code,version) values(new.code,new.version)
 on conflict(code) do update set version=excluded.version;
 return new;
end; $$;
drop trigger if exists room_version_trigger on public.game_rooms;
create trigger room_version_trigger after insert or update of version on public.game_rooms for each row execute function public.publish_room_version();
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='room_events') then
  alter publication supabase_realtime add table public.room_events;
 end if;
end $$;
-- Optional maintenance, run manually after reviewing affected rooms:
-- delete from public.game_rooms where updated_at < now() - interval '14 days';

-- TABLE/ON v0.4: run once on existing project (safe to rerun).
create table if not exists public.room_chat (
 id bigint generated always as identity primary key,
 code text not null references public.game_rooms(code) on delete cascade,
 sender uuid not null,
 nickname text not null check (char_length(nickname) between 1 and 16),
 body text not null check (char_length(body) between 1 and 300),
 created_at timestamptz not null default now()
);
create index if not exists room_chat_code_id_idx on public.room_chat(code,id desc);
alter table public.room_chat enable row level security;
revoke all on public.room_chat from anon, authenticated;
grant select on public.room_chat to authenticated;
grant all on public.room_chat to service_role;
grant usage, select on sequence public.room_chat_id_seq to service_role;
drop policy if exists room_chat_members on public.room_chat;
create policy room_chat_members on public.room_chat for select to authenticated using (public.is_room_member(code));
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='room_chat') then
  alter publication supabase_realtime add table public.room_chat;
 end if;
end $$;


-- TABLE/ON v0.5.1: chat lifetime follows the room.
-- Run once in Supabase SQL Editor as the project database administrator.
-- Safe to rerun. Existing closed-room chat will be permanently removed.
begin;

-- Serialize chat inserts with room updates so a concurrent send cannot
-- recreate chat after the room has been closed.
create or replace function public.tableon_guard_chat_room()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  room_status text;
begin
  select r.state->>'status' into room_status
  from public.game_rooms r
  where r.code = new.code
  for share;

  if not found or room_status is null or room_status = 'closed' then
    raise exception 'Cannot send chat to a closed or missing room'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.tableon_guard_chat_room() from public, anon, authenticated;

drop trigger if exists tableon_guard_chat_room on public.room_chat;
create trigger tableon_guard_chat_room
before insert on public.room_chat
for each row execute function public.tableon_guard_chat_room();

-- Keep the room and its version notification intact: clients need to
-- receive the closed state to return to the lobby.
create or replace function public.tableon_purge_closed_room_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.room_chat where code = new.code;
  return new;
end;
$$;
revoke all on function public.tableon_purge_closed_room_chat() from public, anon, authenticated;

drop trigger if exists tableon_purge_closed_room_chat on public.game_rooms;
create trigger tableon_purge_closed_room_chat
after update of state on public.game_rooms
for each row
when (new.state->>'status' = 'closed'
      and (old.state->>'status') is distinct from 'closed')
execute function public.tableon_purge_closed_room_chat();

-- Backfill: remove only messages belonging to already closed rooms.
delete from public.room_chat c
using public.game_rooms r
where c.code = r.code and r.state->>'status' = 'closed';

commit;

-- Verification: expected closed_room_messages = 0.
select count(*) as closed_room_messages
from public.room_chat c
join public.game_rooms r on r.code = c.code
where r.state->>'status' = 'closed';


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
