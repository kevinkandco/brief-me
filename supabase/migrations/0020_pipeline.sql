-- Phase 2 of the cost plan: sorting moves into code, Claude only judges what's new.
--
-- profiles.pipeline is the kill switch:
--   agent  = today's system: the Claude check-in reads and judges everything (the default)
--   shadow = the code path runs next to it and records its calls (system 'pipeline'), but changes nothing
--   code   = the code path acts: calendar prep/conflicts in code, a batched Sonnet judge for what the live
--            sorter escalates, and the check-in only sweeps the long tail (Notion, task tools, Claude work)
alter table profiles add column if not exists pipeline text not null default 'agent';
do $$ begin
  alter table profiles add constraint profiles_pipeline_check check (pipeline in ('agent', 'shadow', 'code'));
exception when duplicate_object then null; end $$;

-- The code path's calls sit next to the check-in's, so a week of both can be compared item by item.
alter table shadow_calls drop constraint if exists shadow_calls_system_check;
alter table shadow_calls add constraint shadow_calls_system_check check (system in ('briefme', 'baseline', 'pipeline'));

-- Rules: what code settles without any model. Compiled from lessons, who-matters and Kevin's own taps,
-- each one visible on /learn and undoable there.
create table if not exists rules (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  -- sender: match = a bare lowercase email or '@domain'
  match_kind text not null default 'sender' check (match_kind in ('sender')),
  match text not null,
  -- noise = file without a model call; matters = never below today
  verdict text not null check (verdict in ('noise', 'matters')),
  -- where it came from: keep_out / always (who matters), learned (repeated noise Kevin never opened), user
  source text not null,
  evidence text,
  active boolean not null default true,
  hits int not null default 0,
  last_hit_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, match_kind, match)
);
create index if not exists rules_active_idx on rules (user_id, active);
alter table rules enable row level security;
grant select, insert, update, delete on rules to briefme_app;
