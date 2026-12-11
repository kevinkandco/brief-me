-- people_handoffs (0018) and rules (0020) turned on row-level security but never got the app policy every other
-- table has, so every insert from the app was refused ("new row violates row-level security policy").
-- Hand to a person never opened, and learned keep-out / always rules were never saved or read.
drop policy if exists app_all_people_handoffs on people_handoffs;
create policy app_all_people_handoffs on people_handoffs for all to briefme_app using (true) with check (true);
drop policy if exists app_all_rules on rules;
create policy app_all_rules on rules for all to briefme_app using (true) with check (true);
