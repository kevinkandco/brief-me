-- Meeting prep briefs (Dec 10 2026, Paper "Meeting prep (Dec 10)" Pa13).
-- The check-in writes one row per upcoming meeting with other people: the prep it built from the user's own
-- connectors (mail, chat, docs, past meeting notes, open loops), or nothing_new with what it checked.
-- Audio is voiced from spoken_text only when someone presses Listen.
create table if not exists meeting_preps (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  event_key text not null,
  title text not null,
  start_at timestamptz not null,
  end_at timestamptz,
  event_url text,
  join_url text,
  loop_id uuid references loops(id) on delete set null,
  brief jsonb not null default '{}'::jsonb,
  nothing_new boolean not null default false,
  checked text,
  built_at timestamptz not null default now(),
  spoken_text text,
  audio_mp3 bytea,
  audio_text_md5 text,
  chapters jsonb,
  unique (user_id, event_key)
);
create index if not exists meeting_preps_start on meeting_preps (user_id, start_at);
alter table meeting_preps enable row level security;
grant select, insert, update, delete on meeting_preps to briefme_app;
drop policy if exists app_all_meeting_preps on meeting_preps;
create policy app_all_meeting_preps on meeting_preps for all to briefme_app using (true) with check (true);

-- Focus switches to a prep view this many minutes before a call with prep. Null turns it off.
alter table profiles add column if not exists prep_lead_min int default 10;
