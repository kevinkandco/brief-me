-- Your week, looking back (Dec 10 2026, Paper "Your week, looking back (Dec 10)" Pa14).
-- One row per week (Monday, Pacific). Written when Brief Me notices the week winding down (the last call is
-- over and you've been quiet for a while on the last workday, or the weekend), never on a fixed clock.
-- data holds what the page shows (time against goals, done, slipped, kept out, waiting, Claude, next week).
-- Audio is voiced from spoken_text only when someone presses Listen.
create table if not exists lookbacks (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'me' references profiles(user_id) on delete cascade,
  week_start date not null,
  data jsonb not null default '{}'::jsonb,
  headline text,
  spoken_text text,
  chapters jsonb,
  audio_mp3 bytea,
  audio_text_md5 text,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, week_start)
);
alter table lookbacks enable row level security;
grant select, insert, update, delete on lookbacks to briefme_app;
drop policy if exists app_all_lookbacks on lookbacks;
create policy app_all_lookbacks on lookbacks for all to briefme_app using (true) with check (true);
