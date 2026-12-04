-- Re-entry briefs for agent work, run heartbeat counts, and away sessions for the receipt and trust record.
alter table loops add column if not exists context jsonb;
alter table events add column if not exists scanned int not null default 0;

create table if not exists away_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me',
  mode text not null,
  started_at timestamptz not null default now(),
  planned_until timestamptz,
  ended_at timestamptz
);
create index if not exists away_sessions_user_started on away_sessions (user_id, started_at desc);
alter table away_sessions enable row level security;
grant select, insert, update on away_sessions to briefme_app;
drop policy if exists away_sessions_app on away_sessions;
create policy away_sessions_app on away_sessions for all to briefme_app using (true) with check (true);
