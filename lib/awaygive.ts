import { after } from "next/server";
import { sql, USER_ID } from "./db";
import { queueAway } from "./awaybatch";
import { picked, firstBack, type Back, type BackPick } from "./backto";
import type { Plan } from "./handoff";

/**
 * Give Claude something from the Away screen (Paper "Give Claude work from Away (Dec 31)", Pa2G): a task from today's
 * list, or a few typed words. It's planned and queued at once and comes back in the next brief. Claude itself starts
 * GRACE_MS later, so Undo means nothing ever ran, and a tapped answer to the one quick question is in the job it gets.
 */
const GRACE_MS = 20_000;

export type GivePick = { key: string; title: string; source: string | null; url: string | null; minutes: number | null };
export type Give = { text: string } | { pick: GivePick };
export type Given = { ok: true; id: string; back: Back | null; ask: { q: string; options: string[] } | null } | { ok: false; error: string };

/** Typed words get a quiet item of their own, so the result has somewhere to land. */
async function loopForWords(said: string): Promise<string> {
  const db = sql();
  const title = (said.length > 140 ? `${said.slice(0, 139).trimEnd()}…` : said).replace(/^\w/, (c) => c.toUpperCase());
  const key = `ask:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const [row] = await db<{ id: string }[]>`
    insert into loops (user_id, dedupe_key, kind, title, why, summary, source, urgency, status, snooze_until, context)
    values (${USER_ID}, ${key}, 'you_owe', ${title}, 'You gave this to Claude while away', ${said}, 'typed', 'later', 'snoozed', now() + interval '30 days',
            ${db.json({ from_task: true, task: { source: "typed", id: null, title, url: null, typed: true } })})
    returning id`;
  return row.id;
}

export async function give(g: Give): Promise<Given> {
  const { planHandoff } = await import("./handoff");
  const typed = "text" in g;
  let loopId: string;
  if (typed) {
    const said = g.text.trim().slice(0, 1000);
    if (!said) return { ok: false, error: "Say what Claude should do" };
    loopId = await loopForWords(said);
  } else {
    const { loopForTask } = await import("./taskhand");
    const t = g.pick, id = t.key.startsWith("task:") ? t.key.slice(5) : null;
    const l = await loopForTask({ key: id ? t.key : null, id, title: t.title, source: t.source, url: t.url, minutes: t.minutes });
    if (!l.ok) return l;
    loopId = l.loopId;
  }
  const p = await planHandoff(loopId, { quick: typed });
  // Typed words have no task in a task tool, so nothing gets saved back to one.
  const plan: Plan | null = p.ok ? { ...p.plan, ...(typed ? { task: null } : {}) } : null;
  const next = p.ok && p.status === "proposed" ? await queueAway(p.id, loopId, plan!, "") : null;
  if (!p.ok || !next) {
    const { settleTaskLoop } = await import("./taskhand");
    await settleTaskLoop(loopId).catch(() => null);
    return { ok: false, error: p.ok ? "Claude already has this one" : "Claude couldn't start this. Try again." };
  }
  await sql()`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`You gave Claude: ${next.title}`}, ${loopId}, 'brief-me')`.catch(() => null);
  fireSoon(p.id);
  return { ok: true, id: p.id, back: next.back ?? null, ask: next.ask ?? null };
}

/** Start it once the moment to undo has passed. If this never runs, the hourly check-in starts it. */
function fireSoon(id: string, ms = GRACE_MS) {
  after(async () => {
    await new Promise((r) => setTimeout(r, ms));
    const [d] = await sql()<{ id: string }[]>`select id from dispatches where id = ${id} and user_id = ${USER_ID} and status = 'queued'`.catch(() => []);
    if (!d) return;
    const { fireAgent, fireNow } = await import("./opencheck");
    if (!(await fireAgent(id).catch(() => false))) await fireNow().catch(() => false);
  });
}

/** The quick question, answered. False once Claude has started: it already has its instructions. */
export async function answer(id: string, q: string, a: string): Promise<boolean> {
  const { composePrompt } = await import("./handoff");
  const db = sql();
  const [d] = await db<{ plan: Plan; loop_id: string }[]>`select plan, loop_id from dispatches where id = ${id} and user_id = ${USER_ID} and status = 'queued'`;
  if (!d?.plan) return false;
  const said = `${q.trim().slice(0, 100)} ${a.trim().slice(0, 60)}`;
  const plan: Plan = { ...d.plan, ask: null, change: [d.plan.change, said].filter(Boolean).join(". ") };
  const [ok] = await db<{ id: string }[]>`update dispatches set plan = ${db.json(plan as never)}, task = ${composePrompt(plan, id, d.loop_id)} where id = ${id} and status = 'queued' returning id`;
  return !!ok;
}

/** "Change when", any time before it's done. */
export async function setWhen(id: string, pick: BackPick): Promise<Back | null> {
  if ("outline" in pick) return null;
  const db = sql();
  const [d] = await db<{ back: Back | null }[]>`select plan->'back' as back from dispatches where id = ${id} and user_id = ${USER_ID} and status in ('queued','running')`;
  if (!d) return null;
  const back = picked(d.back ?? firstBack({}), pick);
  if (!back) return null;
  const [ok] = await db<{ id: string }[]>`update dispatches set plan = jsonb_set(plan, '{back}', ${db.json(back as never)}) where id = ${id} and status in ('queued','running') returning id`;
  return ok ? back : null;
}

/** Undo, or Stop on the Claude sheet. A task goes back to being yours; a run already going can't report over this. */
export async function stop(id: string): Promise<boolean> {
  const db = sql();
  const [d] = await db<{ loop_id: string | null }[]>`
    update dispatches set status = 'cancelled', plan = coalesce(plan, '{}'::jsonb) || jsonb_build_object('taken_back', now(), 'stopped_from', status)
    where id = ${id} and user_id = ${USER_ID} and status in ('queued','running') returning loop_id`;
  if (!d) return false;
  if (d.loop_id) await db`
    update loops set status = 'dropped', closed_reason = 'Taken back from Claude', closed_at = now()
    where id = ${d.loop_id} and user_id = ${USER_ID} and coalesce((context->>'from_task')::boolean, false)`;
  return true;
}

/** "Undo" right after Stop: it carries on from where it was. */
export async function resume(id: string): Promise<boolean> {
  const db = sql();
  const [d] = await db<{ loop_id: string | null; status: string }[]>`
    update dispatches set status = plan->>'stopped_from', plan = plan - 'taken_back' - 'stopped_from'
    where id = ${id} and user_id = ${USER_ID} and status = 'cancelled' and plan->>'stopped_from' in ('queued','running') and (plan->>'taken_back')::timestamptz > now() - interval '2 minutes'
    returning loop_id, status`;
  if (!d) return false;
  if (d.loop_id) await db`
    update loops set status = 'snoozed', closed_reason = null, closed_at = null, snooze_until = now() + interval '30 days'
    where id = ${d.loop_id} and user_id = ${USER_ID} and status = 'dropped' and closed_reason = 'Taken back from Claude'`;
  if (d.status === "queued") fireSoon(id, 3000);
  return true;
}
