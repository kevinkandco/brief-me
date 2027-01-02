import { sql, USER_ID, getProfile, activeMode } from "./db";
import { accessToken } from "./gmail";
import { forgetCalendar, type EvDetail } from "./calendar";
import { dayShape, hm, hmFull, type DayShape } from "./day";
import { focusPicks, type Pick } from "./modes";
import { allReading } from "./readkey";

/**
 * Blocked time (Paper "Simpler home + left nav", Dec 10). Kevin picks "Block it" on a free stretch and
 * Brief Me puts a busy event on his Google Calendar (like a Sunsama timebox), so nobody books over it.
 * When the block starts, Focus or Away turns on by itself. Deleting the event cancels it.
 *
 * Every block is also kept in the blocks table, so starting it never needs a calendar read on every
 * page load. Without calendar write access the block still holds here and the mode still starts.
 */

const TZ = "America/Los_Angeles";
export const CAL_WRITE = "https://www.googleapis.com/auth/calendar.events";
export type BlockMode = "focus" | "away";
/** A task in a block. Several tasks in one block are stored as JSON in task_key (like event_id holds several events). */
export type BlockTask = { key: string; title: string; url: string | null; minutes: number | null; source: string | null };
export type Held = { id: string; mode: BlockMode; start: string; end: string; title: string | null; task_key: string | null; task_url: string | null; event_id: string | null; acct: string | null; tasks: BlockTask[]; created: string | null; started: string | null };

/** The tasks in a block: a JSON list for several, else the one task from title + task_key. */
function tasksOf(r: { title: string | null; task_key: string | null; task_url: string | null }): BlockTask[] {
  if (r.task_key?.startsWith("[")) { try { return (JSON.parse(r.task_key) as BlockTask[]).filter((t) => t && t.title); } catch { return []; } }
  return r.task_key && r.title ? [{ key: r.task_key, title: r.title, url: r.task_url, minutes: null, source: null }] : [];
}

/** The first Google account that lets Brief Me write calendar events, if any. */
export async function calendarWriter(): Promise<string | null> {
  const rows = await sql()<{ provider: string; scope: string | null }[]>`
    select provider, data->>'scope' as scope from integrations where user_id = ${USER_ID} and (provider = 'google' or provider like 'google:%')
    order by (provider <> 'google'), provider`.catch(() => []);
  const hit = rows.find((r) => (r.scope ?? "").split(" ").includes(CAL_WRITE));
  return hit?.provider ?? null;
}

/**
 * Where a block goes: the calendars picked under Settings › Calendars › Block it puts busy time on. Until
 * something is picked, every account's main calendar Brief Me can write to (as before Dec 11).
 */
export async function calendarWriters(): Promise<{ acct: string; cal: string }[]> {
  const { blockTargets } = await import("./calprefs");
  const picked = await blockTargets().catch(() => null);
  if (picked) return picked;
  const rows = await sql()<{ provider: string; scope: string | null }[]>`
    select provider, data->>'scope' as scope from integrations where user_id = ${USER_ID} and (provider = 'google' or provider like 'google:%')
    order by (provider <> 'google'), provider`.catch(() => []);
  return rows.filter((r) => (r.scope ?? "").split(" ").includes(CAL_WRITE)).map((r) => ({ acct: r.provider, cal: "primary" }));
}

