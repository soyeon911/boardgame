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
