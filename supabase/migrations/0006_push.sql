-- Phone alerts from the installed web app: store push subscriptions, and have the database
-- call the app the moment an interrupt ('notified' event) is written, whoever wrote it.
create extension if not exists pg_net;

create table if not exists push_subscriptions (
  endpoint text primary key,
  user_id text not null default 'me',
  sub jsonb not null,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
grant select, insert, update, delete on push_subscriptions to briefme_app;
drop policy if exists push_subscriptions_app on push_subscriptions;
create policy push_subscriptions_app on push_subscriptions for all to briefme_app using (true) with check (true);

alter table events add column if not exists pushed_at timestamptz;

-- Server-generated keys (the Web Push key pair). Only the app role can read it.
create table if not exists app_secrets (key text primary key, value text not null, created_at timestamptz not null default now());
alter table app_secrets enable row level security;
grant select, insert on app_secrets to briefme_app;
drop policy if exists app_secrets_app on app_secrets;
create policy app_secrets_app on app_secrets for all to briefme_app using (true) with check (true);

create or replace function briefme_push_interrupt() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(
    url := 'https://brief-me-beige.vercel.app/api/notify',
    body := jsonb_build_object('event_id', new.id),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
end $$;

drop trigger if exists events_push_interrupt on events;
create trigger events_push_interrupt after insert on events
  for each row when (new.type = 'notified') execute function briefme_push_interrupt();
