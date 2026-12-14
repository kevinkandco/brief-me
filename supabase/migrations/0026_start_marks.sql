-- Start here (Dec 14 2026, Paper Pa1I): what Kevin does with each starting point on home.
-- choice 'picked' = he tapped its button; the rest are the × menu. until = when a skipped pick may come back
-- (null = it never comes back for 'done' and 'wrong'). note = his few words on a wrong pick, if any.
-- The check-in can read these as signal for what to suggest; home reads them to hide skipped picks.
create table if not exists start_marks (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  key text not null,
  title text not null,
  kind text not null,
  choice text not null check (choice in ('picked', 'later', 'done', 'week', 'wrong')),
  note text,
  until timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists start_marks_user on start_marks (user_id, created_at desc);
alter table start_marks enable row level security;
grant select, insert, update, delete on start_marks to briefme_app;
drop policy if exists app_all_start_marks on start_marks;
create policy app_all_start_marks on start_marks for all to briefme_app using (true) with check (true);
