import { createHash } from "node:crypto";
import { sql, USER_ID } from "./db";
import { calendarWhileAway } from "./calendar";
import type { HookEvent } from "./claudehook";
import { ownUrl } from "./claudereport";
import { ymd } from "./comesback";
import { isAutoRun } from "./where";
import { eventTag, failed, failing, failRow, failTitle, KEEP_RUNS, readTitle, sameAsBefore, showAt, type Run, type Show, type Task } from "./schedtask";

/**
 * Scheduled tasks, the reading and writing half (lib/schedtask.ts has the rules and words).
 * One row per task in integrations, provider 'sched:<key>', holding its setting and its last runs. Runs come from:
 *   - Claude Code on the Mac, through its hooks (lib/claudehook.ts). They never become items of their own.
 *   - cloud tasks in any of Kevin's projects, which end by calling the MCP tool report_task. A Claude in one project
 *     can't open another project's runs, so the task has to say how it went.
 *   - the check-in's list of cloud tasks (sync_tasks), which knows when one started, so one that never reported shows up.
 * At most two items per task: 'sched-fail:<key>' when it keeps stopping, 'sched-read:<key>' when there's something to read.
 */
const PRE = "sched:";
export const taskKey = (basis: string) => createHash("sha256").update(basis.toLowerCase()).digest("hex").slice(0, 20);
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : t; };

export async function getTask(key: string): Promise<Task | null> {
  const [r] = await sql()<{ data: Task }[]>`select data from integrations where user_id = ${USER_ID} and provider = ${PRE + key}`;
  return r?.data ?? null;
}
export async function allTasks(): Promise<Task[]> {
  const rows = await sql()<{ data: Task }[]>`select data from integrations where user_id = ${USER_ID} and provider like 'sched:%' order by updated_at desc limit 100`.catch(() => []);
  return rows.map((r) => r.data);
}

/** Change one task under a lock, so two runs reporting at once can't lose each other. */
async function change(key: string, fresh: (() => Promise<Task> | Task) | null, edit: (t: Task) => void): Promise<Task | null> {
  const db = sql();
  const start = fresh ? await getTask(key).then((t) => (t ? null : fresh())) : null;
  if (start) await db`insert into integrations (user_id, provider, data) values (${USER_ID}, ${PRE + key}, ${db.json(start as never)}) on conflict (user_id, provider) do nothing`;
  let out: Task | null = null;
  await db.begin(async (tx) => {
    const [r] = await tx<{ data: Task }[]>`select data from integrations where user_id = ${USER_ID} and provider = ${PRE + key} for update`;
    if (!r) return;
    const t = r.data;
    edit(t);
    t.runs = [...t.runs].sort((a, b) => b.at.localeCompare(a.at)).slice(0, KEEP_RUNS);
    await tx`update integrations set data = ${tx.json(t as never)}, updated_at = now() where user_id = ${USER_ID} and provider = ${PRE + key}`;
    out = t;
  });
  return out;
}

// ---------- what a run means for Kevin ----------

async function item(t: Task, kind: "fail" | "read", o: { title: string; summary: string; until?: string | null; tag?: string | null; url?: string | null; mins?: number | null }) {
  const db = sql();
  const ctx = { sched: { key: t.key, kind }, where: t.where, tag: o.tag ?? null, mins: o.mins ?? null, change: "", change_at: new Date().toISOString() };
  await db`
    insert into loops (user_id, dedupe_key, kind, title, summary, source, source_url, urgency, status, snooze_until, context)
    values (${USER_ID}, ${`sched-${kind}:${t.key}`}, 'you_owe', ${o.title}, ${o.summary}, 'claude_task', ${o.url ?? null}, 'today', ${o.until ? "snoozed" : "open"}, ${o.until ?? null}, ${db.json(ctx as never)})
    on conflict (user_id, dedupe_key) do update set title = excluded.title, summary = excluded.summary, source_url = excluded.source_url, urgency = 'today',
      status = excluded.status, snooze_until = excluded.snooze_until, closed_at = null, closed_reason = null, last_seen_at = now(),
      first_seen_at = case when loops.status in ('closed','dropped') then now() else loops.first_seen_at end,
      context = coalesce(loops.context, '{}'::jsonb) || excluded.context`;
}
async function clear(t: Task, kind: "fail" | "read", why: string) {
  await sql()`update loops set status = 'closed', closed_at = now(), closed_reason = ${why} where user_id = ${USER_ID} and dedupe_key = ${`sched-${kind}:${t.key}`} and status in ('open','snoozed','waiting')`;
}

