import { sql, USER_ID } from "./db";
import type { Plan, PlanTask } from "./firewall";

/**
 * Done from Focus or Away. Kevin checks off a task he planned in his task tool (Sunsama today, whatever he uses
 * tomorrow). Brief Me marks it done in its own copy of today's plan right away, so it leaves Focus, the
 * picks and Away at once, and queues the write. The app has no task-tool access of its own: the check-in
 * makes the change through the user's own connector, then calls task_written so the app can say it landed.
 *
 * The queue lives on the task inside the latest plan snapshot (no new table):
 *   done_by: "you", done_at, write: "complete" | "reopen" (pending), written: "complete" | "reopen", write_error
 */
export type WriteTask = PlanTask & { done_by?: "you"; done_at?: string; write?: "complete" | "reopen" | null; written?: "complete" | "reopen" | null; write_error?: string | null; written_at?: string | null; undone_at?: string | null };
type WPlan = Omit<Plan, "tasks"> & { tasks?: WriteTask[] };
type Snap = { id: string; source: string; plan: WPlan };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const same = (t: WriteTask, id: string | null, title: string | null) =>
  (id && t.id === id) || (!!title && t.title?.trim().toLowerCase() === title.trim().toLowerCase());

async function latest(): Promise<Snap[]> {
  await heal();
  return sql()<Snap[]>`
    select distinct on (source) id, source, plan from plan_snapshots
    where user_id = ${USER_ID} and day = ${today()}
    order by source, created_at desc`.catch(() => []);
}
async function put(s: Snap) {
  const db = sql();
  await db`update plan_snapshots set plan = ${db.json(s.plan as never)} where id = ${s.id}`;
}

/** Find a task in today's plans by id (task:<id>) or title. */
async function find(id: string | null, title: string | null): Promise<{ snap: Snap; task: WriteTask } | null> {
  for (const snap of await latest()) {
    const task = (snap.plan.tasks ?? []).find((t) => same(t, id, null)) ?? (snap.plan.tasks ?? []).find((t) => same(t, null, title));
    if (task) return { snap, task };
  }
  return null;
}

export type DoneResult = { title: string; source: string | null; queued: boolean; id: string | null };

/**
 * Mark a task done. key is what Focus shows: task:<id>, loop:<id> (a pick from the focus call) or own:<text>.
 * A loop is closed as "You marked it done", and if it is a task in a task tool, that task is queued too.
 */
export async function markDone(key: string | null, title: string | null): Promise<DoneResult | null> {
  const { fromStepKey } = await import("./goalline");
  const step = fromStepKey(key);
  if (step) {
    // A goal's own small step: it lives on the goal, not in a task tool.
    const was = await (await import("./goalweek")).stepDone(step.goalId, step.stepId).catch(() => null);
    return was ? { title: was.title, source: null, queued: false, id: null } : title ? { title, source: null, queued: false, id: null } : null;
  }
  const db = sql();
  let id: string | null = key?.startsWith("task:") ? key.slice(5) : null;
  let name = title;
  if (key?.startsWith("loop:")) {
    const loopId = key.slice(5);
    const [l] = await db<{ title: string; context: { task?: { id?: string; source?: string } } | null }[]>`
      select title, context from loops where user_id = ${USER_ID} and id = ${loopId}`.catch(() => []);
    if (l) {
      name = l.title;
      id = l.context?.task?.id ?? null;
      await db`update loops set status = 'closed', closed_reason = 'You marked it done', closed_at = now()
               where user_id = ${USER_ID} and id = ${loopId} and status in ('open','waiting','snoozed')`.catch(() => null);
    }
  }
  const hit = await find(id, name);
  // One Brief Me keeps itself (lib/tasks.ts). Copied in from a tool, it's checked off in both.
  const tasks = await import("./tasks");
  const own = await tasks.findRow(id ?? hit?.task.id ?? null, name);
  if (own) {
    await tasks.completeTask(own);
    void (await import("./tasklist")).pushSoon();
    if (!hit) {
      await closeLoops(own.id);
      await db`insert into events (user_id, type, summary, source) values (${USER_ID}, 'handled', ${`You marked "${own.title}" done`}, 'brief-me')`.catch(() => null);
      return { title: own.title, source: own.origin ?? await tasks.homeSource(), queued: false, id: own.id };
    }
  }
  if (!hit) return name ? { title: name, source: null, queued: false, id: null } : null;
  const { snap, task } = hit;
  // Already written as done and not reopened since: nothing to send again.
  const needs = !(task.written === "complete" && !task.write);
  Object.assign(task, { done: true, done_by: "you", done_at: new Date().toISOString(), undone_at: null, write: needs ? "complete" : null, write_error: null });
  await put(snap);
  // Close loops that were about this task, with the same honest reason.
  if (task.id) await closeLoops(task.id);
  await db`insert into events (user_id, type, summary, source) values (${USER_ID}, 'handled', ${`You marked "${task.title}" done`}, ${snap.source})`.catch(() => null);
  return { title: task.title, source: snap.source, queued: needs, id: task.id ?? null };
}

