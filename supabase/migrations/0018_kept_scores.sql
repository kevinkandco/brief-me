-- Behind the scenes (Dec 10): every message the live path files keeps who it was from, what it said and
-- its needs-you score, so the brief's FYI section can list what was kept out, why, and how close it came.
alter table seen_messages add column if not exists dedupe_key text;
alter table seen_messages add column if not exists sender text;        -- bare lowercase email (or Slack name)
alter table seen_messages add column if not exists sender_name text;
alter table seen_messages add column if not exists subject text;
alter table seen_messages add column if not exists snippet text;
alter table seen_messages add column if not exists source_url text;
alter table seen_messages add column if not exists account text;
alter table seen_messages add column if not exists score int;          -- 0-100: how likely this needs Kevin; 60+ reaches the brief
alter table seen_messages add column if not exists reasons jsonb;      -- [{pts, text}] that add up to the score
alter table seen_messages add column if not exists why text;
alter table seen_messages add column if not exists clear text;         -- newsletter | receipt | notification | promo | null
alter table seen_messages add column if not exists reviewed text;      -- Kevin's call in the FYI: right | wanted
create index if not exists seen_messages_kept on seen_messages (user_id, created_at desc) where bucket = 'noise';

-- Senders Kevin said to keep out AND archive, even when the classifier wouldn't clear them on its own.
alter table profiles add column if not exists inbox_archive text[] not null default '{}';
