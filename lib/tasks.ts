import { randomUUID } from "node:crypto";
import { sql, USER_ID } from "./db";
import type { Plan, PlanTask } from "./firewall";
import { dayInLine, daysBetween, nextOccurrence, parseRepeat, plusDays, todayYmd } from "./tasktext";
import * as gm from "./goalcount";

/**
 * Tasks Brief Me keeps itself (migration 0031). Anything you add here lives in this table, and a task from a
 * connected task tool is copied in, under the same id, the first time you change it here ("adopted"). From then
 * on the tool's own copy is hidden from today's list. Checking a copied task off still checks it off in the tool
 * (lib/taskdone), so the two stay in step; days and times don't go back. lib/tasklist.ts mirrors the rows to the
 * list you picked. Every read tolerates the migration not being applied yet.
 */
export type Step = { title: string; done?: boolean; minutes?: number | null };
export type AfterEvent = { title: string; start: string; end: string };
export type Task = {
  id: string; title: string; status: "open" | "done" | "gone"; day: string | null; due: string | null; minutes: number | null; spent: number;
  repeats: string | null; skipped: string | null; prev_id: string | null; area: string | null; goal: string | null; notes: string | null; steps: Step[];
  people: string | null; url: string | null; origin: string | null; after_event: AfterEvent | null; moves: number; asked_at: string | null;
  first_day: string | null; done_at: string | null; page_id: string | null; page_url: string | null; dirty: boolean; updated_at: string;
};
export type Patch = Partial<Pick<Task, "title" | "status" | "day" | "due" | "minutes" | "spent" | "repeats" | "skipped" | "area" | "goal" | "notes" | "steps" | "people" | "url" | "after_event" | "moves" | "done_at" | "first_day">>;
export type Why = "you" | "leftover" | "spread" | "repeat" | "added";

const cols = () => sql()`id, title, status, to_char(day, 'YYYY-MM-DD') as day, to_char(due, 'YYYY-MM-DD') as due, minutes, spent, repeats,
  to_char(skipped, 'YYYY-MM-DD') as skipped, prev_id, area, goal, notes, steps, people, url, origin, after_event, moves, asked_at::text as asked_at,
  to_char(first_day, 'YYYY-MM-DD') as first_day, done_at::text as done_at, page_id, page_url, dirty, updated_at::text as updated_at`;

export async function getTask(id: string): Promise<Task | null> {
  const [t] = await sql()<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and id = ${id}`.catch(() => []);
  return t ?? null;
}
export async function openTasks(): Promise<Task[]> {
  return [...(await sql()<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and status = 'open' order by day nulls last, created_at`.catch(() => []))];
}
/** Open tasks between two days (inclusive), plus ones finished on those days. */
export async function tasksBetween(from: string, to: string): Promise<Task[]> {
  return [...(await sql()<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and status in ('open', 'done') and day between ${from} and ${to}
    order by status desc, coalesce(minutes, 30), created_at`.catch(() => []))];
}

// ---- Copying one in from a task tool ----------------------------------------------------------------

/** Task ids as rows use them: what follows "task:" in a key. */
export const idOfKey = (key: string | null | undefined) => (key?.startsWith("task:") ? key.slice(5) : null);

type SnapTask = PlanTask & { source: string };
async function snapTasks(): Promise<SnapTask[]> {
  const rows = await sql()<{ source: string; plan: Plan }[]>`
    select distinct on (source) source, plan from plan_snapshots where user_id = ${USER_ID} and day >= ${plusDays(todayYmd(), -2)}
    order by source, created_at desc`.catch(() => []);
  return rows.flatMap((r) => (r.plan.tasks ?? []).map((t) => ({ ...t, source: r.source })));
}

/** Make sure these tasks live here. Ones that already do are left alone. Returns the rows. */
export async function adopt(ids: string[]): Promise<Task[]> {
  const db = sql();
  const have = new Set((await db<{ id: string }[]>`select id from tasks where user_id = ${USER_ID} and id = any(${ids})`).map((r) => r.id));
  const need = ids.filter((i) => !have.has(i));
  if (need.length) {
    const snaps = await snapTasks();
    const today = todayYmd();
    const rows = need.flatMap((id) => {
      const t = snaps.find((x) => (x.id ?? x.title) === id);
      if (!t) return [];
      return [{
        user_id: USER_ID, id, title: t.title, status: t.done ? "done" : "open", day: today, minutes: t.minutes_planned || null, spent: Math.round(t.minutes_spent ?? 0),
        area: t.project ?? null, goal: t.objective ?? null, notes: t.notes ?? null, url: t.url ?? null, origin: t.source,
        first_day: plusDays(today, -(t.rolled_over_days ?? 0)),
      }];
    });
    if (rows.length) await db`insert into tasks ${db(rows)} on conflict (user_id, id) do nothing`;
  }
  return [...(await db<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and id = any(${ids})`)];
}

