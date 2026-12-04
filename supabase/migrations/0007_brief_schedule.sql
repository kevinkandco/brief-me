-- When briefs arrive: set times, or adapted to the calendar. Read by the check-in through brief_due().
alter table profiles add column if not exists brief_schedule jsonb not null
  default '{"mode":"set","morning":"06:45","evening":null,"weekends":false}'::jsonb;

-- Which scheduled brief (if any) the check-in should write now. Pass today's first meeting start (or null).
-- Runs happen hourly at :37, so a brief counts as due from 59 minutes before its target time.
create or replace function brief_due(first_meeting timestamptz default null, uid text default 'me')
returns text language plpgsql stable as $$
declare
  s jsonb; tz text := 'America/Los_Angeles';
  local_now timestamp := (now() at time zone tz);
  today date := local_now::date;
  dow int := extract(isodow from local_now);
  target timestamp; fm timestamp;
begin
  select brief_schedule into s from profiles where user_id = uid;
  if s is null then return null; end if;
  if dow >= 6 and not coalesce((s->>'weekends')::boolean, false) then return null; end if;

  if not exists (select 1 from briefs where user_id = uid and kind = 'morning'
                 and created_at >= (today::timestamp at time zone tz)) then
    if s->>'mode' = 'calendar' then
      fm := first_meeting at time zone tz;
      if fm is not null and fm::date = today then
        target := greatest(today + time '06:00', least(fm - interval '45 minutes', today + time '09:00'));
      else
        target := today + coalesce((s->>'morning')::time, time '08:00');
      end if;
    else
      target := today + coalesce((s->>'morning')::time, time '06:45');
    end if;
    if local_now >= target - interval '59 minutes' then return 'morning'; end if;
  end if;

  if s->>'evening' is not null and not exists (select 1 from briefs where user_id = uid and kind = 'evening'
                 and created_at >= (today::timestamp at time zone tz)) then
    target := today + (s->>'evening')::time;
    if local_now >= target - interval '59 minutes' and local_now < today + time '23:00' then return 'evening'; end if;
  end if;
  return null;
end $$;