const closeLoops = (taskId: string) => sql()`update loops set status = 'closed', closed_reason = 'You marked it done', closed_at = now()
  where user_id = ${USER_ID} and status in ('open','waiting','snoozed') and context->'task'->>'id' = ${taskId}`.catch(() => null);
const reopenLoops = (taskId: string) => sql()`update loops set status = 'open', closed_reason = null, closed_at = null
  where user_id = ${USER_ID} and status = 'closed' and closed_reason in ('You marked it done', 'You marked it done in Focus') and context->'task'->>'id' = ${taskId}`.catch(() => null);

/** Undo a Done. If the write hasn't gone out yet, it is simply dropped; if it has, the task is reopened in the tool. */
export async function undoDone(source: string, id: string | null, title: string | null) {
  const tasks = await import("./tasks");
  const own = await tasks.findRow(id, title, "done");
  const reopened = own ? await tasks.reopenTask(own.id) : false;
  if (reopened) { await reopenLoops(own!.id); void (await import("./tasklist")).pushSoon(); }
  const snap = (await latest()).find((s) => (source ? s.source === source : (s.plan.tasks ?? []).some((t) => same(t, id, null))));
  const task = snap?.plan.tasks?.find((t) => same(t, id, null)) ?? snap?.plan.tasks?.find((t) => same(t, null, title));
  if (!snap || !task || task.done_by !== "you") return reopened;
  const written = task.written === "complete";
  Object.assign(task, { done: false, done_by: undefined, done_at: undefined, undone_at: new Date().toISOString(), write: written ? "reopen" : null, write_error: null });
  await put(snap);
  if (task.id) await reopenLoops(task.id);
  return true;
}

export type PendingWrite = { source: string; id: string | null; title: string; url: string | null; action: "complete" | "reopen"; asked_at: string | null };

/** What the check-in has to write to the user's task tools. */
export async function pendingWrites(): Promise<PendingWrite[]> {
  const out: PendingWrite[] = [];
  for (const s of await latest())
    for (const t of s.plan.tasks ?? [])
      if (t.write) out.push({ source: s.source, id: t.id ?? null, title: t.title, url: t.url ?? null, action: t.write, asked_at: t.done_at ?? null });
  return out;
}

/** The check-in reports back after writing (or failing to write) a change through the connector. */
export async function taskWritten(source: string, id: string | null, title: string | null, action: "complete" | "reopen", ok: boolean, error?: string | null) {
  const snap = (await latest()).find((s) => s.source === source.toLowerCase());
  const task = snap?.plan.tasks?.find((t) => same(t, id, null)) ?? snap?.plan.tasks?.find((t) => same(t, null, title));
  if (!snap || !task) return { ok: false, error: "No such task in today's plan" };
  if (ok) Object.assign(task, { write: task.write === action ? null : task.write, written: action, written_at: new Date().toISOString(), write_error: null });
  else Object.assign(task, { write_error: (error ?? "failed").slice(0, 200) });
  await put(snap);
  if (!ok) await sql()`insert into events (user_id, type, summary, source) values (${USER_ID}, 'connector_unavailable', ${`Couldn't mark "${task.title}" ${action === "complete" ? "done" : "not done"} in ${source}: ${error ?? "failed"}`}, ${source})`.catch(() => null);
  return { ok: true };
}