/** The calendar events behind a block. One event on a main calendar is a plain id; otherwise JSON [{acct,id,cal}]. */
type CalEvent = { acct: string; id: string; cal?: string };
function eventsOf(h: { event_id: string | null; acct: string | null }): CalEvent[] {
  if (!h.event_id) return [];
  if (h.event_id.startsWith("[")) { try { return JSON.parse(h.event_id) as CalEvent[]; } catch { return []; } }
  return h.acct ? [{ acct: h.acct, id: h.event_id }] : [];
}
const eventUrl = (id: string, cal = "primary") => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(id)}`;

const label = (mode: BlockMode, title: string | null, tasks: { key: string }[] = []) => (mode === "focus" && allReading(tasks) ? "Reading" : mode === "focus" ? `Focus${title ? `: ${title}` : ""}` : title ? `Away: ${title}` : "Away, off your phone");

/** What a block is called: its first task and how many more, or how many newsletters. */
const titleFor = (tasks: BlockTask[]) => (tasks.length > 1 ? (allReading(tasks) ? `Read ${tasks.length} newsletters` : `${tasks[0].title.slice(0, 120)} +${tasks.length - 1}`) : tasks[0]?.title ?? null);

/** Put a block on the calendar (when allowed) and remember it, so the mode starts on time. */
export async function holdBlock(b: { mode: BlockMode; start: Date; end: Date; title?: string | null; task_key?: string | null; task_url?: string | null; tasks?: BlockTask[] | null }) {
  if (!(b.end.getTime() > b.start.getTime())) return { ok: false as const, error: "That time has no length" };
  if (b.end.getTime() < Date.now()) return { ok: false as const, error: "That time has passed" };
  // Several tasks: one block, one calendar event titled after the first ("Focus: bold-vision notes +2").
  const tasks = (b.tasks ?? []).filter((t) => t?.title).slice(0, 12).map((t) => ({ key: String(t.key).slice(0, 200), title: String(t.title).slice(0, 200), url: t.url ?? null, minutes: t.minutes ?? null, source: t.source ?? null }));
  if (tasks.length > 1) { b = { ...b, title: titleFor(tasks), task_key: JSON.stringify(tasks), task_url: tasks[0].url }; }
  else if (tasks.length === 1) { b = { ...b, title: tasks[0].title, task_key: tasks[0].key, task_url: tasks[0].url }; }
  const title = b.title?.trim().slice(0, 140) || null;
  const accts = await calendarWriters();
  const made: CalEvent[] = [];
  let calendarError: string | null = null;
  await Promise.all(accts.map(async ({ acct, cal }) => {
    try {
      const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken(acct)}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: label(b.mode, title, tasks),
          description: `Held by Brief Me. ${b.mode === "focus" ? "Focus" : "Away"} turns on at the start and holds pings that can wait. Delete this event to cancel.`,
          start: { dateTime: b.start.toISOString(), timeZone: TZ }, end: { dateTime: b.end.toISOString(), timeZone: TZ },
          transparency: "opaque", reminders: { useDefault: false },
          extendedProperties: { private: { briefme: "block", briefme_mode: b.mode } },
        }),
      });
      const id = res.ok ? ((await res.json()) as { id?: string }).id : null;
      if (id) made.push(cal === "primary" ? { acct, id } : { acct, id, cal }); else calendarError = `calendar ${res.status}`;
    } catch (e) { calendarError = (e as Error).message.slice(0, 120); }
  }));
  forgetCalendar();
  const event_id = made.length > 1 || made[0]?.cal ? JSON.stringify(made) : made[0]?.id ?? null;
  const acct = made[0]?.acct ?? null;
  const [row] = await sql()<{ id: string }[]>`
    insert into blocks (user_id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct)
    values (${USER_ID}, ${b.mode}, ${b.start}, ${b.end}, ${title}, ${b.task_key ?? null}, ${b.task_url ?? null}, ${event_id}, ${acct})
    returning id`;
  return { ok: true as const, id: row.id, onCalendar: made.length > 0, calendars: made.length, calendarError, needsAccess: accts.length === 0 };
}

type BlockRow = { id: string; mode: BlockMode; starts_at: Date; ends_at: Date; title: string | null; task_key: string | null; task_url: string | null; event_id: string | null; acct: string | null; created_at?: Date | null; started_at?: Date | null };
const toHeld = (r: BlockRow): Held => ({ id: r.id, mode: r.mode, start: new Date(r.starts_at).toISOString(), end: new Date(r.ends_at).toISOString(), title: r.title, task_key: r.task_key, task_url: r.task_url, event_id: r.event_id, acct: r.acct, tasks: tasksOf(r), created: r.created_at ? new Date(r.created_at).toISOString() : null, started: r.started_at ? new Date(r.started_at).toISOString() : null });

/** Blocks held for today that haven't ended. */
export async function heldToday(now = new Date()): Promise<Held[]> {
  const rows = await sql()<BlockRow[]>`
    select id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct, created_at, started_at from blocks
    where user_id = ${USER_ID} and cancelled_at is null and ends_at > ${now} and starts_at < ${new Date(now.getTime() + 24 * 3600_000)}
    order by starts_at limit 20`.catch(() => []);
  const today = now.toLocaleDateString("en-CA", { timeZone: TZ });
  return rows.map(toHeld).filter((h) => new Date(h.start).toLocaleDateString("en-CA", { timeZone: TZ }) === today || new Date(h.start).getTime() <= now.getTime());
}

async function oneStillThere(e: CalEvent): Promise<boolean> {
  try {
    const res = await fetch(eventUrl(e.id, e.cal), { headers: { Authorization: `Bearer ${await accessToken(e.acct)}` }, signal: AbortSignal.timeout(3000) });
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) return true;
    return ((await res.json()) as { status?: string }).status !== "cancelled";
  } catch { return true; }
}

/** False when Kevin deleted the block's event from any of his calendars: that cancels it everywhere. */
async function eventStillThere(h: Held): Promise<boolean> {
  const evs = eventsOf(h);
  if (!evs.length) return true;
  return (await Promise.all(evs.map(oneStillThere))).every(Boolean);
}

async function deleteEvents(h: { event_id: string | null; acct: string | null }) {
  await Promise.all(eventsOf(h).map(async (e) => fetch(eventUrl(e.id, e.cal), { method: "DELETE", headers: { Authorization: `Bearer ${await accessToken(e.acct)}` } }).catch(() => null)));
  forgetCalendar();
}

/**
 * Turn on the mode for a block that has started, once. Called from home, the brief and /api/pulse (the
 * Mac app and phone widget poll it), so a block starts within about a minute of its time without a cron.
 */
export async function startDueBlock(now = new Date(), only?: string): Promise<Held | null> {
  const held = await heldToday(now);
  // A block that already started (and maybe was ended early) is skipped, so a later one can still start.
  // "Start now" names its block and starts it even if it started before.
  const due = held.find((h) => (only ? h.id === only : !h.started) && new Date(h.start).getTime() <= now.getTime() + 30_000 && new Date(h.end).getTime() > now.getTime());
  if (!due) return null;
  const db = sql();
  // Claim it: only one caller starts a block.
  const [claimed] = await db<{ id: string }[]>`
    update blocks set started_at = now() where id = ${due.id} and user_id = ${USER_ID} and (started_at is null or ${!!only}) and cancelled_at is null
    returning id`.catch(() => []);
  if (!claimed) return null;
  if (!(await eventStillThere(due))) {
    await deleteEvents(due);
    await db`update blocks set cancelled_at = now() where id = ${due.id}`.catch(() => null);
    return null;
  }
  const profile = await getProfile();
  if (activeMode(profile) && !only) return null; // already in a mode: don't stack one on top (Start now replaces it)
  if (only) await endRunningBlocks(now, due.id);
  const until = new Date(due.end);
  await db`update profiles set mode = ${due.mode}, mode_until = ${until} where user_id = ${USER_ID}`;
  const { startAway } = await import("./away");
  await startAway(due.mode, until, allReading(due.tasks));
  // Marked in triage for this focus (Paper Pb1U): it opens on the first of those, unless Settings › Focus puts them after the picks.
  // A reading block opens its first newsletter; what you marked waits for the next focus.
  const reading = allReading(due.tasks);
  const nf = due.mode === "focus" && !reading ? await import("./nextfocus").then(async (n) => {
    const prefs = await n.loadFocusPrefs();
    return prefs.order === "first" ? n.marksFor(await n.marked(), due.start)[0] ?? null : null;
  }).catch(() => null) : null;
  if (nf) {
    const { setWorking } = await import("./modes");
    await setWorking({ title: nf.title.slice(0, 200), key: `loop:${nf.id}`, source: nf.source, url: nf.url }).catch(() => null);
  } else if (due.mode === "focus" && due.title) {
    // Several tasks: Focus opens on the first, and the arrows step through the rest (they lead its list).
    const first = due.tasks[0];
    const { setWorking } = await import("./modes");
    await setWorking(first ? { title: first.title, key: first.key, source: first.source, url: first.url } : { title: due.title, key: due.task_key, source: null, url: due.task_url }).catch(() => null);
  }
  await import("./slackstatus").then((m) => m.slackGoQuiet(due.mode, until)).catch(() => null);
  return due;
}

/** "Start now" on a held block: move its start (and its calendar events) to now, then turn the mode on. */
export async function startBlockNow(id: string) {
  const [r] = await sql()<BlockRow[]>`select id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct from blocks where id = ${id} and user_id = ${USER_ID} and cancelled_at is null`;
  if (!r) return { ok: false as const, error: "That block is gone" };
  const now = new Date();
  if (new Date(r.ends_at).getTime() <= now.getTime()) return { ok: false as const, error: "That block has ended" };
  if (new Date(r.starts_at).getTime() > now.getTime()) {
    await sql()`update blocks set starts_at = ${now} where id = ${id}`;
    await Promise.all(eventsOf(r).map(async (e) => fetch(eventUrl(e.id, e.cal), {
      method: "PATCH", headers: { Authorization: `Bearer ${await accessToken(e.acct)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ start: { dateTime: now.toISOString(), timeZone: TZ } }),
    }).catch(() => null)));
    forgetCalendar();
  }
  const started = await startDueBlock(now, id);
  if (!started) return { ok: false as const, error: "Couldn't start it. Try again in a minute." };
  return { ok: true as const, started: true };
}