/** Two failed runs in a row make one item. Later ones add to it, and it clears when a run finishes. */
async function settleFailures(t: Task, now = Date.now()) {
  const f = failing(t.runs, now);
  if (!f.length) {
    await clear(t, "fail", "It's working again");
    // Dismissing it was about that run of failures. If it breaks again later, that's news.
    await sql()`update loops set status = 'closed' where user_id = ${USER_ID} and dedupe_key = ${`sched-fail:${t.key}`} and status = 'dropped'`;
    return;
  }
  if (f.length < 2 || t.hush || t.paused) return;
  const db = sql();
  const [cur] = await db<{ status: string; closed_at: Date | null; snooze_until: Date | null; summary: string | null; tag: string | null }[]>`
    select status, closed_at, snooze_until, summary, context->>'tag' as tag from loops where user_id = ${USER_ID} and dedupe_key = ${`sched-fail:${t.key}`}`;
  // He closed it: only a run that failed after that brings it back. Later keeps its time.
  if (cur?.status === "dropped") return;
  if (cur?.status === "closed" && cur.closed_at && f[0].at <= new Date(cur.closed_at).toISOString()) return;
  if (cur?.status === "snoozed" && cur.snooze_until && new Date(cur.snooze_until).getTime() > now) return;
  const summary = failRow(t, f[0]), tag = String(f.length);
  if (cur?.status === "open" && cur.summary === summary && cur.tag === tag) return;
  await item(t, "fail", { title: failTitle(t), summary, tag });
}

/** A run finished with something to say. Where it shows depends on the task's setting. */
async function deliver(t: Task, r: Run, asks: string | null) {
  const db = sql();
  if (t.show === "out") return;
  const wants = t.show === "brief" || t.show === "event" || !!asks;
  if (wants && t.result) {
    // A new result replaces the last one, so an unread pile never builds up.
    const until = t.show === "event" && t.event && !asks ? showAt(t.event.start) : null;
    await item(t, "read", { title: asks ? `Answer Claude: ${clip(asks, 100)}` : readTitle(t), summary: t.result.line, until, tag: t.show === "event" && t.event ? t.event.start : null, url: t.result.url, mins: t.result.body ? Math.max(1, Math.round(t.result.body.split(/\s+/).length / 220)) : null });
    return;
  }
  if (!r.changed) return;
  // It changed something and needs nothing: that's Claude's finished work, said once with the rest of it.
  await db`
    insert into loops (user_id, dedupe_key, kind, title, summary, counterparty, source, source_url, urgency, status, closed_reason, closed_at, context)
    values (${USER_ID}, ${`sched-did:${t.key}:${r.at}`}, 'they_owe', ${t.name.replace(/^./, (c) => c.toUpperCase())}, ${r.line ?? null}, ${`Claude: ${t.name}`}, 'claude', ${t.url ?? null}, 'later', 'closed', 'finished', now(),
      ${db.json({ sched: { key: t.key, kind: "did" }, did: r.line ?? "", where: t.where } as never)})
    on conflict (user_id, dedupe_key) do nothing`;
}

/** The only alert a task can send: it failed, and what it's for is today. */
async function alertIfToday(t: Task, now = Date.now()) {
  const f = failing(t.runs, now)[0];
  if (!f || t.hush || t.show === "out" || !t.event || t.alerted === ymd(now)) return;
  const start = Date.parse(t.event.start);
  if (ymd(start) !== ymd(now) || start < now || ymd(f.at) !== ymd(now)) return;
  // In the daytime only: a run that fails overnight waits for morning, unless the event itself is close.
  const hour = Number(new Date(now).toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }));
  if ((hour < 8 || hour >= 20) && start - now > 90 * 60_000) return;
  let mine = false;
  await change(t.key, null, (x) => { mine = x.alerted !== ymd(now); x.alerted = ymd(now); });
  if (!mine) return;
  const db = sql();
  await item(t, "fail", { title: `${readTitle(t).replace(/^Read (your )?/, "Your ")} didn't finish`, summary: failRow(t, f), tag: "1" });
  const [l] = await db<{ id: string }[]>`select id from loops where user_id = ${USER_ID} and dedupe_key = ${`sched-fail:${t.key}`}`;
  const [p] = await db<{ shadow_mode: boolean }[]>`select shadow_mode from profiles where user_id = ${USER_ID}`;
  await db`insert into events (user_id, type, summary, reason, loop_id, source, model) values (${USER_ID}, ${p?.shadow_mode ? "would_interrupt" : "notified"},
    ${`${readTitle(t).replace(/^Read (your )?/, "Your ")} didn't finish`}, ${`It's for ${t.event.title}, ${eventTag(t.event.start, now)?.replace(/^At/, "at") ?? "today"}.`}, ${l?.id ?? null}, 'claude', 'task-rule')`;
  if (!p?.shadow_mode) await db`update profiles set last_notified_at = now() where user_id = ${USER_ID}`;
}