/** A task as it stands, without copying it in. Opening one to look at it changes nothing. */
export async function peekTask(id: string): Promise<Task | null> {
  const mine = await getTask(id);
  if (mine) return mine;
  const t = (await snapTasks()).find((x) => (x.id ?? x.title) === id);
  if (!t) return null;
  const today = todayYmd();
  return {
    id, title: t.title, status: t.done ? "done" : "open", day: today, due: null, minutes: t.minutes_planned || null, spent: Math.round(t.minutes_spent ?? 0), repeats: null, skipped: null, prev_id: null,
    area: t.project ?? null, goal: t.objective ?? null, notes: t.notes ?? null, steps: [], people: null, url: t.url ?? null, origin: t.source, after_event: null, moves: 0, asked_at: null,
    first_day: plusDays(today, -(t.rolled_over_days ?? 0)), done_at: null, page_id: null, page_url: null, dirty: false, updated_at: "",
  };
}

// ---- Changing ---------------------------------------------------------------------------------------

const MOVED: (keyof Patch)[] = ["day", "status", "after_event", "minutes", "repeats"];

async function write(id: string, p: Patch) {
  const db = sql();
  const { steps, after_event, ...flat } = p;
  const set: Record<string, unknown> = { ...flat };
  if ("steps" in p) set.steps = db.json((steps ?? []) as never);
  if ("after_event" in p) set.after_event = after_event ? db.json(after_event as never) : null;
  await db`update tasks set ${db(set as never)}, dirty = true, updated_at = now() where user_id = ${USER_ID} and id = ${id}`;
}

/** Change tasks by id, keeping what they were so the batch can be undone. */
export async function change(list: { id: string; patch: Patch }[], why: Why, batch: string = randomUUID()): Promise<{ batch: string; n: number }> {
  const db = sql();
  const before = new Map((await adopt(list.map((l) => l.id))).map((t) => [t.id, t]));
  const mine = list.filter((l) => before.has(l.id));
  const log = mine.filter((l) => Object.keys(l.patch).some((k) => MOVED.includes(k as keyof Patch))).map((l) => {
    const b = before.get(l.id)!;
    return { user_id: USER_ID, batch, task_id: l.id, before: db.json({ day: b.day, status: b.status, after_event: b.after_event, minutes: b.minutes, repeats: b.repeats, moves: b.moves, skipped: b.skipped } as never), why, to_day: l.patch.day !== undefined ? l.patch.day : b.day };
  });
  if (log.length) await db`insert into task_moves ${db(log as never)}`;
  for (let i = 0; i < mine.length; i += 6) await Promise.all(mine.slice(i, i + 6).map(({ id, patch }) => {
    const b = before.get(id)!;
    const p: Patch = { ...patch };
    // Putting something off counts; the third time, Brief Me asks what's in the way.
    if (p.day !== undefined && p.moves === undefined && b.day && why !== "repeat" && why !== "spread" && (p.day === null || p.day > b.day)) p.moves = b.moves + 1;
    if (p.day && !b.first_day) p.first_day = p.day;
    // A new day drops "after the meeting" unless it was set with it.
    if (p.day !== undefined && p.after_event === undefined && b.after_event) p.after_event = null;
    return write(id, p);
  }));
  return { batch, n: mine.length };
}