/** Cancel a held block (and its calendar event). */
export async function cancelBlock(id: string) {
  const [r] = await sql()<BlockRow[]>`select id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct from blocks where id = ${id} and user_id = ${USER_ID}`;
  if (!r) return { ok: false };
  await deleteEvents(r);
  await sql()`update blocks set cancelled_at = now() where id = ${id}`;
  return { ok: true };
}

// ---- Suggestions ------------------------------------------------------------------------------------

export type Option = { key: string; title: string; sub: string | null; minutes: number | null; url: string | null };
export type Suggestion = {
  start: number; end: number; mode: BlockMode;
  /** "Free hour", "Lunch, off your phone" */
  title: string;
  /** "good for the capital plan", "nothing is due until 1:00" */
  detail: string;
  /** Things that fit, best first (focus only). */
  options: Option[];
};

const mins = (a: number, b: number) => Math.round((b - a) / 60_000);
const pt = (ms: number) => Number(new Date(ms).toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));

/**
 * What to do with today's free stretches: a lunch stretch becomes Away, the rest Focus with the things
 * that fit (the brief's picks first, then the task tool's plan). Ten minutes before a call stays free.
 */
export async function suggestBlocks(shape: DayShape | null, held: Held[] = [], withPicks = true): Promise<Suggestion[]> {
  if (!shape) return [];
  const taken = (s: number, e: number) => held.some((h) => new Date(h.start).getTime() < e && new Date(h.end).getTime() > s);
  const out: Suggestion[] = [];
  let picks: Pick[] | null = null;
  // A block you made inside a stretch only takes its own time: what's left before and after it stays
  // open, so a stretch can be one task, then a group, then another (Kevin, Dec 15).
  const pieces: { start: number; end: number; byBlock: boolean }[] = [];
  for (const w of shape.windows) {
    const inside = held.map((h) => ({ s: new Date(h.start).getTime(), e: new Date(h.end).getTime() }))
      .filter((h) => h.s < w.end && h.e > w.start).sort((a, b) => a.s - b.s);
    let at = w.start;
    for (const h of inside) {
      if (h.s > at) pieces.push({ start: at, end: h.s, byBlock: true });
      at = Math.max(at, h.e);
    }
    if (at < w.end) pieces.push({ start: at, end: w.end, byBlock: inside.length > 0 });
  }
  for (const w of pieces) {
    const start = Math.max(w.start, shape.now);
    // Round the start up to the next 5 minutes, and stop 10 minutes before whatever comes next.
    const s = Math.ceil(start / 300_000) * 300_000;
    const nextIsMeeting = shape.blocks.some((b) => b.start === w.end && b.kind === "busy");
    const e = w.end - (nextIsMeeting ? 10 * 60_000 : 0);
    const len = mins(s, e);
    if (len < (w.byBlock ? 10 : 30) || taken(s, e)) continue;
    if (len < 30) { out.push({ start: s, end: e, mode: "focus", title: `${len} free minutes`, detail: "room for something small", options: [] }); continue; }
    const h = pt(s);
    if (h >= 11 && h < 14 && len <= 75 && !out.some((o) => o.mode === "away")) {
      const next = shape.blocks.find((b) => b.start >= e);
      out.push({ start: s, end: Math.min(e, s + 45 * 60_000), mode: "away", title: "Lunch, off your phone", detail: next ? `nothing is due until ${hm(next.start)}` : "nothing is due", options: [] });
      continue;
    }
    picks ??= withPicks ? await focusPicks(len).catch(() => []) : [];
    const options: Option[] = picks.slice(0, 3).map((p) => ({ key: p.key, title: p.title, sub: [p.why?.split(". ")[0]?.replace(/\.$/, ""), p.project, p.source].filter(Boolean).join(" · ") || null, minutes: p.minutes ?? null, url: p.url }));
    const top = options[0];
    out.push({ start: s, end: e, mode: "focus", title: len >= 90 ? `${Math.round(len / 30) / 2} free hours` : len >= 55 ? "Free hour" : `Free ${len} min`, detail: top ? `good for ${top.title.length > 42 ? "your top pick" : top.title.replace(/^\w/, (c) => c.toLowerCase())}` : "a clear stretch", options });
  }
  return out.slice(0, 6);
}

