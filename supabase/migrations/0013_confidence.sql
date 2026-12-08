-- Dec 7 2026: how sure each system was about a call, and Kevin's own pick in a quick check.
-- Safe to run more than once. The app works without it (confidence just doesn't show).
alter table shadow_calls add column if not exists confidence real check (confidence is null or (confidence >= 0 and confidence <= 1));
alter table shadow_grades add column if not exists pick text check (pick is null or pick in ('now', 'later', 'never'));
