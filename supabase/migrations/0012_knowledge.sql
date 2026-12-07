-- Who and what matters: people, projects and channels Brief Me knows about, plus "about me".
-- Suggestions come from usage signals (mail, calendar, loops), the check-in, and the user's own AI
-- (Claude or ChatGPT memory). Nothing affects judgment until the user confirms it with one tap.

alter table profiles add column if not exists about_md text;
alter table profiles add column if not exists about_source text;
alter table profiles add column if not exists about_at timestamptz;

create table if not exists knowledge (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  -- person | project | channel | about (a suggested "about me" waiting for a tap)
  kind text not null check (kind in ('person', 'project', 'channel', 'about')),
  name text not null,
  -- Lowercased identity: an email for people when known, else the name.
  key text not null,
  -- Other ways it shows up: emails, domains, Slack handles, nicknames, channel names.
  aliases text[] not null default '{}',
  -- Who or what this is to the user, in one line ("Property manager for the rental").
  note text,
  -- always (always tell me) | normal (use judgment) | keep_out
  priority text not null default 'normal' check (priority in ('always', 'normal', 'keep_out')),
  status text not null default 'suggested' check (status in ('suggested', 'confirmed', 'dismissed')),
  -- One plain line on why Brief Me thinks it matters ("You reply within a day, 9 threads this month").
  evidence text,
  -- signals | checkin | claude | chatgpt | user | triage
  source text not null default 'signals',
  signals jsonb not null default '{}'::jsonb,
  score real not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (user_id, kind, key)
);
create index if not exists knowledge_user_idx on knowledge (user_id, status, kind);

alter table knowledge enable row level security;
revoke all on knowledge from anon, authenticated;
grant select, insert, update, delete on knowledge to briefme_app;
drop policy if exists app_all_knowledge on knowledge;
create policy app_all_knowledge on knowledge for all to briefme_app using (true) with check (true);
