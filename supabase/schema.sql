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
