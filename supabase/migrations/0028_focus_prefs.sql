-- Settings › Focus (Paper "Save for next Focus (Dec 18)"): what happens to things marked Next focus in triage.
-- Null = defaults (lib/nextfocus.ts FOCUS_PREFS). Marks themselves live on the loop (context.next_focus).
alter table profiles add column if not exists focus_prefs jsonb;
