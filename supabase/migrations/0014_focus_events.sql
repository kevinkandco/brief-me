-- Brief that watches (PR 37) stores the focus call and the time picture as events rows.
alter table events drop constraint if exists events_type_check;
alter table events add constraint events_type_check
  check (type = any (array['would_interrupt','notified','draft','handled','missed','run','focus','time']));
