-- The server connects as its own role through the Supabase pooler.
-- Create the role once by hand with a generated password (kept only in Vercel env):
--   create role briefme_app login password '<generated>';
grant usage on schema public to briefme_app;
grant select, insert, update, delete on profiles, loops, briefs, events to briefme_app;
grant execute on function similar_events(text, int), bump_briefs_seen(uuid[]) to briefme_app;
create policy app_all_profiles on profiles for all to briefme_app using (true) with check (true);
create policy app_all_loops on loops for all to briefme_app using (true) with check (true);
create policy app_all_briefs on briefs for all to briefme_app using (true) with check (true);
create policy app_all_events on events for all to briefme_app using (true) with check (true);
