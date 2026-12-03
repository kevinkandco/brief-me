-- Brief Me: single-tenant schema for the shadow-mode test.
-- Everything is keyed by user_id so it can go multi-user later without a migration of shape.

create extension if not exists pg_trgm;

create table if not exists profiles (
  user_id text primary key default 'me',
  display_name text,
  -- Plain-language judgment profile the agent reads every run. User-editable.
  judgment_md text not null default '',
  -- focus | away | offline | vacation | null (available)
  mode text,
  mode_until timestamptz,
  -- While true, the agent logs would-interrupt events instead of notifying.
  shadow_mode boolean not null default true,
  shadow_started_at timestamptz not null default now(),
  cooldown_minutes int not null default 30,
  last_notified_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);

insert into profiles (user_id, display_name, judgment_md)
values ('me', 'Kevin', $$# What matters to me

## People who always matter
- (add names or domains)

## Usually noise
- Receipts and invoices: file, don't show me unless the amount is unusual
- Promotions, product newsletters, event marketing
- Automated notifications that need no action

## Interrupt me only when
- Someone is blocked on me and it can't wait until my next brief
- Money, legal or a customer is at risk today
- A meeting in the next 2 hours changed or needs something from me

## How I like it
- Short. To-dos first. Audio-friendly sentences.
$$)
on conflict (user_id) do nothing;

-- A loop is anything that costs the user if it's dropped.
create table if not exists loops (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  -- you_owe | they_owe | prep | fyi
  kind text not null check (kind in ('you_owe','they_owe','prep','fyi')),
  -- To-do phrasing: "Reply to Micah about Firecrawl v1"
  title text not null,
  why text,
  counterparty text,
  -- gmail | slack | calendar | asana | linear | notion | granola | other
  source text,
  source_url text,
  -- Stable key the agent uses to merge duplicates across runs, e.g. gmail thread id.
  dedupe_key text,
  -- open | waiting | snoozed | closed | dropped
  status text not null default 'open' check (status in ('open','waiting','snoozed','closed','dropped')),
  -- now | today | later
  urgency text not null default 'today' check (urgency in ('now','today','later')),
  due_at timestamptz,
  snooze_until timestamptz,
  closed_reason text,
  briefs_seen int not null default 0,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (user_id, dedupe_key)
);
create index if not exists loops_open_idx on loops (user_id, status, urgency);

create table if not exists briefs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  -- morning | back_from_away | adhoc
  kind text not null default 'morning',
  headline text,
  body_md text not null,
  spoken_text text,
  audio_url text,
  audio_mp3 bytea,
  stats jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Everything the agent decided or did, plus the user's grade. This is the outcome log
-- that tunes the judgment profile and becomes the replay eval set.
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  -- would_interrupt | notified | draft | handled | missed | run
  type text not null check (type in ('would_interrupt','notified','draft','handled','missed','run')),
  loop_id uuid references loops(id) on delete set null,
  summary text not null,
  reason text,
  source text,
  source_url text,
  -- Model that made the call, so replays can compare models.
  model text,
  -- right | wrong | null (ungraded)
  grade text check (grade in ('right','wrong')),
  grade_note text,
  graded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists events_type_idx on events (user_id, type, created_at desc);
create index if not exists events_summary_trgm on events using gin (summary gin_trgm_ops);

-- Only the server's own database role touches these tables (no anon/authenticated access).
alter table profiles enable row level security;
alter table loops enable row level security;
alter table briefs enable row level security;
alter table events enable row level security;

-- Past calls similar to a new item, with the user's grade, for few-shot judgment.
create or replace function similar_events(q text, lim int default 8)
returns table (type text, summary text, reason text, grade text, grade_note text, created_at timestamptz, score real)
language sql stable as $$
  select type, summary, reason, grade, grade_note, created_at, similarity(summary, q) as score
  from events
  where user_id = 'me' and type in ('would_interrupt','notified','draft','handled','missed')
    and summary % q
  order by (grade is not null) desc, similarity(summary, q) desc
  limit lim;
$$;

create or replace function bump_briefs_seen(ids uuid[])
returns void language sql as $$
  update loops set briefs_seen = briefs_seen + 1 where id = any(ids);
$$;

revoke all on profiles, loops, briefs, events from anon, authenticated;
revoke execute on function similar_events(text, int) from public, anon, authenticated;
revoke execute on function bump_briefs_seen(uuid[]) from public, anon, authenticated;
