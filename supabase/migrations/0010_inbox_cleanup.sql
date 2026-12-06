-- Inbox cleanup: Brief Me clears noise out of the Gmail inbox, always reversibly.
-- Archive only (remove the INBOX label) plus a "Brief Me/Cleared" label so everything is findable.
-- Never deletes, never sends. Starts by suggesting; acts alone only for senders Kevin has approved.

-- off: never touch the inbox · suggest: only say what it would archive · earn: suggest, and archive on its own
-- for senders Kevin has approved enough times with no undo.
alter table profiles add column if not exists inbox_cleanup text not null default 'earn'
  check (inbox_cleanup in ('off', 'suggest', 'earn'));

create table if not exists cleanups (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  account text,                 -- email of a non-primary Gmail account, null for the first one
  thread_id text not null,
  msg_id text,
  sender text not null,         -- bare lowercase email: the unit trust is earned in
  sender_name text,
  subject text,
  kind text not null default 'other' check (kind in ('newsletter', 'receipt', 'notification', 'promo', 'other')),
  reason text,                  -- one line on why it doesn't need Kevin
  -- suggested: Brief Me would archive it, nothing done yet · archived: out of the inbox, labeled
  -- kept: Kevin said leave it in the inbox · undone: archived, then Kevin put it back
  status text not null default 'suggested' check (status in ('suggested', 'archived', 'kept', 'undone')),
  -- Who moved it: 'kevin' (he tapped Archive) or 'brief_me' (earned autonomy). Null while suggested.
  archived_by text check (archived_by in ('kevin', 'brief_me')),
  source_url text,
  created_at timestamptz not null default now(),
  acted_at timestamptz,
  unique (user_id, thread_id)
);
create index if not exists cleanups_user_idx on cleanups (user_id, status, created_at desc);
create index if not exists cleanups_sender_idx on cleanups (user_id, sender);

alter table cleanups enable row level security;
revoke all on cleanups from anon, authenticated;
grant select, insert, update, delete on cleanups to briefme_app;
create policy app_all_cleanups on cleanups for all to briefme_app using (true) with check (true);