/** Every minute: runs left waiting count as stopped, and prep for something that has passed leaves the brief. */
export async function tickTasks(now = Date.now()): Promise<void> {
  for (const t of await allTasks()) {
    await alertIfToday(t, now);
    await settleFailures(t, now);
    if (t.show === "event" && t.event && t.result && t.result.at < t.event.start && Date.parse(t.event.start) + 3600_000 < now) await clear(t, "read", `${t.event.title} has passed`);
  }
}

// ---------- the Mac ----------

const TAG = /<scheduled-task[^>]*\bname="([^"]{1,80})"/i;
const toolOf = (s: string | null | undefined) => s?.match(/permission to use (?:the )?([\w.-]+)/i)?.[1] ?? null;

/** The first time a Mac task is seen here, its earlier runs come along from the items they used to make. */
async function macTask(key: string, name: string, cwd: string | null, agent: string): Promise<Task> {
  const old = cwd ? await sql()<{ at: Date; status: string; stuck: string | null; needs: string | null; did: string | null; closed_reason: string | null }[]>`
    select first_seen_at as at, status, context->>'stuck' as stuck, context->>'needs' as needs, context->>'did' as did, closed_reason from loops
    where user_id = ${USER_ID} and dedupe_key like ${`${agent}-local:%`} and context->>'auto' = '1' and context->>'cwd' = ${cwd} and first_seen_at > now() - interval '7 days'
    order by first_seen_at desc limit ${KEEP_RUNS}`.catch(() => []) : [];
  // Runs that each sat on the list are part of the task now, so they leave it.
  if (old.length) await sql()`update loops set status = 'closed', closed_at = now(), closed_reason = 'Now part of one item for the whole task'
    where user_id = ${USER_ID} and dedupe_key like ${`${agent}-local:%`} and context->>'auto' = '1' and context->>'cwd' = ${cwd} and status in ('open','waiting','snoozed') and last_seen_at < now() - interval '1 hour'`;
  const runs = old.map((o): Run => {
    const need = o.stuck || (o.status === "open" ? o.needs : null);
    return need ? { at: o.at.toISOString(), state: "failed", line: need, tool: toolOf(need) } : { at: o.at.toISOString(), state: "done", line: o.did, changed: !!o.did && !sameAsBefore(o.did) };
  });
  return { key, name, where: "mac", cwd, show: "changed", runs };
}

/** Is this Claude Code session a scheduled run we're following? */
export async function schedSession(sid: string): Promise<string | null> {
  const db = sql();
  const [r] = await db<{ key: string }[]>`select data->>'key' as key from integrations where user_id = ${USER_ID} and provider like 'sched:%' and data->'runs' @> ${db.json([{ sid }] as never)} limit 1`.catch(() => []);
  return r?.key ?? null;
}

