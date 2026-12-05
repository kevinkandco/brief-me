-- Live Gmail: poll every minute (Pub/Sub push never delivered).
create extension if not exists pg_cron;
insert into app_secrets (key, value) values ('poll_token', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (key) do nothing;
select cron.schedule('briefme-poll', '* * * * *', $$select net.http_post(url := 'https://brief-me-beige.vercel.app/api/poll', headers := jsonb_build_object('Content-Type','application/json','x-poll-token',(select value from public.app_secrets where key='poll_token')), body := '{}'::jsonb)$$);
