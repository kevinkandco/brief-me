-- Long-term goals the user maps their work to (Paper "Goals you work toward (Dec 10)").
-- Goals are knowledge rows of kind 'goal': suggested from the user's own tools (meeting notes, task-tool
-- objectives and channels, goal tools, docs, where the hours go), confirmed with one tap, never
-- re-suggested once dismissed. Their by-when, push level, state and learned ties live in signals.
-- Items carry the goal they feed in loops.context.goal ({id, name, sure, by}); no new column.
alter table knowledge drop constraint if exists knowledge_kind_check;
alter table knowledge add constraint knowledge_kind_check check (kind in ('person', 'project', 'channel', 'about', 'goal'));
