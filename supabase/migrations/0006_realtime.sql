-- Real-time push: tokens and cursors for Gmail and Slack, and a ledger of messages already triaged.
create table if not exists integrations (
  user_id text not null default 'me',
  provider text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);
create table if not exists seen_messages (
  user_id text not null default 'me',
  provider text not null,
  msg_id text not null,
  bucket text,
  loop_id uuid,
  created_at timestamptz not null default now(),
  primary key (user_id, provider, msg_id)
);
alter table integrations enable row level security;
alter table seen_messages enable row level security;
grant select, insert, update, delete on integrations, seen_messages to briefme_app;
drop policy if exists integrations_app on integrations;
create policy integrations_app on integrations for all to briefme_app using (true) with check (true);
drop policy if exists seen_messages_app on seen_messages;
create policy seen_messages_app on seen_messages for all to briefme_app using (true) with check (true);
