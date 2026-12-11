-- Read agent results inside Brief Me (Dec 11 2026). Kevin: "can we show the result or embed it here so I don't
-- have to leave?" The agent that made the result saves its full text here (Markdown) when it finishes, through
-- the user's own connectors, so any tool works. The app refreshes it live from Notion or GitHub when it can.
alter table dispatches add column if not exists result_title text;
alter table dispatches add column if not exists result_body text;
alter table dispatches add column if not exists result_body_at timestamptz;
