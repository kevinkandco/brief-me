-- Ideas (Jan 1 2027, "Goals in Brief Me: full design"). "Idea: ..." said anywhere is kept here with no date and no task,
-- and never alerts. It comes back when Kevin sits down with its goal. Goals themselves stay in knowledge (kind 'goal').
create table if not exists ideas (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  text text not null,
  goal_id uuid references knowledge(id) on delete set null,
  -- true = Brief Me guessed the goal; false = Kevin picked it (or picked none).
  guessed boolean not null default true,
  via text,
  state text not null default 'kept' check (state in ('kept', 'used', 'dropped')),
  created_at timestamptz not null default now(),
  shown_at timestamptz
);
create index if not exists ideas_user_goal on ideas (user_id, state, goal_id, created_at desc);
alter table ideas enable row level security;
revoke all on ideas from anon, authenticated;
grant select, insert, update, delete on ideas to briefme_app;
drop policy if exists app_all_ideas on ideas;
create policy app_all_ideas on ideas for all to briefme_app using (true) with check (true);
