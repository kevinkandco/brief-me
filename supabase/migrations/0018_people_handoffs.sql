-- Hand an item to a person who never opens Brief Me (Paper "Hand off to a person, no app for them (Dec 10)").
-- The ask goes out from Kevin, in his words, through a tool the person already uses (email today, Missive when a
-- token is set). Brief Me reads what comes back and sorts it: looks done / asked you / quiet / moving.
create table if not exists people_handoffs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  loop_id uuid references loops(id) on delete set null,
  person_name text,
  person_email text,
  missive_user_id text,
  -- email | missive
  channel text not null default 'email' check (channel in ('email', 'missive')),
  -- "Ask Kathleen to pay the City Light bill"
  title text not null,
  -- "Waiting on Kathleen to pay the City Light bill"
  waiting_title text,
  -- Kevin's note, exactly as it goes out.
  note text not null default '',
  done_when text,
  why_them text,
  quiet_at timestamptz,
  -- draft: panel open, nothing sent · sent: out, nothing back yet · moving: they replied, still going
  -- looks_done: proof it's done, Kevin closes · asked: they need something from Kevin · quiet: nothing by quiet_at
  -- closed: Kevin closed it · taken_back · cancelled
  state text not null default 'draft' check (state in ('draft', 'sent', 'moving', 'looks_done', 'asked', 'quiet', 'closed', 'taken_back', 'cancelled')),
  -- The last thing seen, in one plain line ("She commented \"Paid!\" at 3:12 PM").
  signal text,
  signal_at timestamptz,
  -- Their question, when state = asked, and up to 3 one-tap answers.
  question text,
  answers jsonb,
  -- Where it went: Gmail thread/message or Missive conversation.
  thread_ref text,
  message_ref text,
  plan jsonb,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  checked_at timestamptz,
  closed_at timestamptz
);
create index if not exists people_handoffs_live_idx on people_handoffs (user_id, state);
alter table people_handoffs enable row level security;
revoke all on people_handoffs from anon, authenticated;
grant select, insert, update, delete on people_handoffs to briefme_app;
