-- Inbox cleanup by rules (Kevin, Dec 7): instead of tapping Archive one by one, he turns on the kinds of
-- bulk mail Brief Me may take out of the inbox, and only picks exceptions (senders to always keep).
-- Archive only, labeled Brief Me/Cleared, undoable for 7 days. Applies when inbox_cleanup = 'earn'.
alter table profiles add column if not exists inbox_rules jsonb not null
  default '{"newsletter": true, "notification": true, "receipt": true, "promo": true, "other": false}'::jsonb;
alter table profiles add column if not exists inbox_keep text[] not null default '{}';