/** Today's shape plus blocks and suggestions, for home and the Calendar page. */
export async function dayPlan(now = new Date()) {
  const [shape, held] = await Promise.all([dayShape(now).catch(() => null), heldToday(now)]);
  const suggestions = await suggestBlocks(shape, held);
  const canWrite = !!(await calendarWriter());
  return { shape, held, suggestions, canWrite };
}

export const fmtRange = (s: number, e: number) => `${hm(s)}–${hm(e)}`;

// ---- One day as rows (home's "Rest of today" and the Calendar page) ------------------------------------

export type DayRow =
  | { kind: "meeting"; start: number; end: number; title: string; people: string[]; past: boolean; free?: boolean; location: string | null; detail?: EvDetail }
  | { kind: "block"; start: number; end: number; held: Held; past: boolean }
  | { kind: "suggest"; start: number; end: number; s: Suggestion; past: false };

/** Calendar events Brief Me made for a block (or Kevin named the same way): the block has its own row. */
const BLOCK_TITLE = /^(Focus(:|$)|Reading$|Away(,|:))/;

const dayAt = (d: Date, plusDays = 0) => {
  const ymd = new Date(d.getTime() + plusDays * 86_400_000).toLocaleDateString("en-CA", { timeZone: TZ });
  const off = new Date(`${ymd}T12:00:00Z`).toLocaleString("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-08:00";
  return new Date(`${ymd}T00:00:00${off}`);
};

/** "2026-12-10" for a moment, in Pacific time. */
export const ymdOf = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
/** Midnight Pacific at the start of a "YYYY-MM-DD" day, plus `plusDays`. */
export const dayStart = (ymd: string, plusDays = 0) => dayAt(new Date(`${ymd}T12:00:00Z`), plusDays);
const offsetOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleString("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-08:00";

/**
 * One day's meetings, held blocks and suggested blocks, in time order, plus a line about the next day.
 * Today by default; `ymd` picks another day. Past days show only what happened; future days get suggested
 * blocks for their open stretches (without task picks, since the task tool's plan is today's).
 */
export async function calendarDay(now = new Date(), ymd?: string) {
  const { calendarWhileAway } = await import("./calendar");
  const today = ymdOf(now.getTime());
  const day = ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : today;
  const isToday = day === today, isPast = day < today;
  const from = dayStart(day), to = dayStart(day, 1), after = dayStart(day, 2);
  // For a future day, read its shape as if it were 7 AM there.
  const anchor = isToday ? now : new Date(`${day}T07:00:00${offsetOf(day)}`);
  const { eventMarks, markOf } = await import("./eventmarks");
  const [evs, nextDay, plan, marks] = await Promise.all([
    calendarWhileAway(from, to, { shown: true }).catch(() => ({ events: [], source: "none" as const })),
    calendarWhileAway(to, after).catch(() => ({ events: [], source: "none" as const })),
    isPast ? Promise.resolve(null) : isToday ? dayPlan(now) : (async () => {
      const [shape, held] = await Promise.all([dayShape(anchor).catch(() => null), heldToday(anchor)]);
      return { shape, held, suggestions: await suggestBlocks(shape, held, false), canWrite: !!(await calendarWriter()) };
    })(),
    eventMarks(),
  ]);
  const t = now.getTime();
  const held = plan?.held ?? [];
  const isHeld = (start: number, title: string) => held.some((h) => Math.abs(new Date(h.start).getTime() - start) < 60_000) || BLOCK_TITLE.test(title);
  const rows: DayRow[] = [];
  const hidden: { title: string; start: number; every: boolean }[] = [];
  for (const e of evs.events) {
    if (e.allDay || e.kind === "ooo" || e.kind === "place" || !e.end) continue;
    const s = e.start.getTime(), en = e.end.getTime();
    if (isHeld(s, e.title)) continue;
    // "Doesn't block me" keeps the row (faded, its time counts as free); "Hide it" drops it from Brief Me.
    const mk = markOf(marks, e.title, s);
    if (mk?.how === "hide") { hidden.push({ title: e.title, start: s, every: mk.every }); continue; }
    rows.push({ kind: "meeting", start: s, end: en, title: e.title, people: e.people ?? [], past: en <= t, location: e.location, detail: e.detail, ...(mk?.how === "free" || e.shown ? { free: true } : {}) });
  }
  for (const h of held) rows.push({ kind: "block", start: new Date(h.start).getTime(), end: new Date(h.end).getTime(), held: h, past: false });
  for (const s of plan?.suggestions ?? []) rows.push({ kind: "suggest", start: s.start, end: s.end, s, past: false });
  rows.sort((a, b) => a.start - b.start);
  const tm = nextDay.events.filter((e) => !e.allDay && e.kind === "meeting" && e.end).sort((a, b) => a.start.getTime() - b.start.getTime());
  const label = isToday ? "Tomorrow" : "Next day";
  const tomorrowLine = isPast ? null : tm.length ? `${label}: ${tm.length} ${tm.length === 1 ? "meeting" : "meetings"}, first at ${hmFull(tm[0].start.getTime())} (${tm[0].title})` : nextDay.source === "google" ? `${label}: nothing on your calendar yet.` : null;
  return { rows, hidden, tomorrowLine, connected: evs.source === "google", canWrite: plan?.canWrite ?? false, shape: plan?.shape ?? null, day, isToday, isPast };
}

export type WeekDay = { ymd: string; meetings: { start: number; end: number; title: string; people: string[]; past: boolean; location: string | null; detail?: EvDetail; free?: boolean }[]; held: Held[]; openMin: number };

/** Monday to Sunday around `ymd`: meetings and held blocks per day, plus open time in the workday (8–6). */
export async function calendarWeek(now = new Date(), ymd?: string) {
  const { calendarWhileAway } = await import("./calendar");
  const day = ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : ymdOf(now.getTime());
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  const monday = ymdOf(dayStart(day, -((dow + 6) % 7)).getTime() + 12 * 3600_000);
  const from = dayStart(monday), to = dayStart(monday, 7);
  const { eventMarks, markOf } = await import("./eventmarks");
  const [evs, heldRows, marks] = await Promise.all([
    calendarWhileAway(from, to, { shown: true }).catch(() => ({ events: [], source: "none" as const })),
    sql()<BlockRow[]>`
      select id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct from blocks
      where user_id = ${USER_ID} and cancelled_at is null and ends_at > ${from} and starts_at < ${to}
      order by starts_at limit 60`.catch(() => []),
    eventMarks(),
  ]);
  const t = now.getTime();
  const held = heldRows.map(toHeld);
  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const d = ymdOf(dayStart(monday, i).getTime() + 12 * 3600_000);
    const mine = held.filter((h) => ymdOf(new Date(h.start).getTime()) === d);
    const meetings = evs.events
      .filter((e) => !e.allDay && e.kind !== "ooo" && e.kind !== "place" && e.end && ymdOf(e.start.getTime()) === d)
      .filter((e) => !mine.some((h) => Math.abs(new Date(h.start).getTime() - e.start.getTime()) < 60_000) && !BLOCK_TITLE.test(e.title))
      .filter((e) => markOf(marks, e.title, e.start.getTime())?.how !== "hide")
      .map((e) => ({ start: e.start.getTime(), end: e.end!.getTime(), title: e.title, people: e.people ?? [], past: e.end!.getTime() <= t, location: e.location, detail: e.detail, ...(e.shown ? { free: true } : {}) }))
      .sort((a, b) => a.start - b.start);
    const ws = new Date(`${d}T08:00:00${offsetOf(d)}`).getTime(), we = new Date(`${d}T18:00:00${offsetOf(d)}`).getTime();
    const busy = [...meetings.filter((m) => !m.free).map((m) => [m.start, m.end]), ...mine.map((h) => [new Date(h.start).getTime(), new Date(h.end).getTime()])]
      .map(([s, e]) => [Math.max(s, ws), Math.min(e, we)]).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
    // Today counts from now: what's left, not what there was.
    let cur = d === ymdOf(t) ? Math.max(ws, t) : ws, open = 0;
    for (const [s, e] of busy) { if (s > cur) open += s - cur; cur = Math.max(cur, e); }
    if (we > cur) open += we - cur;
    days.push({ ymd: d, meetings, held: mine, openMin: Math.round(open / 60_000) });
  }
  return { monday, days, connected: evs.source === "google" };
}

// ---- Changing a held block from its panel (Paper Pa18 E–G) -----------------------------------------------

async function patchEvents(r: { event_id: string | null; acct: string | null }, body: Record<string, unknown>) {
  await Promise.all(eventsOf(r).map(async (e) => fetch(eventUrl(e.id, e.cal), {
    method: "PATCH", headers: { Authorization: `Bearer ${await accessToken(e.acct)}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null)));
  forgetCalendar();
}

async function oneBlock(id: string) {
  const [r] = await sql()<(BlockRow & { started_at: Date | null })[]>`
    select id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct, started_at from blocks
    where id = ${id} and user_id = ${USER_ID} and cancelled_at is null`;
  return r ?? null;
}

/** Is this block's mode the one running right now? Then its end is the mode's end too. */
async function isLive(r: { mode: BlockMode; started_at: Date | null; starts_at: Date; ends_at: Date }) {
  const now = Date.now();
  if (!r.started_at || new Date(r.starts_at).getTime() > now || new Date(r.ends_at).getTime() <= now) return false;
  const p = await getProfile();
  return activeMode(p) === r.mode;
}

/**
 * Change time: move a block's start and end (and its calendar events). A running block keeps its start;
 * only its end moves, and the mode's end moves with it.
 */
export async function moveBlock(id: string, start: Date, end: Date) {
  const r = await oneBlock(id);
  if (!r) return { ok: false as const, error: "That block is gone" };
  const live = await isLive(r);
  const s = live ? new Date(r.starts_at) : start;
  if (!(end.getTime() > s.getTime() + 5 * 60_000)) return { ok: false as const, error: "That leaves no time" };
  if (end.getTime() <= Date.now()) return { ok: false as const, error: "That time has passed" };
  await sql()`update blocks set starts_at = ${s}, ends_at = ${end} where id = ${id}`;
  await patchEvents(r, { start: { dateTime: s.toISOString(), timeZone: TZ }, end: { dateTime: end.toISOString(), timeZone: TZ } });
  if (live) {
    await sql()`update profiles set mode_until = ${end} where user_id = ${USER_ID}`;
    await sql()`update away_sessions set planned_until = ${end} where user_id = ${USER_ID} and ended_at is null`.catch(() => null);
    await import("./slackstatus").then((m) => m.slackGoQuiet(r.mode, end)).catch(() => null);
  }
  return { ok: true as const };
}

/** ··· › Make it Away / Make it Focus. Tasks stay stored, so switching back keeps them. */
export async function switchBlockMode(id: string) {
  const r = await oneBlock(id);
  if (!r) return { ok: false as const, error: "That block is gone" };
  if (await isLive(r)) return { ok: false as const, error: "It's on now. End it and start the other one instead." };
  const mode: BlockMode = r.mode === "focus" ? "away" : "focus";
  await sql()`update blocks set mode = ${mode} where id = ${id}`;
  await patchEvents(r, { summary: label(mode, mode === "focus" ? r.title : null, tasksOf(r)), extendedProperties: { private: { briefme: "block", briefme_mode: mode } } });
  return { ok: true as const, mode };
}

/** Reorder or remove tasks in a block, in place (no new calendar events). */
export async function setBlockTasks(id: string, keys: string[]) {
  const r = await oneBlock(id);
  if (!r) return { ok: false as const, error: "That block is gone" };
  const have = tasksOf(r);
  const tasks = keys.map((k) => have.find((t) => t.key === k)).filter((t): t is BlockTask => !!t);
  const title = titleFor(tasks);
  const task_key = tasks.length > 1 ? JSON.stringify(tasks) : tasks[0]?.key ?? null;
  await sql()`update blocks set title = ${title}, task_key = ${task_key}, task_url = ${tasks[0]?.url ?? null} where id = ${id}`;
  if (title !== r.title && r.mode === "focus") await patchEvents(r, { summary: label("focus", title, tasks) });
  return { ok: true as const };
}

/** Add one task to a block (Focus: + Add from the list). Same storage as setBlockTasks. */
export async function addBlockTask(id: string, task: BlockTask) {
  const r = await oneBlock(id);
  if (!r) return { ok: false as const, error: "That block is gone" };
  const have = tasksOf(r);
  if (have.some((t) => t.key === task.key || t.title === task.title)) return { ok: true as const };
  const tasks = [...have, task].slice(0, 12);
  const title = titleFor(tasks);
  const task_key = tasks.length > 1 ? JSON.stringify(tasks) : tasks[0]?.key ?? null;
  await sql()`update blocks set title = ${title}, task_key = ${task_key}, task_url = ${tasks[0]?.url ?? null} where id = ${id}`;
  if (title !== r.title && r.mode === "focus") await patchEvents(r, { summary: label("focus", title, tasks) });
  return { ok: true as const };
}

/** End now on a running block: it ends here and on the calendar. The caller turns the mode off. */
export async function endBlockNow(id: string) {
  const r = await oneBlock(id);
  if (!r) return { ok: false as const };
  const now = new Date();
  if (new Date(r.starts_at).getTime() >= now.getTime()) return { ok: false as const };
  await sql()`update blocks set ends_at = ${now} where id = ${id}`;
  await patchEvents(r, { end: { dateTime: now.toISOString(), timeZone: TZ } });
  return { ok: true as const };
}

/** The mode ended early (End now, Back, or ended from the Mac/phone): the running block ends with it, here and on the calendar. */
export async function endRunningBlocks(now = new Date(), except: string | null = null) {
  const rows = await sql()<BlockRow[]>`
    update blocks set ends_at = ${now} where user_id = ${USER_ID} and cancelled_at is null and started_at is not null
      and starts_at <= ${now} and ends_at > ${now} and id::text <> ${except ?? ""}
    returning id, mode, starts_at, ends_at, title, task_key, task_url, event_id, acct`.catch(() => []);
  await Promise.all(rows.map((r) => patchEvents(r, { end: { dateTime: now.toISOString(), timeZone: TZ } })));
}
