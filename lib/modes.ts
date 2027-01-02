import { sql, USER_ID } from "./db";
import { calendarWhileAway, type Away as CalEvent } from "./calendar";
import { todaysPlans } from "./firewall";

/**
 * Tasks in modes. Three modes: Focus, Away (off the desk or offline, same thing) and Vacation.
 * The picker opens on the likely one, read from the clock and the calendar. Focus suggests one task
 * at a time from Where to focus; Away can suggest one small thing. Tasks stay in the user's own tool:
 * Brief Me only reads them and remembers which one you said you're on.
 */

const TZ = "America/Los_Angeles";
export const BUFFER_MIN = 10; // focus ends this long before a call, to get ready

const pt = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), h: +p.hour, m: +p.minute };
};
export const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
const ptDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
/** 8 AM Pacific, `days` days after today. */
const eightAm = (days: number) => new Date(`${ptDate(new Date(Date.now() + days * 86_400_000))}T08:00:00-08:00`);

export type ModeDefault = {
  mode: "focus" | "away";
  focus: { until: Date; label: string; reason: string };
  away: { until: Date | null; label: string; reason: string };
};

/** The likely mode right now, with a sensible end for each, from the clock and the next thing on the calendar. */
export async function smartDefault(now = new Date()): Promise<ModeDefault> {
  const { dow, h } = pt(now);
  const evening = h >= 18 || h < 6;
  const weekend = dow === 0 || dow === 6 || (dow === 5 && h >= 15);
  let next: CalEvent | null = null;
  try {
    const { events } = await calendarWhileAway(now, new Date(now.getTime() + 14 * 3600_000));
    next = events.find((e) => !e.allDay && (e.kind === "meeting" || e.kind === "event") && e.start.getTime() > now.getTime() + 5 * 60_000) ?? null;
  } catch { /* no calendar: fall back to the clock */ }

  // Focus: until 10 minutes before the next call, at most 90 minutes, at least 15.
  const cap = now.getTime() + 90 * 60_000;
  const beforeCall = next ? next.start.getTime() - BUFFER_MIN * 60_000 : Infinity;
  const fEnd = new Date(Math.max(now.getTime() + 15 * 60_000, Math.min(cap, beforeCall)));
  const focus = {
    until: fEnd,
    label: `Until ${clock(fEnd)}`,
    reason: next && beforeCall <= cap
      ? next.kind === "meeting" ? `${BUFFER_MIN} min to get ready for your ${clock(next.start)} call` : `${BUFFER_MIN} min before ${next.title} at ${clock(next.start)}`
      : "A solid 90 minutes",
  };

  // Away: evenings run to 8 AM, Friday afternoon and weekends to Monday 8 AM, otherwise until you're back
  // (or until the next meeting, so you're back in time for it).
  let away: ModeDefault["away"];
  if (weekend) {
    const days = dow === 5 ? 3 : dow === 6 ? 2 : 1;
    const u = eightAm(days);
    away = { until: u, label: "Until Monday 8 AM", reason: "Work waits for your Monday brief." };
  } else if (evening) {
    const u = h < 6 ? eightAm(0) : eightAm(1);
    const tomorrow = next && next.start.getTime() > u.getTime() ? ` Nothing until ${clock(next.start)} tomorrow.` : "";
    away = { until: u, label: "Until 8 AM", reason: `Work waits for your 8 AM brief.${tomorrow}`.trim() };
  } else if (next) {
    away = { until: new Date(next.start.getTime() - BUFFER_MIN * 60_000), label: `Until ${clock(new Date(next.start.getTime() - BUFFER_MIN * 60_000))}`, reason: `Back ${BUFFER_MIN} min before ${next.kind === "meeting" ? `your ${clock(next.start)} call` : next.title}.` };
  } else {
    away = { until: null, label: "Until I'm back", reason: "Off the desk or offline. Same thing to me." };
  }
  return { mode: evening || weekend ? "away" : "focus", focus, away };
}

