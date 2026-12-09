-- Claude Code hand-offs Kevin can read before and after tapping (Dec 9 2026).
-- plan: the specific task, steps, "done when" and the context Brief Me gathered (lib/handoff.ts).
-- progress / steps_done: where the agent is, written by the agent as it goes.
alter table dispatches add column if not exists plan jsonb;
alter table dispatches add column if not exists progress text;
alter table dispatches add column if not exists steps_done int;
