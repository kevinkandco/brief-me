-- Calendar events Kevin marks from home (Dec 11 2026, Paper Pa17 G): "Doesn't block me" keeps the event in
-- Brief Me but counts its time as free; "Hide it" leaves it out of Brief Me (the calendar keeps it).
-- start_at null = every time an event with this title shows up (a learned rule), else just that one.
create table if not exists event_marks (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  title_key text not null,
  title text not null,
  start_at timestamptz,
  how text not null check (how in ('free', 'hide')),
  created_at timestamptz not null default now()
);
create index if not exists event_marks_user on event_marks (user_id, title_key);
alter table event_marks enable row level security;
grant select, insert, update, delete on event_marks to briefme_app;
drop policy if exists app_all_event_marks on event_marks;
create policy app_all_event_marks on event_marks for all to briefme_app using (true) with check (true);