/** The call right after a focus block ends (within 20 min), so the guard can say why it ends when it does. */
export async function callAfter(until: Date): Promise<CalEvent | null> {
  try {
    const { events } = await calendarWhileAway(until, new Date(until.getTime() + 20 * 60_000));
    return events.find((e) => !e.allDay && e.kind === "meeting" && e.start.getTime() >= until.getTime()) ?? null;
  } catch { return null; }
}

// ---- What you're working on -------------------------------------------------------------------------

export type Pick = { key: string; title: string; why: string | null; source: string | null; url: string | null; minutes?: number | null; loop_id?: string | null; rank?: number | null; project?: string | null; rolled?: number | null };
export type Working = { title: string; key?: string | null; source?: string | null; url?: string | null; none?: boolean; own?: boolean; at: string; done?: string[]; owns?: string[]; picked?: PickedTask[];
  /** The goal it's for, when he said so: an id, or null for "Not for a goal". Left out = Brief Me works it out (lib/goalweek). */
  goal?: string | null;
  /** The last work that could be for a goal, kept when a task is checked off so the session still counts. */
  lastGoal?: { key?: string | null; title: string; goal?: string | null } };
/** Tasks you picked to work on together in this Focus when no calendar block holds them (Paper Pa1Q). */
export type PickedTask = { key: string; title: string; url: string | null; minutes: number | null; source: string | null };

const SOURCE: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", sunsama: "Sunsama", calendar: "Calendar", claude: "Claude", capture: "You said", briefme: "Brief Me" };
const srcName = (s: string | null) => (s ? SOURCE[s.toLowerCase()] ?? s[0].toUpperCase() + s.slice(1) : null);

