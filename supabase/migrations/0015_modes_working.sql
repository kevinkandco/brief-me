-- Tasks in modes (Dec 8): what Kevin is working on during a focus session, and whether Away may
-- suggest one small thing. Both are optional; the app works without them.
alter table away_sessions add column if not exists working jsonb;
alter table profiles add column if not exists suggest_small boolean not null default true;
