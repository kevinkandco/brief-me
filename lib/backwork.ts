import { sql, USER_ID } from "./db";
import { goAt, heldUntil, isQuestion, morningWords, riskAt, type Back } from "./backto";
import { getIntegration, saveIntegration } from "./realtime";
import type { Plan } from "./handoff";

/**
 * The reading and writing half of "when Claude's work comes back" (lib/backto.ts has the rules and words).
 * A finished round lands on its item here: in the open right away, or held until the morning Kevin asked for.
 * The minute poll (tickBack) does what has to happen on time: write from the outline he didn't get to, send the
 * alert he asked for, and the one alert when stuck work is about to miss its date.
 */

/** When a finished dispatch should show, or null for now. The same test as heldUntil, for the queries and for agents that record with SQL. */
export const HELD_AT = `case when plan->'back'->>'stage' = 'full' and plan->'back'->>'mode' = 'date' and plan->'back'->>'released' is null and ltrim(coalesce(user_part, '')) not ilike 'question:%' and (plan->'back'->>'at')::timestamptz > now() then (plan->'back'->>'at')::timestamptz end`;

/** Claude finished: put it on its item. Held work is snoozed until its morning, everything else is open now. */
export async function landResult(dispatchId: string, loopId: string, result: string, userPart: string | null | undefined) {
  const db = sql();
  await db`update loops set status = case when h.at is null then 'open' else 'snoozed' end, snooze_until = h.at, urgency = case when urgency = 'later' then 'today' else urgency end,
      context = coalesce(context, '{}'::jsonb) || ${db.json({ change: `Claude Code finished: ${result}`, change_at: new Date().toISOString(), claude_question: isQuestion(userPart) })}
    from (select ${db.unsafe(HELD_AT)} as at from dispatches where id = ${dispatchId}) h
    where loops.id = ${loopId} and loops.user_id = ${USER_ID}`;
}

export type Held = { id: string; loop_id: string; title: string; at: string; line: string; finished_at: string; created_at: string };

/** Finished early and waiting for its day. These sit under Waiting on others with "Read it now". */
export async function heldResults(): Promise<Held[]> {
  const db = sql();
  const rows = await db<{ id: string; loop_id: string; title: string; plan: Plan; user_part: string | null; finished_at: Date | null; created_at: Date }[]>`
    select d.id, d.loop_id, l.title, d.plan, d.user_part, d.finished_at, d.created_at from (select *, ${db.unsafe(HELD_AT)} as held_at from dispatches where user_id = ${USER_ID} and status = 'done' and plan ? 'back') d
    join loops l on l.id = d.loop_id
    where d.held_at is not null and not (d.plan ? 'followed_by') and l.status = 'snoozed' order by d.held_at limit 20`.catch(() => []);
  return rows.map((r) => {
    const at = heldUntil(r.plan.back) ?? r.plan.back!.at!;
    return { id: r.id, loop_id: r.loop_id, title: r.plan.title || r.title, at, line: `Claude finished. I'll bring it ${morningWords(at)}.`, finished_at: new Date(r.finished_at ?? r.created_at).toISOString(), created_at: new Date(r.created_at).toISOString() };
  });
}

/** Read it now: it stops being held and sits in Needs you like anything else that's back. */
export async function readNow(dispatchId: string): Promise<{ ok: boolean; loopId?: string }> {
  const db = sql();
  const [d] = await db<{ loop_id: string | null }[]>`
    update dispatches set plan = jsonb_set(plan, '{back,released}', ${db.json(new Date().toISOString())}) where id = ${dispatchId} and user_id = ${USER_ID} and status = 'done' and plan ? 'back' returning loop_id`;
  if (!d?.loop_id) return { ok: false };
  await db`update loops set status = 'open', snooze_until = null where id = ${d.loop_id} and user_id = ${USER_ID} and status = 'snoozed'`;
  return { ok: true, loopId: d.loop_id };
}

// ---------- what he switched off ----------

type Prefs = { no_outline?: string[] };
export const noOutline = async (): Promise<string[]> => (await getIntegration<Prefs>("handoff_back").catch(() => null))?.no_outline ?? [];
/** "If you switch it off for one kind of work, it stays off for that kind." Switching it back on undoes that. */
export async function rememberOutline(category: string, on: boolean) {
  const cur = await noOutline();
  const next = on ? cur.filter((c) => c !== category) : [...new Set([...cur, category])];
  if (next.length !== cur.length) await saveIntegration("handoff_back", { no_outline: next });
}

