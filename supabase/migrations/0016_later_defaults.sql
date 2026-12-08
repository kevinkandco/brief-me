-- Kevin's Later (snooze) times, set in Settings > Later. Null = built-in defaults (lib/later.ts).
alter table profiles add column if not exists later_defaults jsonb;
