-- Delegate with context found for you (Dec 14 2026, Paper "Delegate with context found for you").
-- found: what Brief Me found to send with a typed ask ({chosen, others, subject, nudges:[{at,text}]}).
-- nudge_auto: how many nudges Brief Me may send on its own before it brings a quiet hand-off back to Kevin.
alter table people_handoffs add column if not exists found jsonb;
alter table people_handoffs add column if not exists nudge_auto int not null default 0;
alter table people_handoffs add column if not exists nudges_sent int not null default 0;
