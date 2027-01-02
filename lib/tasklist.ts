import { after } from "next/server";
import { sql, USER_ID } from "./db";
import { notion, notionReady } from "./notion";
import { getIntegration, saveIntegration } from "./realtime";
import { completeTask, getTask, type Patch, type Step, type Task } from "./tasks";
import * as gm from "./goalmatch";

/**
 * Your task list, kept in a tool you can open yourself (integrations provider 'task_list'). Brief Me works from its
 * own copy (lib/tasks.ts) and keeps the two in step. With a Notion token that can see the list, changes go over
 * right away and edits you make there come back within a few minutes. Otherwise the check-in does both through your
 * own connector (get_state.task_list and the task_list tool). A change made here wins over an older one there.
 */
export type TaskList = {
  tool: string; name: string; url: string; data_source?: string; database_id?: string;
  /** When the token couldn't open the list; tried again after RETRY. Null once it works. */
  closed_at?: string | null;
  pulled_to?: string | null; pulled_at?: string | null;
};
const RETRY = 30 * 60_000;
export const taskList = () => getIntegration<TaskList>("task_list").catch(() => null);

/** Can changes go straight over, without the check-in? */
export const direct = (l: TaskList | null) => !!l?.database_id && l.tool === "notion" && notionReady() && !l.closed_at;
const worthTrying = (l: TaskList | null): l is TaskList => !!l?.database_id && l.tool === "notion" && notionReady() && (!l.closed_at || Date.now() - Date.parse(l.closed_at) > RETRY);

const STATUS = { open: "Open", done: "Done", gone: "Let go" } as const;
const fromStatus = (s: string | null | undefined): Task["status"] => (/^(done|complete)/i.test(s ?? "") ? "done" : /let go|cancel|archiv/i.test(s ?? "") ? "gone" : "open");
export const stepsText = (steps: Step[]) => steps.map((s) => `${s.done ? "[x]" : "[ ]"} ${s.title}${s.minutes ? ` (${s.minutes}m)` : ""}`).join("\n");
export const stepsFrom = (text: string | null | undefined): Step[] => (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 30).map((l) => {
  const min = l.match(/\((\d{1,3})m\)$/);
  return { title: l.replace(/^(?:[-*]\s*)?(?:\[[ xX]?\]\s*)?/, "").replace(/\s*\(\d{1,3}m\)$/, ""), done: /^(?:[-*]\s*)?\[[xX]\]/.test(l), ...(min ? { minutes: Number(min[1]) } : {}) };
}).filter((s) => s.title);