export async function undoBatch(batch: string): Promise<number> {
  const db = sql();
  const rows = await db<{ task_id: string; before: Patch | null }[]>`
    update task_moves set undone_at = now() where user_id = ${USER_ID} and batch = ${batch} and undone_at is null returning task_id, before`;
  for (const r of rows) {
    if (r.before) { const { from: _from, ...was } = r.before as Patch & { from?: string }; await write(r.task_id, was); }
    else await remove(r.task_id);
  }
  return rows.length;
}

/** Take a row back out. One already in your list there is marked let go instead. */
async function remove(id: string) {
  const db = sql();
  const gone = await db`delete from tasks where user_id = ${USER_ID} and id = ${id} and page_id is null and status = 'open' returning id`;
  if (!gone.length) await write(id, { status: "gone" });
}

export type NewTask = { title: string; day?: string | null; minutes?: number | null; repeats?: string | null; area?: string | null; notes?: string | null; url?: string | null; due?: string | null; goal?: string | null; people?: string | null };
export async function addTask(t: NewTask): Promise<{ task: Task; batch: string }> {
  const db = sql();
  const id = `bm${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
  const batch = randomUUID();
  const row = { user_id: USER_ID, id, title: t.title.trim().slice(0, 300), day: t.day ?? null, first_day: t.day ?? null, minutes: t.minutes ?? null, repeats: t.repeats ?? null, area: t.area ?? null, notes: t.notes ?? null, url: t.url ?? null, due: t.due ?? null, goal: t.goal ?? null, people: t.people ?? null };
  const [task] = await db<Task[]>`insert into tasks ${db(row)} returning ${cols()}`;
  await db`insert into task_moves (user_id, batch, task_id, before, why, to_day) values (${USER_ID}, ${batch}, ${id}, null, 'added', ${row.day})`;
  return { task, batch };
}

// ---- Done ---------------------------------------------------------------------------------------------

/** Done here. A repeating one makes its next copy, so there's only ever one open. */
export async function completeTask(t: Task, at = new Date()): Promise<Task | null> {
  const db = sql();
  const [hit] = await db<{ id: string }[]>`update tasks set status = 'done', done_at = ${at}, dirty = true, updated_at = now()
    where user_id = ${USER_ID} and id = ${t.id} and status = 'open' returning id`;
  if (!hit) return null;
  // What it moved counts that goal's day (lib/goalmatch.ts).
  await gm.countTask(t.id).catch((e) => console.error("countTask", (e as Error).message));
  const rule = parseRepeat(t.repeats);
  if (!rule) return null;
  const today = todayYmd(at.getTime());
  const day = nextOccurrence(rule, t.day && t.day > today ? t.day : today);
  const row = { user_id: USER_ID, id: `bm${Date.now().toString(36)}${randomUUID().slice(0, 6)}`, title: t.title, day, first_day: day, minutes: t.minutes, repeats: t.repeats, area: t.area, goal: t.goal, notes: t.notes, url: t.url, people: t.people, prev_id: t.id, steps: db.json((t.steps ?? []).map((s) => ({ ...s, done: false })) as never) };
  const [next] = await db<Task[]>`insert into tasks ${db(row as never)} returning ${cols()}`;
  if (next) await db`update tasks n set goal_by = o.goal_by, goal_guess = o.goal_guess, goal_why = o.goal_why from tasks o where n.user_id = ${USER_ID} and n.id = ${next.id} and o.user_id = n.user_id and o.id = ${t.id}`.catch(() => null);
  return next ?? null;
}
export async function reopenTask(id: string): Promise<boolean> {
  const db = sql();
  const r = await db`update tasks set status = 'open', done_at = null, dirty = true, updated_at = now() where user_id = ${USER_ID} and id = ${id} and status = 'done' returning id`;
  if (!r.length) return false;
  await gm.uncountTask(id).catch(() => null);
  for (const n of await db<{ id: string }[]>`select id from tasks where user_id = ${USER_ID} and prev_id = ${id} and status = 'open'`) await remove(n.id);
  return true;
}
/** Find an open or just-finished row by id, else by its exact title. */
export async function findRow(id: string | null, title: string | null, status: "open" | "done" = "open"): Promise<Task | null> {
  if (id) { const t = await getTask(id); if (t) return t.status === status ? t : null; }
  if (!title) return null;
  const [t] = await sql()<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and status = ${status} and lower(title) = ${title.trim().toLowerCase()} order by updated_at desc limit 1`.catch(() => []);
  return t ?? null;
}

