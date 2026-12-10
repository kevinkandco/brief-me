-- Time Kevin blocks from home or the Calendar page (Dec 10 2026, Paper "Simpler home + left nav").
-- A busy event goes on Google Calendar when Brief Me can write it; Focus or Away starts by itself at `starts_at`.
create table if not exists blocks (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  mode text not null check (mode in ('focus','away')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  title text,
  task_key text,
  task_url text,
  event_id text,
  acct text,
  started_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists blocks_user_start on blocks (user_id, starts_at);
alter table blocks enable row level security;
grant select, insert, update, delete on blocks to briefme_app;
drop policy if exists app_all_blocks on blocks;
create policy app_all_blocks on blocks for all to briefme_app using (true) with check (true);