const text = (s: string | null) => ({ rich_text: s ? (s.match(/[\s\S]{1,1900}/g) ?? []).slice(0, 20).map((c) => ({ type: "text", text: { content: c } })) : [] });
const date = (d: string | null) => ({ date: d ? { start: d } : null });
const link = (u: string | null) => ({ url: u && /^https?:\/\//.test(u) ? u : null });

function props(t: Task) {
  return {
    Task: { title: [{ type: "text", text: { content: t.title.slice(0, 1900) } }] },
    Status: { status: { name: STATUS[t.status] } },
    Day: date(t.day), Due: date(t.due), "First planned": date(t.first_day),
    Minutes: { number: t.minutes }, "Minutes spent": { number: t.spent || null },
    Repeats: text(t.repeats), Goal: text(t.goal), With: text(t.people), Notes: text(t.notes), Steps: text(stepsText(t.steps ?? [])),
    // Notion doesn't take commas in an option's name.
    Area: { select: t.area ? { name: t.area.replace(/,/g, " ").slice(0, 100) } : null },
    Link: link(t.url), "Brief Me ID": text(t.id), "Sunsama ID": text(t.origin === "sunsama" ? t.id : null),
  };
}

type Page = { id: string; url: string; last_edited_time: string; in_trash?: boolean; archived?: boolean; properties: Record<string, { type: string; title?: { plain_text: string }[]; rich_text?: { plain_text: string }[]; number?: number | null; select?: { name: string } | null; status?: { name: string } | null; date?: { start: string } | null; url?: string | null }> };
const plain = (p: Page["properties"][string] | undefined) => (p?.title ?? p?.rich_text ?? []).map((x) => x.plain_text).join("").trim() || null;

/** A row as either side describes it: what the check-in sends in, and what a Notion page reads as. */
export type ListRow = {
  id?: string | null; page_id: string; page_url?: string | null; title: string; status?: string | null; day?: string | null; due?: string | null;
  minutes?: number | null; repeats?: string | null; area?: string | null; goal?: string | null; notes?: string | null; steps?: string | null; people?: string | null; url?: string | null;
};
const rowOf = (p: Page): ListRow => {
  const f = p.properties;
  return {
    id: plain(f["Brief Me ID"]), page_id: p.id, page_url: p.url, title: plain(f.Task) ?? "", status: f.Status?.status?.name ?? f.Status?.select?.name ?? null,
    day: f.Day?.date?.start?.slice(0, 10) ?? null, due: f.Due?.date?.start?.slice(0, 10) ?? null, minutes: f.Minutes?.number ?? null, repeats: plain(f.Repeats),
    area: f.Area?.select?.name ?? null, goal: plain(f.Goal), notes: plain(f.Notes), steps: plain(f.Steps), people: plain(f.With), url: f.Link?.url ?? null,
  };
};
const bare = (id: string) => id.replace(/-/g, "").toLowerCase();

/** Bring rows edited in the list into Brief Me. Something changed here and not sent yet wins. */
export async function takeRows(rows: ListRow[]): Promise<{ added: number; changed: number }> {
  const db = sql();
  let added = 0, changed = 0;
  for (const r of rows) {
    if (!r.title.trim() || !r.page_id) continue;
    const page = bare(r.page_id);
    const [hit] = await db<{ id: string }[]>`select id from tasks where user_id = ${USER_ID} and (page_id = ${page} or id = ${r.id ?? ""}) order by (page_id = ${page}) desc nulls last limit 1`;
    const status = fromStatus(r.status);
    const ymd = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);
    const f = {
      title: r.title.trim().slice(0, 300), day: ymd(r.day), due: ymd(r.due), minutes: r.minutes ? Math.round(r.minutes) : null, repeats: r.repeats ?? null, area: r.area ?? null,
      goal: r.goal ?? null, notes: r.notes ?? null, people: r.people ?? null, url: r.url ?? null,
    };
    const steps = stepsFrom(r.steps);
    if (!hit) {
      if (status !== "open") continue;
      await db`insert into tasks ${db({ user_id: USER_ID, id: `n${page}`, ...f, first_day: f.day, page_id: page, page_url: r.page_url ?? null, dirty: false, written_at: new Date(), steps: db.json(steps as never) } as never)} on conflict do nothing`;
      added++;
      continue;
    }
    const t = (await getTask(hit.id))!;
    if (t.dirty) { if (!t.page_id) await db`update tasks set page_id = ${page}, page_url = ${r.page_url ?? null} where user_id = ${USER_ID} and id = ${t.id}`; continue; }
    const same = (Object.keys(f) as (keyof typeof f)[]).every((k) => (f[k] ?? null) === (t[k] ?? null)) && stepsText(steps) === stepsText(t.steps ?? []) && status === t.status;
    if (same) continue;
    changed++;
    // A goal written in the list is his answer. Cleared there, it's his answer too.
    if ((f.goal ?? null) !== (t.goal ?? null)) await db`update tasks set goal_by = 'you', goal_guess = null, goal_why = null where user_id = ${USER_ID} and id = ${t.id}`.catch(() => null);
    await db`update tasks set ${db({ ...f, page_id: page, page_url: r.page_url ?? t.page_url, steps: db.json(steps as never), ...(t.first_day || !f.day ? {} : { first_day: f.day }) } as never)}, updated_at = now() where user_id = ${USER_ID} and id = ${t.id}`;
    if (status === "done" && t.status === "open") { await completeTask({ ...t, ...f, steps } as Task); await db`update tasks set dirty = false where user_id = ${USER_ID} and id = ${t.id}`; }
    else if (status !== t.status) await db`update tasks set status = ${status}, done_at = ${status === "done" ? new Date() : null} where user_id = ${USER_ID} and id = ${t.id}`;
  }
  if (added) gm.matchSoon();
  return { added, changed };
}

const dirtyRows = (limit: number) => sql()<{ id: string }[]>`select id from tasks where user_id = ${USER_ID} and dirty order by updated_at limit ${limit}`.catch(() => []);

/** Mark a change as written, unless it changed again in the meantime. */
export async function written(id: string, r: { ok: boolean; page_id?: string | null; page_url?: string | null; error?: string | null; updated_at?: string | null }) {
  const db = sql();
  if (!r.ok) { await db`update tasks set write_error = ${(r.error ?? "failed").slice(0, 200)} where user_id = ${USER_ID} and id = ${id}`; return; }
  await db`update tasks set page_id = coalesce(${r.page_id ? bare(r.page_id) : null}, page_id), page_url = coalesce(${r.page_url ?? null}, page_url), write_error = null, written_at = now(),
    dirty = ${r.updated_at ?? null}::timestamptz is not null and date_trunc('milliseconds', updated_at) > ${r.updated_at ?? null}::timestamptz where user_id = ${USER_ID} and id = ${id}`;
}

const shut = (e: unknown) => /^notion (401|403|404)/.test((e as Error).message);

async function push(l: TaskList, limit = 60) {
  for (const { id } of await dirtyRows(limit)) {
    const t = await getTask(id);
    if (!t?.dirty) continue;
    // Claim it, so two requests at once don't make two pages.
    const [mine] = await sql()`update tasks set written_at = now() where user_id = ${USER_ID} and id = ${id} and (written_at is null or written_at < now() - interval '20 seconds' or page_id is not null) returning id`;
    if (!mine) continue;
    try {
      const body = (extra: object) => JSON.stringify({ ...extra, properties: props(t) });
      const p = t.page_id ? await notion<Page>(`pages/${t.page_id}`, { method: "PATCH", body: body({}) }) : await notion<Page>("pages", { method: "POST", body: body({ parent: { database_id: l.database_id } }) });
      await written(id, { ok: true, page_id: p.id, page_url: p.url, updated_at: t.updated_at });
    } catch (e) {
      // The page was deleted over there: let it be.
      if (t.page_id && /^notion (400|404)/.test((e as Error).message) && !(await open(l))) throw e;
      if (shut(e) && !t.page_id) throw e;
      await written(id, { ok: false, error: (e as Error).message });
      if (t.page_id && /^notion 404|archived/.test((e as Error).message)) await sql()`update tasks set dirty = false, status = case when status = 'open' then 'gone' else status end where user_id = ${USER_ID} and id = ${id}`;
    }
  }
}
const open = (l: TaskList) => notion(`databases/${l.database_id}`).then(() => true).catch(() => false);

async function pull(l: TaskList) {
  const since = l.pulled_to ?? null;
  let cursor: string | undefined, last = since;
  for (let i = 0; i < 10; i++) {
    const r = await notion<{ results: Page[]; has_more: boolean; next_cursor: string | null }>(`databases/${l.database_id}/query`, {
      method: "POST", body: JSON.stringify({ page_size: 100, start_cursor: cursor, sorts: [{ timestamp: "last_edited_time", direction: "ascending" }], ...(since ? { filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: since } } } : {}) }),
    });
    await takeRows(r.results.filter((p) => !p.in_trash && !p.archived).map(rowOf));
    last = r.results.at(-1)?.last_edited_time ?? last;
    if (!r.has_more || !r.next_cursor) break;
    cursor = r.next_cursor;
  }
  await saveIntegration("task_list", { pulled_to: last, pulled_at: new Date().toISOString() });
}

