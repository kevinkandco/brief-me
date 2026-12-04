-- Triage everywhere + the compounding layer: every action is a labeled example, every correction a lesson.

alter table loops add column if not exists summary text;        -- what was actually said, 1-3 sentences
alter table loops add column if not exists draft_text text;     -- the reply Brief Me drafted, if any
alter table loops add column if not exists draft_url text;      -- where the draft lives (Gmail thread / drafts)
alter table loops add column if not exists category text;       -- bills | scheduling | investors | legal | team | customer | personal | other

-- Every triage action from any surface. This is the training + eval set.
create table if not exists actions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  loop_id uuid references loops(id) on delete set null,
  -- done | snooze | not_important | approve_draft | reopen | keep | should_interrupt
  action text not null,
  via text not null default 'app' check (via in ('app','claude','phone','auto')),
  note text,
  snooze_until timestamptz,
  -- What Brief Me believed when it surfaced the item, frozen for later evaluation.
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists actions_user_idx on actions (user_id, created_at desc);

-- Plain-language rules learned from the user's corrections. Read at the start of every run.
create table if not exists lessons (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  rule text not null,
  -- noise | matters | interrupt | dont_interrupt | voice | other
  kind text not null default 'other',
  source text not null default 'user', -- user | triage | grade
  loop_id uuid references loops(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists lessons_user_idx on lessons (user_id, active);

alter table actions enable row level security;
alter table lessons enable row level security;
revoke all on actions, lessons from anon, authenticated;
grant select, insert, update, delete on actions, lessons to briefme_app;
create policy app_all_actions on actions for all to briefme_app using (true) with check (true);
create policy app_all_lessons on lessons for all to briefme_app using (true) with check (true);
