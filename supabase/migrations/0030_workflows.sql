-- Triage with Claude (Dec 23 2026, Paper Pa2C). Workflows are how Kevin usually answers a kind of message: when it
-- applies, how the reply reads, and what else happens (calendar, tasks). lib/workflows.ts picks one and writes the reply.
create table if not exists workflows (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  key text,
  name text not null,
  when_text text not null,
  how text not null default '',
  steps jsonb not null default '[]'::jsonb,
  -- on = used; suggested = noticed, waiting on Kevin; off = turned down or removed.
  state text not null default 'on' check (state in ('on', 'suggested', 'off')),
  source text not null default 'you' check (source in ('starter', 'noticed', 'you')),
  evidence text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, key)
);

-- What Kevin's edits taught: for one workflow, one person, or both. asked = seen often enough to ask about.
create table if not exists workflow_rules (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  workflow_id uuid references workflows(id) on delete cascade,
  person text,
  person_name text,
  rule text not null,
  evidence text,
  state text not null default 'on' check (state in ('on', 'asked', 'no')),
  created_at timestamptz not null default now()
);
create index if not exists workflow_rules_user on workflow_rules (user_id, state, workflow_id);

-- One row per reply sent from a plan: what Claude wrote and what Kevin sent. Counts "used" and finds repeated edits.
create table if not exists workflow_sends (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  workflow_id uuid references workflows(id) on delete set null,
  loop_id uuid references loops(id) on delete set null,
  person text,
  wrote text,
  sent text,
  changed boolean not null default false,
  change text,
  created_at timestamptz not null default now()
);
create index if not exists workflow_sends_flow on workflow_sends (user_id, workflow_id, created_at desc);

-- What Claude worked out for an item: the workflow, the reply, the reasons, what happens on send, and the chat about it.
create table if not exists item_plans (
  loop_id uuid primary key references loops(id) on delete cascade,
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  plan jsonb,
  reply text,
  person text,
  person_name text,
  chat jsonb not null default '[]'::jsonb,
  -- Steps already done, so one send can never run a step twice; armed = waiting for a scheduled send.
  ran text[] not null default '{}',
  armed jsonb not null default '[]'::jsonb,
  holds jsonb not null default '[]'::jsonb,
  seen text,
  working_at timestamptz,
  made_at timestamptz,
  created_at timestamptz not null default now()
);

alter table workflows enable row level security;
alter table workflow_rules enable row level security;
alter table workflow_sends enable row level security;
alter table item_plans enable row level security;
revoke all on workflows, workflow_rules, workflow_sends, item_plans from anon, authenticated;
grant select, insert, update, delete on workflows, workflow_rules, workflow_sends, item_plans to briefme_app;
drop policy if exists app_all_workflows on workflows;
create policy app_all_workflows on workflows for all to briefme_app using (true) with check (true);
drop policy if exists app_all_workflow_rules on workflow_rules;
create policy app_all_workflow_rules on workflow_rules for all to briefme_app using (true) with check (true);
drop policy if exists app_all_workflow_sends on workflow_sends;
create policy app_all_workflow_sends on workflow_sends for all to briefme_app using (true) with check (true);
drop policy if exists app_all_item_plans on item_plans;
create policy app_all_item_plans on item_plans for all to briefme_app using (true) with check (true);