/** Send what changed here. Tries the token again every half hour when the list wasn't shared with it. */
export async function pushNow(): Promise<boolean> {
  const l = await taskList();
  if (!worthTrying(l)) return false;
  try {
    await push(l);
    if (l.closed_at) await saveIntegration("task_list", { closed_at: null });
    return true;
  } catch (e) {
    console.error("task list", (e as Error).message);
    if (shut(e)) await saveIntegration("task_list", { closed_at: new Date().toISOString() });
    return false;
  }
}
/** The same, once the response has gone out. */
export function pushSoon() {
  try { after(() => pushNow().then(() => undefined).catch(() => undefined)); } catch { void pushNow().catch(() => false); }
}

/** From the minute-by-minute poll: what changed in the list, every 3 minutes, and anything still to send. */
export async function tickTaskList() {
  const l = await taskList();
  if (!worthTrying(l) || (l.pulled_at && Date.now() - Date.parse(l.pulled_at) < 3 * 60_000)) return;
  if (l.closed_at || !l.pulled_at) {
    const ok = await open(l);
    await saveIntegration("task_list", ok ? { closed_at: null } : { closed_at: new Date().toISOString() });
    if (!ok) return;
  }
  await push(l);
  await pull({ ...l, closed_at: null });
}

/** For the check-in: the list, and the changes it has to make when Brief Me can't make them itself. */
export async function listForCheckin() {
  const l = await taskList();
  if (!l) return null;
  const base = { tool: l.tool, name: l.name, url: l.url, data_source: l.data_source ?? null };
  if (direct(l)) return { ...base, in_step: true, note: "Brief Me keeps this list in step itself. Don't read or write it. To add a task for the user, call task_list with add." };
  const rows = (await Promise.all((await dirtyRows(80)).map((r) => getTask(r.id)))).filter((t): t is Task => !!t);
  return {
    ...base, in_step: false, read_since: l.pulled_to ?? null,
    writes: rows.map((t) => ({
      id: t.id, page_id: t.page_id, updated_at: t.updated_at,
      properties: {
        Task: t.title, Status: STATUS[t.status], "date:Day:start": t.day, "date:Due:start": t.due, "date:First planned:start": t.first_day, Minutes: t.minutes, "Minutes spent": t.spent || null, Repeats: t.repeats, Area: t.area?.replace(/,/g, " ") ?? null,
        Goal: t.goal, With: t.people, Notes: t.notes, Steps: stepsText(t.steps ?? []) || null, Link: link(t.url).url, "Brief Me ID": t.id, "Sunsama ID": t.origin === "sunsama" ? t.id : null,
      },
    })),
  };
}
export async function pulledTo(iso: string) { await saveIntegration("task_list", { pulled_to: iso, pulled_at: new Date().toISOString() }); }
export type { Patch };