/** Up to three picks for a focus session: the brief's Where to focus first, then today's plan in the user's task tool. */
export async function focusPicks(minutes: number | null): Promise<Pick[]> {
  const rows = await sql()<{ id: string; title: string; source: string | null; source_url: string | null; why: string | null; rank: number }[]>`
    select id, title, source, source_url, context->'focus'->>'why' as why, (context->'focus'->>'rank')::int as rank
    from loops where user_id = ${USER_ID} and status = 'open' and context ? 'focus'
      and (context->'focus'->>'at')::timestamptz > now() - interval '26 hours'
    order by (context->'focus'->>'rank')::int limit 3`.catch(() => []);
  const picks: Pick[] = rows.map((r) => ({ key: `loop:${r.id}`, loop_id: r.id, title: r.title, why: r.why, source: srcName(r.source), url: r.source_url, rank: r.rank }));
  if (picks.length < 3) {
    const seen = new Set(picks.map((p) => p.title.toLowerCase()));
    const meetings = await meetingTitlesToday();
    for (const plan of await todaysPlans().catch(() => [])) {
      // A task with a set time is already on the day (often a calendar event the task tool imported): not something to fit in.
      const tasks = (plan.plan.tasks ?? []).filter((t) => !t.done && t.title && !seen.has(t.title.toLowerCase()) && !isMeetingTask(t, meetings));
      // Prefer what fits the window and has been put off longest.
      tasks.sort((a, b) => fits(b, minutes) - fits(a, minutes) || (b.rolled_over_days ?? 0) - (a.rolled_over_days ?? 0));
      for (const t of tasks) {
        if (picks.length >= 3) break;
        seen.add(t.title.toLowerCase());
        const why = [(t.rolled_over_days ?? 0) >= 3 ? `Rolled over ${t.rolled_over_days} days.` : null, t.objective ? `Part of ${t.objective}.` : null].filter(Boolean).join(" ") || null;
        picks.push({ key: `task:${t.id ?? t.title}`, title: t.title, why, source: srcName(plan.source), url: t.url ?? null, minutes: t.minutes_planned ?? null, project: t.project ?? null, rolled: t.rolled_over_days ?? null });
      }
    }
  }
  return picks;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Titles of today's calendar events (Pacific), normalized, so imported meetings aren't offered as tasks. */
async function meetingTitlesToday(): Promise<Set<string>> {
  try {
    const day = ptDate(new Date());
    const { events } = await calendarWhileAway(new Date(`${day}T00:00:00-08:00`), new Date(`${day}T23:59:59-08:00`));
    return new Set(events.filter((e) => !e.allDay).map((e) => norm(e.title)));
  } catch { return new Set(); }
}
/** A meeting sitting in the task list: it has a set time, matches a calendar event, or reads like a booked call ("A <> B"). */
function isMeetingTask(t: { title: string; timebox?: { start: string; end: string } | null }, meetings: Set<string>) {
  return !!t.timebox || meetings.has(norm(t.title)) || /<>/.test(t.title);
}
/** The rest of today's plan after the picks, so you can reach anything else on your list from focus. */
export async function todayRest(picks: Pick[], limit = 20): Promise<{ rest: Pick[]; more: number; source: string | null }> {
  const seen = new Set(picks.map((p) => p.title.toLowerCase()));
  const all: Pick[] = [];
  let source: string | null = null;
  for (const plan of await todaysPlans().catch(() => [])) {
    for (const t of plan.plan.tasks ?? []) {
      if (t.done || !t.title || seen.has(t.title.toLowerCase())) continue;
      seen.add(t.title.toLowerCase());
      source ??= srcName(plan.source);
      all.push({ key: `task:${t.id ?? t.title}`, title: t.title, why: null, source: srcName(plan.source), url: t.url ?? null, minutes: t.minutes_planned ?? null, project: t.project ?? null, rolled: t.rolled_over_days ?? null });
    }
  }
  return { rest: all.slice(0, limit), more: Math.max(0, all.length - limit), source };
}
const fits = (t: { minutes_planned?: number | null }, minutes: number | null) => (minutes && t.minutes_planned && t.minutes_planned <= minutes ? 1 : 0);

/** Small things that fit an evening or a break, from today's plan: 30 minutes or less, not done. Personal or work. */
export async function smallThings(): Promise<Pick[]> {
  const out: Pick[] = [];
  for (const plan of await todaysPlans().catch(() => [])) {
    for (const t of plan.plan.tasks ?? []) {
      if (t.done || !t.title || !t.minutes_planned || t.minutes_planned > 30) continue;
      out.push({ key: `task:${t.id ?? t.title}`, title: t.title, why: null, source: srcName(plan.source), url: t.url ?? null, minutes: t.minutes_planned });
    }
  }
  return out.sort((a, b) => (a.minutes ?? 99) - (b.minutes ?? 99)).slice(0, 6);
}

export async function suggestSmallOn(): Promise<boolean> {
  const [r] = await sql()<{ suggest_small: boolean }[]>`select suggest_small from profiles where user_id = ${USER_ID}`.catch(() => []);
  return r?.suggest_small ?? true;
}
export async function setSuggestSmall(on: boolean) {
  await sql()`update profiles set suggest_small = ${on} where user_id = ${USER_ID}`.catch(() => null);
}

/** What the current session says you're working on (or skipped). */
export async function getWorking(): Promise<Working | null> {
  const [r] = await sql()<{ working: Working | null }[]>`
    select working from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1`.catch(() => []);
  return r?.working ?? null;
}
/** Time on what you were on goes on that task (lib/tasks creditFocus). Until the planned end at most. */
async function spent(prev: Working | null) {
  if (!prev?.key?.startsWith("task:")) return;
  const [s] = await sql()<{ planned_until: Date | null }[]>`select planned_until from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1`.catch(() => []);
  await (await import("./tasks")).creditFocus(prev, s?.planned_until ?? null).catch(() => null);
}
export async function setWorking(w: Omit<Working, "at"> | null) {
  const db = sql();
  const prev = await getWorking();
  await spent(prev);
  // Tasks you typed stay in this session's list until you mark them done, even when you switch away.
  const owns = [...(prev?.owns ?? [])];
  if (w?.own && w.title && !owns.includes(w.title)) owns.push(w.title);
  const value = w ? { ...w, at: new Date().toISOString(), done: prev?.done ?? [], owns, picked: prev?.picked ?? [], ...(w.none ? { lastGoal: prev?.lastGoal } : { lastGoal: { key: w.key ?? null, title: w.title, ...(w.goal !== undefined ? { goal: w.goal } : {}) } }) } : null;
  await db`update away_sessions set working = ${value ? db.json(value as never) : null}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}
/** Change one thing about what you're on (which goal it's for) without restarting it. */
export async function patchWorking(f: Partial<Working>) {
  const db = sql();
  const prev = await getWorking();
  if (!prev) return;
  const last = f.goal !== undefined && prev.title ? { lastGoal: { key: prev.key ?? null, title: prev.title, goal: f.goal } } : {};
  await db`update away_sessions set working = ${db.json({ ...prev, ...f, ...last } as never)}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}
/** Undo a Done in this session: let the task back into the list. */
export async function workingUndo(key: string | null, title: string | null) {
  const db = sql();
  const prev = await getWorking();
  if (!prev?.done?.length) return;
  const done = prev.done.filter((d) => d !== key && d !== title);
  await db`update away_sessions set working = ${db.json({ ...prev, done } as never)}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}
/** A task finished somewhere other than the Focus title (Done on a Claude result): add it to this session's done list.
 * Only clears what you're on when it is that same task. */
export async function workingAlsoDone(key: string, title: string | null) {
  const prev = await getWorking();
  if (prev && (prev.key === key || (!!title && prev.title === title))) return workingDone(key);
  if (!prev) return;
  if ((prev.done ?? []).includes(key)) return;
  const db = sql();
  await db`update away_sessions set working = ${db.json({ ...prev, done: [...(prev.done ?? []), key] } as never)}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}
/** Done with the current task in this session: remember it so the picks move on. The task tool write is lib/taskdone. */
export async function workingDone(key?: string | null) {
  const db = sql();
  const prev = await getWorking();
  if (!prev && !key) return;
  await spent(prev);
  const gone = key?.startsWith("own:") ? key.slice(4) : !key && prev?.own ? prev.title : null;
  const owns = (prev?.owns ?? []).filter((t) => t !== gone);
  const value = { title: "", none: false, at: new Date().toISOString(), owns, picked: prev?.picked ?? [], lastGoal: prev?.title ? { key: prev.key ?? null, title: prev.title, ...(prev.goal !== undefined ? { goal: prev.goal } : {}) } : prev?.lastGoal, done: gone ? prev?.done ?? [] : [...(prev?.done ?? []), key || prev?.key || prev?.title].filter(Boolean) };
  await db`update away_sessions set working = ${db.json({ ...value, cleared: true } as never)}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}
/** A note from Focus that you chose to do in this block: it joins Yours like a task you typed, without switching to it. */
export async function addOwn(title: string) {
  const prev = await getWorking();
  const owns = [...(prev?.owns ?? [])];
  if (!owns.includes(title)) owns.push(title);
  const value = prev ? { ...prev, owns } : { title: "", none: false, at: new Date().toISOString(), done: [], owns };
  const db = sql();
  await db`update away_sessions set working = ${db.json(value as never)}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}

/** The set you picked for this Focus (no calendar block): replace it. The first one is usually what you're on. */
export async function setPicked(picked: PickedTask[]) {
  const prev = await getWorking();
  const value = prev ? { ...prev, picked } : { title: "", none: false, at: new Date().toISOString(), done: [], owns: [], picked };
  const db = sql();
  await db`update away_sessions set working = ${db.json(value as never)}
           where id = (select id from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1)`.catch(() => null);
}