// ---------- every minute ----------

type TickRow = { id: string; loop_id: string; status: string; plan: Plan; user_part: string | null; result: string | null; result_title: string | null; error: string | null; loop_title: string; loop_status: string; source: string | null; source_url: string | null };

/** One alert, straight to the phone. In shadow mode it's only written down, like every other interrupt. */
async function alert(r: TickRow, line: string, why: string) {
  const db = sql();
  const [p] = await db<{ shadow_mode: boolean }[]>`select shadow_mode from profiles where user_id = ${USER_ID}`;
  await db`insert into events (user_id, type, summary, reason, loop_id, source, source_url, model)
    values (${USER_ID}, ${p?.shadow_mode ? "would_interrupt" : "notified"}, ${line}, ${why}, ${r.loop_id}, 'claude', null, 'back-rule')`;
  if (!p?.shadow_mode) await db`update profiles set last_notified_at = now() where user_id = ${USER_ID}`;
}
/** Mark the alert as sent first, so two polls never send it twice. */
async function claimPing(r: TickRow): Promise<boolean> {
  const db = sql();
  const [c] = await db`update dispatches set plan = jsonb_set(plan, '{back,pinged}', ${db.json(new Date().toISOString())}) where id = ${r.id} and plan->'back'->>'pinged' is null returning id`;
  return !!c;
}

export async function tickBack(now = Date.now()): Promise<number> {
  const db = sql();
  // The newest round of each item that's back from Claude and not answered yet.
  const rows = await db<TickRow[]>`
    select d.id, d.loop_id, d.status, d.plan, d.user_part, d.result, d.result_title, d.error, l.title as loop_title, l.status as loop_status, l.source, l.source_url
    from dispatches d join loops l on l.id = d.loop_id
    where d.user_id = ${USER_ID} and d.status in ('done','failed') and d.plan ? 'back' and not (d.plan ? 'followed_by') and d.reviewed_at is null
      and l.status not in ('closed','dropped') and coalesce(d.finished_at, d.created_at) > now() - interval '30 days'
      and not exists (select 1 from dispatches n where n.loop_id = d.loop_id and n.created_at > d.created_at and n.status in ('queued','running','done','failed'))
    limit 50`.catch(() => [] as TickRow[]);
  const hour = Number(new Date(now).toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }));
  let n = 0;
  for (const r of rows) {
    const b = r.plan.back as Back;
    const name = r.plan.thing || r.plan.task?.title || r.loop_title;
    const stuck = r.status === "failed" || isQuestion(r.user_part);
    if (stuck) {
      // Claude can't go on without him. It's in the brief; with a date coming up it gets one alert, in the daytime.
      if (r.status === "failed" && b.need_by && r.loop_status === "snoozed") await db`update loops set status = 'open', snooze_until = null where id = ${r.loop_id} and status = 'snoozed' and snooze_until > now() + interval '7 days'`;
      const risk = riskAt(b);
      if (b.pinged || !risk || now < risk || hour < 8 || hour >= 20) continue;
      if (b.need_by && Date.parse(`${b.need_by}T23:59:59-08:00`) < now) continue;
      if (!(await claimPing(r))) continue;
      const q = r.user_part?.replace(/^\s*Question:\s*/i, "").split("\n")[0].trim();
      await alert(r, r.status === "failed" ? `Claude couldn't finish: ${name}` : `Claude needs one answer: ${q}`, r.status === "failed" ? "It has a date coming up, so there's still time to do something about it." : `It can't finish ${name} on time without this.`);
      n++;
      continue;
    }
    if (b.stage === "outline") {
      const go = goAt(b);
      if (!go || now < go) continue;
      const { approveOutline } = await import("./followup");
      if ((await approveOutline(r.id, "late")).ok) n++;
      continue;
    }
    if (b.mode === "moment" && !b.pinged && (await claimPing(r))) {
      await alert(r, `Claude finished: ${r.result_title || name}`, "You asked for an alert when this was done.");
      n++;
    }
  }
  return n;
}