/** A hook event from a scheduled run. Null when it isn't one, so the usual path takes it. */
export async function ingestTask(e: HookEvent, agent: string, name: string): Promise<{ ok: boolean; did: string } | null> {
  const sid = e.session_id!, ev = e.hook_event_name;
  let key = await schedSession(sid);
  if (!key) {
    const { readable } = await import("./readable");
    // The preamble can sit inside the task's own tag, so look at the words as well as the raw prompt.
    if (ev !== "UserPromptSubmit" || !(isAutoRun(e.prompt) || isAutoRun(readable(e.prompt ?? "").text))) return null;
    // Two tasks can share a folder, so the task's own name comes first when the prompt has it.
    const own = e.prompt?.match(TAG)?.[1]?.replace(/[-_]+/g, " ").trim() || null;
    key = taskKey(`mac|${agent}|${own ?? ""}|${own ? "" : e.cwd ?? ""}`);
    await change(key, () => macTask(key!, own ?? name, e.cwd ?? null, agent), (t) => {
      t.runs.unshift({ at: new Date().toISOString(), state: "running", sid });
    });
    return { ok: true, did: "scheduled run started" };
  }
  const set = (patch: Partial<Run>, also?: (t: Task) => void) => change(key!, null, (t) => {
    const r = t.runs.find((x) => x.sid === sid);
    if (r) Object.assign(r, patch);
    also?.(t);
  });
  const run = (t: Task | null) => t?.runs.find((x) => x.sid === sid) ?? null;

  if (ev === "PermissionRequest" || ev === "Notification") {
    if (ev === "Notification" && !/permission|elicitation|needs_input/.test(`${e.notification_type ?? ""} ${e.message ?? ""}`)) return { ok: true, did: "ignored" };
    const line = clip(e.message || `Claude needs your permission to use ${e.tool_name || "a tool"}`, 160);
    await set({ state: "stuck", line, tool: e.tool_name || toolOf(line) });
    return { ok: true, did: "scheduled run is waiting" };
  }
  if (ev === "Stop") {
    const msg = (e.last_assistant_message ?? "").trim();
    const { endingQuestion } = await import("./claudehook");
    const asks = msg ? endingQuestion(msg) : null;
    const line = msg ? clip(msg.replace(/[*#`]+/g, "").split(/(?<=[.!?])\s+/).slice(0, 2).join(" "), 280) : null;
    const t = await set({ state: "done", line, tool: null, changed: !!msg && !sameAsBefore(msg) }, (x) => {
      x.hush = false;
      if (msg) x.result = { at: new Date().toISOString(), line: line ?? "", body: msg.slice(0, 20_000), url: null, asks };
    });
    if (t) { await settleFailures(t); await deliver(t, run(t)!, asks); }
    return { ok: true, did: "scheduled run finished" };
  }
  if (ev === "SessionEnd") {
    let ended = false;
    const t = await set({}, (x) => { const r = x.runs.find((y) => y.sid === sid); if (r && (r.state === "stuck" || r.state === "running")) { r.state = "failed"; ended = true; } });
    if (t && ended) { await alertIfToday(t); await settleFailures(t); }
    return { ok: true, did: "scheduled run ended" };
  }
  // Work carried on after a prompt was answered.
  if (ev === "UserPromptSubmit") await set({ state: "running", tool: null });
  return { ok: true, did: "scheduled run" };
}

// ---------- cloud tasks ----------

export type TaskReport = {
  task_id?: string | null; name: string; status: "done" | "failed";
  did: string; changed?: boolean; needs?: string | null; body?: string | null; url?: string | null;
  thing?: string | null; kind?: "upkeep" | "prep" | "report" | null; for_event?: string | null;
};
const SHOW_FOR: Record<string, Show> = { upkeep: "changed", prep: "event", report: "brief" };
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The next event on his calendar with that name, in the coming week. */
async function nextEvent(name: string): Promise<{ title: string; start: string } | null> {
  const want = plain(name);
  if (want.length < 3) return null;
  const { events } = await calendarWhileAway(new Date(), new Date(Date.now() + 7 * 86400_000), { shown: true }).catch(() => ({ events: [] }));
  const e = events.find((x) => !x.allDay && x.start.getTime() > Date.now() && (plain(x.title) === want || plain(x.title).includes(want) || (plain(x.title).length > 5 && want.includes(plain(x.title)))));
  return e ? { title: e.title, start: e.start.toISOString() } : null;
}

const cloudKey = (r: { task_id?: string | null; name: string }) => taskKey(`cloud|${r.task_id?.trim() || plain(r.name)}`);
const cloudTask = (key: string, r: { task_id?: string | null; name: string }, show: Show): Task => ({ key, name: clip(r.name, 80), tid: r.task_id?.trim() || null, where: "cloud", show, runs: [] });

/** A scheduled task said how its run went. */
export async function reportTask(r: TaskReport) {
  const key = cloudKey(r), at = new Date().toISOString();
  const guess = SHOW_FOR[r.kind ?? ""] ?? "changed";
  const event = r.for_event ? await nextEvent(r.for_event) : null;
  const needs = r.needs?.trim() || null;
  const run: Run = { at, state: r.status === "failed" ? "failed" : "done", line: clip(r.did, 280), changed: r.status === "done" && r.changed !== false };
  const t = await change(key, () => cloudTask(key, r, guess), (x) => {
    x.name = clip(r.name, 80);
    if (r.thing) x.thing = clip(r.thing, 60);
    x.url = ownUrl(r.url) ?? x.url ?? null;
    if (event) x.event = event;
    if (!x.picked) x.show = guess === "event" && !x.event ? "brief" : guess;
    // A run that started and hadn't reported yet is this one.
    x.runs = x.runs.filter((y) => !(y.state === "failed" && y.line === SILENT && Date.now() - Date.parse(y.at) < 6 * 3600_000));
    x.runs.unshift(run);
    if (r.status === "done") { x.hush = false; x.result = { at, line: run.line ?? "", body: r.body?.trim().slice(0, 20_000) || null, url: ownUrl(r.url), asks: needs }; }
  });
  if (!t) return { ok: false, error: "Couldn't save it" };
  await alertIfToday(t);
  await settleFailures(t);
  if (r.status === "done") await deliver(t, run, needs);
  return { ok: true, shows: t.show === "out" ? "kept out of the brief" : t.show === "changed" && !run.changed && !needs ? "nothing changed, so it stays quiet" : t.show === "event" ? "before the event" : "in the next brief" };
}

const SILENT = "It started, but it never said how it went.";
/** Once a day the check-in lists the cloud tasks: their schedule, and whether one started and never reported. */
export async function syncTasks(list: { id: string; name: string; cron?: string | null; enabled?: boolean; last_fired_at?: string | null }[]) {
  const db = sql();
  let known = 0, silent = 0;
  for (const x of list) {
    const key = cloudKey({ task_id: x.id, name: x.name });
    // Only tasks that report here: for any other, silence means nothing.
    if (!(await getTask(key))) continue;
    known++;
    const fired = x.last_fired_at ? Date.parse(x.last_fired_at) : NaN;
    const t = await change(key, null, (y) => {
      y.cron = x.cron ?? y.cron ?? null; y.paused = x.enabled === false;
      const last = y.runs[0] ? Date.parse(y.runs[0].at) : 0;
      if (fired && fired > last + 60_000 && Date.now() - fired > 2 * 3600_000) { y.runs.unshift({ at: new Date(fired).toISOString(), state: "failed", line: SILENT }); silent++; }
    });
    if (t) await settleFailures(t);
  }
  await db`insert into integrations (user_id, provider, data) values (${USER_ID}, 'sched_sync', ${db.json({ at: new Date().toISOString() })}) on conflict (user_id, provider) do update set data = excluded.data, updated_at = now()`;
  return { ok: true, known, silent };
}

// ---------- the app ----------

export async function setShow(key: string, show: Show): Promise<Task | null> {
  const t = await change(key, null, (x) => { if (show === "event" && !x.event) return; x.show = show; x.picked = true; });
  if (!t) return null;
  const db = sql();
  // What's already here follows the new setting.
  if (show === "event" && t.event) {
    const until = showAt(t.event.start);
    if (until) await db`update loops set status = 'snoozed', snooze_until = ${until} where user_id = ${USER_ID} and dedupe_key = ${`sched-read:${key}`} and status = 'open'`;
  } else if (show === "brief") await db`update loops set status = 'open', snooze_until = null where user_id = ${USER_ID} and dedupe_key = ${`sched-read:${key}`} and status = 'snoozed'`;
  return t;
}

/** "Stop telling me": quiet about it failing until a run finishes. */
export async function hushTask(key: string): Promise<boolean> {
  const t = await change(key, null, (x) => { x.hush = true; });
  if (!t) return false;
  await sql()`update loops set status = 'closed', closed_at = now(), closed_reason = 'Done (you said to stop telling you)' where user_id = ${USER_ID} and dedupe_key = ${`sched-fail:${key}`} and status in ('open','snoozed')`;
  return true;
}

export type QuietTask = { key: string; name: string; at: string; changed: boolean; show: Show; run: Run; n: number };
/** Tasks that ran since the brief and had nothing that needed saying. */
export async function quietTasks(since: Date): Promise<QuietTask[]> {
  const from = since.toISOString();
  const out: QuietTask[] = [];
  for (const t of await allTasks()) {
    const runs = t.runs.filter((r) => r.at > from && r.state === "done");
    if (!runs.length || t.runs.some((r) => r.at > from && failed(r))) continue;
    const told = t.show === "brief" || t.show === "event" || (t.show === "changed" && runs.some((r) => r.changed));
    if (told) continue;
    out.push({ key: t.key, name: t.name, at: runs[0].at, changed: runs.some((r) => r.changed), show: t.show, run: runs[0], n: runs.length });
  }
  return out;
}
