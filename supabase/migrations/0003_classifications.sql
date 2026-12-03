-- First-pass decision-model calls (Jev by default), next to Claude's final call on the same item,
-- so we can measure agreement and cost per model over time.
create table if not exists classifications (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  item_id text not null,
  summary text,
  model text not null,
  bucket text,
  confidence real,
  probabilities jsonb,
  person_waiting real,
  has_deadline real,
  escalate boolean,
  cost_usd numeric,
  error text,
  -- Claude's (or the user's) final call on the same item
  final_bucket text,
  final_by text,
  created_at timestamptz not null default now(),
  unique (user_id, item_id, model)
);
alter table classifications enable row level security;
revoke all on classifications from anon, authenticated;
grant select, insert, update, delete on classifications to briefme_app;
create policy briefme_app_all on classifications for all to briefme_app using (true) with check (true);
