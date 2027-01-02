-- Tasks Brief Me keeps itself (Jan 1 2027, mocks in replace-sunsama/). A task from a connected task tool stays there
-- until Kevin changes its day, time or steps here; then it is copied in once (same id) and lives here from then on.
-- lib/tasklist.ts mirrors these rows to the list the user picked (integrations provider 'task_list').
create table if not exists tasks (
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  id text not null,
  title text not null,
  status text not null default 'open' check (status in ('open', 'done', 'gone')),
  -- The day it's planned for. Null = no day yet.
  day date,
  due date,
  minutes int,
  spent int not null default 0,
  -- In plain words: "every Wednesday". One open copy at a time; prev_id is the one before it.
  repeats text,
  skipped date,
  prev_id text,
  area text,
  goal text,
  notes text,
  steps jsonb not null default '[]'::jsonb,
  people text,
  url text,
  -- The tool it was copied from, when it was.
  origin text,
  -- {title, start, end}: shows up once this meeting is over.
  after_event jsonb,
  moves int not null default 0,
  asked_at timestamptz,
  first_day date,
  done_at timestamptz,
  page_id text,
  page_url text,
  dirty boolean not null default true,
  write_error text,
  written_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists tasks_day on tasks (user_id, status, day);
create index if not exists tasks_dirty on tasks (user_id) where dirty;
create unique index if not exists tasks_page on tasks (user_id, page_id) where page_id is not null;

-- Every change that moved something, with what it was before, so a whole batch can be undone.
create table if not exists task_moves (
  id bigint generated always as identity primary key,
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  batch uuid not null,
  task_id text not null,
  before jsonb,
  -- you | leftover | spread | repeat
  why text not null,
  to_day date,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  seen_at timestamptz
);
create index if not exists task_moves_recent on task_moves (user_id, created_at desc);

alter table tasks enable row level security;
alter table task_moves enable row level security;
revoke all on tasks, task_moves from anon, authenticated;
grant select, insert, update, delete on tasks, task_moves to briefme_app;
drop policy if exists app_all_tasks on tasks;
create policy app_all_tasks on tasks for all to briefme_app using (true) with check (true);
drop policy if exists app_all_task_moves on task_moves;
create policy app_all_task_moves on task_moves for all to briefme_app using (true) with check (true);
