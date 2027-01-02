-- Which goal each task moves (Jan 2 2027, Paper "Goals as habits (Jan 1)", round 3). tasks.goal keeps the name of the goal
-- once it's settled. These say how it got there, and hold a guess until Kevin answers it. Only adds columns.
--   goal_by    you | auto (I'm sure, or sure it's for no goal) | guess (waits for a yes) | null (not looked at yet)
--   goal_guess the goal I think it moves, when goal_by is 'guess'
--   goal_why   one plain line for the quick sort
alter table tasks add column if not exists goal_by text check (goal_by in ('you', 'auto', 'guess'));
alter table tasks add column if not exists goal_guess uuid;
alter table tasks add column if not exists goal_why text;
create index if not exists tasks_goal_by on tasks (user_id, goal_by) where status = 'open';