// ---- Today's plan -------------------------------------------------------------------------------------

/** What a task you keep here is called in lists: the tool your list is in, or nothing. */
export async function homeSource(): Promise<string> {
  const [r] = await sql()<{ tool: string | null }[]>`select data->>'tool' as tool from integrations where user_id = ${USER_ID} and provider = 'task_list'`.catch(() => []);
  return r?.tool ?? "briefme";
}

/** Tool snapshots with the tasks that live here now taken out, and this table's own tasks for today put in. */
export async function mergeToday(plans: { source: string; plan: Plan; created_at: Date }[]): Promise<{ source: string; plan: Plan; created_at: Date }[]> {
  const db = sql();
  const today = todayYmd();
  const ids = plans.flatMap((p) => (p.plan.tasks ?? []).map((t) => t.id ?? t.title));
  const [known, mine] = await Promise.all([
    ids.length ? db<{ id: string; status: string }[]>`select id, status from tasks where user_id = ${USER_ID} and id = any(${ids})` : [],
    db<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and (
      (status = 'open' and day <= ${today} and (after_event is null or (after_event->>'end')::timestamptz <= now()))
      or (status = 'done' and (done_at at time zone 'America/Los_Angeles')::date = ${today}::date)) order by created_at`,
  ]).catch(() => [[], []] as [{ id: string; status: string }[], Task[]]);
  if (!known.length && !mine.length) return plans;
  const st = new Map(known.map((k) => [k.id, k.status]));
  // Done in the tool itself since: it's done here too.
  const doneThere = plans.flatMap((p) => (p.plan.tasks ?? []).filter((t) => t.done && st.get(t.id ?? t.title) === "open").map((t) => t.id ?? t.title));
  if (doneThere.length) for (const t of await adopt(doneThere)) { await completeTask(t).catch(() => null); t.status = "done"; const m = mine.find((x) => x.id === t.id); if (m) m.status = "done"; }
  const home = mine.length ? await homeSource() : "briefme";
  const out = plans.map((p) => ({ ...p, plan: { ...p.plan, tasks: (p.plan.tasks ?? []).filter((t) => !st.has(t.id ?? t.title)) } }));
  for (const t of mine) {
    const source = t.origin ?? home;
    const was = plans.find((p) => p.source === source)?.plan.tasks?.find((x) => (x.id ?? x.title) === t.id);
    let p = out.find((x) => x.source === source);
    if (!p) out.push(p = { source, plan: { tasks: [] }, created_at: new Date() });
    p.plan.tasks!.push({
      id: t.id, title: t.title, done: t.status === "done", minutes_planned: t.minutes, minutes_spent: t.spent, project: t.area, objective: t.goal,
      url: t.url ?? t.page_url, notes: t.notes, rolled_over_days: t.first_day && t.first_day < today ? daysBetween(t.first_day, today) : 0, timebox: was?.timebox ?? null, linked: was?.linked,
    });
  }
  return out;
}

// ---- Time spent in Focus ------------------------------------------------------------------------------

/** Time on a task in Focus or Away goes on the task itself. Called when you switch, finish it, or the mode ends. */
export async function creditFocus(w: { key?: string | null; title?: string; none?: boolean; at: string } | null, until: Date | null) {
  const id = idOfKey(w?.key);
  if (!w || !id || w.none || !w.title) return;
  const end = Math.min(Date.now(), until ? new Date(until).getTime() : Infinity);
  const min = Math.min(240, Math.round((end - Date.parse(w.at)) / 60_000));
  if (!(min >= 1)) return;
  if (!(await adopt([id])).length) return;
  await sql()`update tasks set spent = spent + ${min}, dirty = true, updated_at = now() where user_id = ${USER_ID} and id = ${id}`;
}

/** How long it will likely take, from your last finished tasks in the same area. Null until there are three to go on. */
export async function likely(t: { area: string | null; minutes: number | null; id: string }): Promise<{ minutes: number; times: number; n: number } | null> {
  if (!t.minutes || !t.area) return null;
  const rows = await sql()<{ r: number }[]>`select spent::float / minutes as r from tasks where user_id = ${USER_ID} and status = 'done' and area = ${t.area} and id <> ${t.id}
    and minutes > 0 and spent >= 3 order by done_at desc nulls last limit 9`.catch(() => []);
  if (rows.length < 3) return null;
  const s = rows.map((x) => Number(x.r)).sort((a, b) => a - b);
  const times = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  if (times < 1.2 && times > 0.8) return null;
  const minutes = Math.max(5, Math.round((t.minutes * times) / 5) * 5);
  return minutes === t.minutes ? null : { minutes, times: Math.round(times * 10) / 10, n: rows.length };
}

// ---- Leftovers and repeats -----------------------------------------------------------------------------

/** Anything still open from a day that has passed moves to the first day with room. Safe to call on every page load. */
export async function rollOver(): Promise<number> {
  const db = sql();
  const today = todayYmd();
  const old = await db<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and status = 'open' and day < ${today} order by day, coalesce(minutes, 30)`.catch(() => []);
  if (!old.length) return 0;
  const { roomDays, pickDay } = await import("./room");
  const days = await roomDays();
  const batch = randomUUID();
  let n = 0;
  for (const t of old) {
    const rule = parseRepeat(t.repeats);
    const nextUp = rule ? nextOccurrence(rule, t.day!) : null;
    let day: string, skipped = t.skipped, why: Why = "leftover";
    if (rule && nextUp! <= today) {
      // It came round again before you got to it: keep the newest one only.
      day = nextUp!;
      for (let x = nextOccurrence(rule, day); x <= today; x = nextOccurrence(rule, day)) day = x;
      if (day < today) day = today;
      skipped = t.day; why = "repeat";
    } else {
      day = pickDay(days, t.minutes ?? 30, t.area);
      if (nextUp && day >= nextUp) day = plusDays(nextUp, -1) >= today ? plusDays(nextUp, -1) : today;
    }
    const d = days.find((x) => x.ymd === day);
    if (d) { d.planned += t.minutes ?? 30; d.left = Math.max(0, d.left - (t.minutes ?? 30)); }
    // Two page loads at once: only the one that changes the row logs it.
    const hit = await db`update tasks set day = ${day}, skipped = ${skipped}, moves = moves + ${why === "leftover" ? 1 : 0}, after_event = null, dirty = true, updated_at = now()
      where user_id = ${USER_ID} and id = ${t.id} and status = 'open' and day = ${t.day} returning id`;
    if (!hit.length) continue;
    n++;
    await db`insert into task_moves (user_id, batch, task_id, before, why, to_day) values (${USER_ID}, ${batch}, ${t.id},
      ${db.json({ day: today, from: t.day, moves: t.moves, skipped: t.skipped, after_event: t.after_event } as never)}, ${why}, ${day})`;
  }
  return n;
}

export type TaskNews = {
  spread: { batch: string; line: string } | null;
  moved: { batch: string; line: string; why: string | null; tasks: { id: string; title: string }[] } | null;
  stuck: { id: string; title: string; moves: number; minutes: number | null } | null;
};
/** What to say about tasks at the top of home and the brief: what moved by itself, and the one that keeps moving. */
export async function taskNews(): Promise<TaskNews> {
  const db = sql();
  await rollOver().catch((e) => { console.error("roll over", (e as Error).message); return 0; });
  const today = todayYmd();
  const rows = await db<{ batch: string; id: string; title: string; to_day: string | null; from_day: string | null }[]>`
    with last as (select batch from task_moves where user_id = ${USER_ID} and why = 'leftover' and undone_at is null and seen_at is null and created_at > now() - interval '20 hours' order by created_at desc limit 1)
    select m.batch, t.id, t.title, to_char(m.to_day, 'YYYY-MM-DD') as to_day, m.before->>'from' as from_day from task_moves m join last using (batch)
    join tasks t on t.user_id = m.user_id and t.id = m.task_id where m.undone_at is null and m.why = 'leftover' and t.status = 'open' and t.day = m.to_day`.catch(() => []);
  let moved: TaskNews["moved"] = null;
  if (rows.length) {
    const byDay = new Map<string, number>();
    for (const r of rows) byDay.set(r.to_day!, (byDay.get(r.to_day!) ?? 0) + 1);
    const from = rows.every((r) => r.from_day === plusDays(today, -1)) ? "from yesterday" : "left over";
    const only = byDay.size === 1 ? [...byDay.keys()][0] : null;
    moved = {
      batch: rows[0].batch, tasks: rows.map((r) => ({ id: r.id, title: r.title })),
      line: only ? `${rows.length} ${from} moved to ${dayInLine(only)}.` : `${rows.length} ${from} moved: ${[...byDay].map(([d, n]) => `${n} to ${dayInLine(d)}`).join(", ").replace(/, ([^,]*)$/, " and $1")}.`,
      why: only ? "It's the first day with room." : "They went where there was room.",
    };
  }
  const [sp] = await db<{ batch: string; n: number }[]>`select batch, count(*)::int as n from task_moves where user_id = ${USER_ID} and why = 'spread' and undone_at is null and seen_at is null
    and created_at > now() - interval '24 hours' group by batch order by max(created_at) desc limit 1`.catch(() => []);
  const [s] = await db<{ id: string; title: string; moves: number; minutes: number | null }[]>`
    select id, title, moves, minutes from tasks where user_id = ${USER_ID} and status = 'open' and moves >= 3 and asked_at is null and day is not null and repeats is null
    order by moves desc, updated_at desc limit 1`.catch(() => []);
  return { spread: sp ? { batch: sp.batch, line: `${sp.n} ${sp.n === 1 ? "task" : "tasks"} spread out.` } : null, moved, stuck: s ?? null };
}
export async function newsSeen(batch: string) {
  await sql()`update task_moves set seen_at = now() where user_id = ${USER_ID} and batch = ${batch}`;
}
export async function stuckAsked(id: string) {
  await sql()`update tasks set asked_at = now(), moves = 0 where user_id = ${USER_ID} and id = ${id}`;
}

/** Tasks with no day, for when a gap opens up: due ones first, then the ones waiting longest. */
export async function noDay(maxMin: number | null, limit = 5): Promise<Task[]> {
  const rows = await sql()<Task[]>`select ${cols()} from tasks where user_id = ${USER_ID} and status = 'open' and day is null order by due nulls last, created_at limit 200`.catch(() => []);
  return rows.filter((t) => !maxMin || (t.minutes ?? 30) <= maxMin).slice(0, limit);
}

// ---- Looking things up -----------------------------------------------------------------------------------

/** Areas you use, most used first. */
export async function areas(): Promise<string[]> {
  const rows = await sql()<{ area: string; n: number }[]>`select area, count(*)::int as n from tasks where user_id = ${USER_ID} and area is not null group by 1 order by 2 desc limit 20`.catch(() => []);
  const seen = new Map(rows.map((r) => [r.area, r.n]));
  for (const t of await snapTasks()) if (t.project) seen.set(t.project, (seen.get(t.project) ?? 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1]).map(([a]) => a).slice(0, 14);
}

export type Found = { key: string; title: string; day: string | null; minutes: number | null };
/** Every open task, wherever it is, by words in its title. */
export async function searchTasks(q: string, limit = 5): Promise<Found[]> {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
  if (!words.length) return [];
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const mine = (await openTasks()).filter((t) => hit(t.title));
  const { todaysPlans } = await import("./firewall");
  const today = todayYmd();
  const out: Found[] = mine.map((t) => ({ key: `task:${t.id}`, title: t.title, day: t.day, minutes: t.minutes }));
  const have = new Set(out.map((o) => o.key));
  for (const p of await todaysPlans().catch(() => [])) for (const t of p.plan.tasks ?? []) {
    const key = `task:${t.id ?? t.title}`;
    if (!t.done && !have.has(key) && hit(t.title)) { have.add(key); out.push({ key, title: t.title, day: today, minutes: t.minutes_planned ?? null }); }
  }
  return out.slice(0, limit);
}