/**
 * The check-in saves a fresh snapshot every run, and it can read the tool before the write went out.
 * Carry Kevin's own Done (and any pending write) forward from the newest earlier snapshot that has one,
 * so a task he checked off never pops back into Focus. Once the tool shows it done, the write is settled.
 */
export function carryForward(prev: Plan, plan: Plan): Plan {
  const has = (t: WriteTask) => !!(t.done_by || t.write || t.written || t.undone_at);
  const mine = ((prev.tasks ?? []) as WriteTask[]).filter(has);
  if (!mine.length) return plan;
  const tasks = ((plan.tasks ?? []) as WriteTask[]).map((t) => ({ ...t }));
  for (const m of mine) {
    const t = tasks.find((x) => same(x, m.id ?? null, null)) ?? tasks.find((x) => same(x, null, m.title));
    if (!t || has(t)) continue; // already carried
    const keep = { done_by: m.done_by, done_at: m.done_at, written: m.written, written_at: m.written_at, write_error: m.write_error, undone_at: m.undone_at };
    if (m.write === "complete") Object.assign(t, keep, t.done ? { write: null, written: "complete", write_error: null } : { done: true, write: "complete" });
    else if (m.write === "reopen") Object.assign(t, keep, !t.done ? { write: null, written: "reopen", done_by: undefined, write_error: null } : { done: false, write: "reopen" });
    else if (m.done_by === "you") Object.assign(t, keep, { done: true });
    else Object.assign(t, keep);
  }
  return { ...plan, tasks };
}
const marked = (p: Plan) => ((p.tasks ?? []) as WriteTask[]).some((t) => t.done_by || t.write || t.written || t.undone_at);

/** Bring markers forward into the newest snapshot of each tool today. Called on every read of today's plan. */
export async function heal() {
  const db = sql();
  const rows: { id: string; source: string; plan: Plan }[] = await db<{ id: string; source: string; plan: Plan }[]>`
    select id, source, plan from plan_snapshots where user_id = ${USER_ID} and day = ${today()}
    order by source, created_at desc`.then((r) => [...r]).catch(() => []);
  const bySource = new Map<string, typeof rows>();
  for (const r of rows) bySource.set(r.source, [...(bySource.get(r.source) ?? []), r]);
  for (const list of bySource.values()) {
    const [top, ...older] = list;
    const prev = older.find((r) => marked(r.plan));
    if (!top || !prev) continue;
    const plan = carryForward(prev.plan, top.plan);
    if (JSON.stringify(plan) === JSON.stringify(top.plan)) continue;
    await db`update plan_snapshots set plan = ${db.json(plan as never)} where id = ${top.id}`.catch(() => null);
  }
}

/** The last thing you checked off in this focus session, with where its write stands. */
export async function lastDone(sinceIso: string | null): Promise<{ title: string; source: string; id: string | null; at: string; state: "pending" | "written" | "failed" | "local" } | null> {
  let best: { t: WriteTask; source: string } | null = null;
  for (const s of await latest())
    for (const t of s.plan.tasks ?? [])
      if (t.done_by === "you" && t.done_at && (!sinceIso || t.done_at >= sinceIso) && (!best || t.done_at > best.t.done_at!)) best = { t, source: s.source };
  const [own] = await sql()<{ id: string; title: string; at: string; dirty: boolean; origin: string | null; page_id: string | null }[]>`
    select id, title, done_at as at, dirty, origin, page_id from tasks where user_id = ${USER_ID} and status = 'done' and done_at >= ${new Date(sinceIso ?? Date.now() - 12 * 3600_000)}
    order by done_at desc limit 1`.catch(() => []);
  if (own && own.id !== best?.t.id && (!best || new Date(own.at).toISOString() > best.t.done_at!)) {
    return { title: own.title, source: own.origin ?? await (await import("./tasks")).homeSource(), id: own.id, at: new Date(own.at).toISOString(), state: "local" };
  }
  if (!best) return null;
  const { t, source } = best;
  const state = t.write_error ? "failed" : t.write ? "pending" : t.written === "complete" ? "written" : "local";
  return { title: t.title, source, id: t.id ?? null, at: t.done_at!, state };
}
