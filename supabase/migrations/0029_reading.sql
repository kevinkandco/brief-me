-- Newsletter reading mode (Dec 21 2026). One row per newsletter issue that can be read in Brief Me.
-- state: 'new' = here to pick from, 'next' = Kevin picked it, 'done' = read, 'hidden' = taken off the page.
-- Anything still 'new' drops off the page 7 days after it arrived (lib/reading.ts), so there is no backlog.
create table if not exists reading (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  thread_id text not null,
  msg_id text,
  account text,
  sender text not null,
  sender_name text,
  subject text,
  source_url text,
  web_url text,
  received_at timestamptz not null default now(),
  state text not null default 'new' check (state in ('new', 'next', 'done', 'hidden')),
  added_by text check (added_by in ('you', 'always')),
  position double precision,
  minutes int,
  words int,
  progress real,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  unique (user_id, thread_id)
);
create index if not exists reading_user_state on reading (user_id, state, received_at desc);
alter table reading enable row level security;
grant select, insert, update, delete on reading to briefme_app;
drop policy if exists app_all_reading on reading;
create policy app_all_reading on reading for all to briefme_app using (true) with check (true);

-- Senders that always come to Reading: {"always": [{"sender": "...", "name": "...", "account": null}]}
alter table profiles add column if not exists reading_prefs jsonb;
