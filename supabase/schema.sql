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
