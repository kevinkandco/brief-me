-- Attention firewall (Dec 6 2026): shadow test vs plain Claude, blind grading, task-tool context,
-- capture, and the dispatcher's record. Brief Me owns the "when"; connectors, task tools and agents are rented.

-- 1. Shadow calls. Every check-in records, per new item, what Brief Me would do with it, and the
-- server asks plain Claude (same snapshot, a fair generic prompt, no lessons or grades) for its call.
-- call: interrupt (snack now) · dispatch (an agent does it) · next_meal (wait for the next brief)
--       right_moment (hold for a specific better time) · kept_out (noise, left out, still findable)
create table if not exists shadow_runs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  context_note text,                 -- what plain Claude also gets: time, mode, timebox (no lessons)
  baseline_status text not null default 'pending' check (baseline_status in ('pending', 'done', 'failed', 'skipped')),
  baseline_model text,
  baseline_error text,
  created_at timestamptz not null default now()
);

create table if not exists shadow_calls (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  run_id uuid not null references shadow_runs(id) on delete cascade,
  system text not null check (system in ('briefme', 'baseline')),
  item_key text not null,            -- the item's dedupe_key
  loop_id uuid references loops(id) on delete set null,
  item jsonb not null default '{}',  -- snapshot both systems saw: title, from, source, summary, at
  call text not null check (call in ('interrupt', 'dispatch', 'next_meal', 'right_moment', 'kept_out')),
  reason text,
  surface_at timestamptz,            -- right_moment: when
  model text,
  grade text check (grade in ('right', 'wrong')),
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (run_id, system, item_key)
);
create index if not exists shadow_calls_grade_idx on shadow_calls (user_id, grade, created_at desc);

-- One blind grading per item per run: which side was shown as A, and Kevin's answer.
create table if not exists shadow_grades (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  run_id uuid not null references shadow_runs(id) on delete cascade,
  item_key text not null,
  a_system text not null check (a_system in ('briefme', 'baseline')),
  answer text not null check (answer in ('a', 'b', 'both', 'neither', 'right', 'wrong')),
  same_call boolean not null default false,
  created_at timestamptz not null default now(),
  unique (run_id, item_key)
);

-- The database asks the app to run the plain-Claude baseline as soon as a run is written, whoever wrote it.
create or replace function briefme_shadow_baseline() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(
    url := 'https://brief-me-beige.vercel.app/api/shadow',
    body := jsonb_build_object('run_id', new.id),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
end $$;

-- 2. Task tools as deep context: the check-in snapshots each task tool's day through the user's
-- connectors (Sunsama plan, timeboxes, objectives, rollovers, time spent; Notion docs; Todoist).
create table if not exists plan_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  source text not null,              -- sunsama | notion | todoist | other
  day date not null,
  plan jsonb not null,               -- { tasks: [...], timeboxes: [...], objectives: [...], docs: [...] }
  created_at timestamptz not null default now()
);
create index if not exists plan_snapshots_idx on plan_snapshots (user_id, created_at desc);

-- 3. Dispatches: work handed to Claude Code or another agent. The record of what Kevin kept,
-- changed or threw away, per category, is what earns an agent more freedom.
create table if not exists dispatches (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  loop_id uuid references loops(id) on delete set null,
  category text not null default 'other',   -- code_fix | draft | research | prep | admin | other
  agent text not null default 'claude_code',
  task text not null,                       -- the instruction the agent gets
  repo text,                                -- for code work, e.g. kevinkandco/brief-me
  -- proposed: Brief Me suggests it, waits for a tap · queued: approved, waiting to start
  -- running · done: result ready for review · failed · then Kevin's verdict:
  -- accepted (kept as is) · edited (kept with changes) · rejected (thrown out) · cancelled
  status text not null default 'proposed' check (status in ('proposed', 'queued', 'running', 'done', 'failed', 'accepted', 'edited', 'rejected', 'cancelled')),
  started_by text not null default 'kevin' check (started_by in ('kevin', 'brief_me')),
  session_id text,
  session_url text,
  result text,                              -- what it did, one or two sentences
  result_url text,                          -- PR, doc, draft
  user_part text,                           -- what's left for Kevin: "Review and merge"
  surface text not null default 'next_meal' check (surface in ('next_meal', 'interrupt', 'right_moment')),
  surface_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  reviewed_at timestamptz
);
create index if not exists dispatches_idx on dispatches (user_id, status, created_at desc);

alter table shadow_runs enable row level security;
alter table shadow_calls enable row level security;
alter table shadow_grades enable row level security;
alter table plan_snapshots enable row level security;
alter table dispatches enable row level security;
revoke all on shadow_runs, shadow_calls, shadow_grades, plan_snapshots, dispatches from anon, authenticated;
grant select, insert, update, delete on shadow_runs, shadow_calls, shadow_grades, plan_snapshots, dispatches to briefme_app;
drop policy if exists app_all_shadow_runs on shadow_runs;
drop policy if exists app_all_shadow_calls on shadow_calls;
drop policy if exists app_all_shadow_grades on shadow_grades;
drop policy if exists app_all_plan_snapshots on plan_snapshots;
drop policy if exists app_all_dispatches on dispatches;
create policy app_all_shadow_runs on shadow_runs for all to briefme_app using (true) with check (true);
create policy app_all_shadow_calls on shadow_calls for all to briefme_app using (true) with check (true);
create policy app_all_shadow_grades on shadow_grades for all to briefme_app using (true) with check (true);
create policy app_all_plan_snapshots on plan_snapshots for all to briefme_app using (true) with check (true);
create policy app_all_dispatches on dispatches for all to briefme_app using (true) with check (true);

-- The baseline fires when Brief Me's calls for a run are in: the check-in flips ready=true last.
alter table shadow_runs add column if not exists ready boolean not null default false;
drop trigger if exists shadow_runs_baseline on shadow_runs;
create trigger shadow_runs_baseline after update of ready on shadow_runs
  for each row when (new.ready and not old.ready) execute function briefme_shadow_baseline();
drop trigger if exists shadow_runs_baseline_ins on shadow_runs;
create trigger shadow_runs_baseline_ins after insert on shadow_runs
  for each row when (new.ready) execute function briefme_shadow_baseline();
