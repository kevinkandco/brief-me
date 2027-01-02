import { sql, USER_ID } from "./db";
import { activeGoals, goalMatcher, listGoals, type Goal } from "./goals";

/**
 * Theme days (Jan 1 2027). A theme is an all-day "Theme: …" event on his own calendar, so it shows wherever he looks.
 * It decides who gets first pick of that day's open time, nothing else: meetings, deadlines and Needs you ignore it.
 * Brief Me can suggest one; only his yes sets one.
 */
const TZ = "America/Los_Angeles", DAY = 86_400_000;
export const THEME_RE = /^\s*theme\s*:\s*/i;
const ymd = (d: Date | number) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
const noon = (key: string) => new Date(`${key}T12:00:00Z`);
const shift = (key: string, n: number) => new Date(noon(key).getTime() + n * DAY).toISOString().slice(0, 10);
/** All-day events start at a calendar date with no time zone, so lib/calendar reads them in the server's own. */
const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const weekday = (key: string) => noon(key).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

export type Theme = { ymd: string; name: string; eventId: string | null; acct: string | null; cal: string; recurring: boolean };
export type ThemeDay = Theme & { goalId: string | null };

/** Themes per day between two dates (Pacific), from every calendar he shows. */
export async function themesBetween(from: string, to: string): Promise<Map<string, Theme>> {
  const { calendarWhileAway } = await import("./calendar");
  const { events } = await calendarWhileAway(new Date(noon(from).getTime() - DAY), new Date(noon(to).getTime() + DAY), { shown: true }).catch(() => ({ events: [] }));
  const out = new Map<string, Theme>();
  for (const e of events) {
    if (!e.allDay || !THEME_RE.test(e.title)) continue;
    const start = local(e.start), end = e.end ? local(e.end) : shift(start, 1);
    for (let d = start, i = 0; d < end && i < 14; d = shift(d, 1), i++) {
      if (d < from || d > to || out.has(d)) continue;
      out.set(d, { ymd: d, name: e.title.replace(THEME_RE, "").trim(), eventId: e.detail?.id ?? null, acct: e.detail?.acct ?? null, cal: e.cal ?? "primary", recurring: !!e.detail?.recurring });
    }
  }
  return out;
}
export async function themeToday(): Promise<Theme | null> { const t = ymd(Date.now()); return (await themesBetween(t, t)).get(t) ?? null; }

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function goalOfTheme(t: { name: string } | null | undefined, goals: Goal[]): Goal | null {
  if (!t) return null;
  const n = ` ${key(t.name)} `;
  return activeGoals(goals).find((g) => [g.name, ...g.aliases.filter((a) => !a.includes("@"))].some((a) => { const k = key(a); return k.length > 2 && (n.includes(` ${k} `) || ` ${k} `.includes(n)); })) ?? null;
}

const url = (cal: string, id?: string) => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;
async function call(acct: string, u: string, method: string, body?: unknown) {
  const { accessToken } = await import("./gmail");
  const res = await fetch(u, { method, headers: { Authorization: `Bearer ${await accessToken(acct as never)}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
  if (!res.ok && !(method === "DELETE" && (res.status === 404 || res.status === 410))) throw new Error(res.status === 403 || res.status === 404 ? "That calendar can't be changed from here. Change it in Google Calendar." : `Google Calendar said no (${res.status}). Try again.`);
  return res.status === 204 || method === "DELETE" ? null : ((await res.json()) as { id?: string });
}

/** Set, change or (name = "") take off a day's theme. Changing a repeating one changes that day only. */
export async function setTheme(day: string, name: string, weekly = false): Promise<{ ok: true } | { ok: false; error: string }> {
  const n = name.trim().replace(THEME_RE, "").slice(0, 80);
  const was = (await themesBetween(day, day)).get(day);
  const { forgetCalendar } = await import("./calendar");
  try {
    if (was?.eventId && was.acct) {
      if (!n) await call(was.acct, url(was.cal, was.eventId), "DELETE");
      else if (n !== was.name) await call(was.acct, url(was.cal, was.eventId), "PATCH", { summary: `Theme: ${n}` });
    } else if (n) {
      const { calendarWriters } = await import("./blocks");
      const [w] = await calendarWriters();
      if (!w) return { ok: false, error: "Brief Me can't write to your calendar yet. Turn it on in Settings." };
      await call(w.acct, url(w.cal), "POST", {
        summary: `Theme: ${n}`, description: "Set in Brief Me. Work for this theme gets first pick of the day's open time. Delete this event to take it off.",
        start: { date: day }, end: { date: shift(day, 1) }, transparency: "transparent", reminders: { useDefault: false },
        ...(weekly ? { recurrence: ["RRULE:FREQ=WEEKLY"] } : {}), extendedProperties: { private: { briefme: "theme" } },
      });
    }
  } catch (e) { return { ok: false, error: (e as Error).message }; } finally { forgetCalendar(); }
  return { ok: true };
}

export type ThemeIdea = { ymd: string; day: string; goal: string; goalId: string; line: string };
/** "Most of your Tuesday hours went to Brief Me in December. Make it Tuesday's theme?" One at a time, and a no is for good. */
export async function themeIdea(from: string, have: Map<string, Theme>): Promise<ThemeIdea | null> {
  const goals = activeGoals(await listGoals().catch(() => [] as Goal[]));
  if (!goals.length) return null;
  const { calendarWriters } = await import("./blocks");
  if (!(await calendarWriters().catch(() => [])).length) return null;
  const db = sql();
  const rows = await db<{ day: string; tasks: { title: string; project?: string | null; objective?: string | null; done?: boolean; minutes_spent?: number | null; minutes_planned?: number | null }[] | null }[]>`
    select distinct on (day, source) day::text as day, plan->'tasks' as tasks from plan_snapshots
    where user_id = ${USER_ID} and day >= ${shift(ymd(Date.now()), -35)} and day < ${ymd(Date.now())} order by day, source, created_at desc`.catch(() => []);
  const match = goalMatcher(goals);
  const by = new Map<number, { total: number; goal: Map<string, number>; weeks: Set<string> }>();
  for (const r of rows) {
    const d = noon(r.day.slice(0, 10)).getUTCDay();
    const x = by.get(d) ?? { total: 0, goal: new Map(), weeks: new Set() };
    for (const t of r.tasks ?? []) {
      const m = t.minutes_spent || (t.done ? t.minutes_planned ?? 0 : 0);
      if (!m) continue;
      x.total += m; x.weeks.add(r.day.slice(0, 10));
      const g = match({ title: t.title, context: { task: { title: t.title, project: t.project ?? undefined, objective: t.objective ?? undefined } } });
      if (g) x.goal.set(g.id, (x.goal.get(g.id) ?? 0) + m);
    }
    by.set(d, x);
  }
  const no = new Set((await db<{ key: string }[]>`select key from start_marks where user_id = ${USER_ID} and kind = 'theme' and choice in ('wrong', 'done')`.catch(() => [])).map((r) => r.key));
  for (let i = 0; i < 7; i++) {
    const day = shift(from, i), d = noon(day).getUTCDay(), x = by.get(d);
    if (!x || have.has(day) || day < ymd(Date.now()) || x.weeks.size < 3 || x.total < 240) continue;
    const top = [...x.goal].sort((a, b) => b[1] - a[1])[0];
    const g = top && top[1] >= x.total * 0.5 ? goals.find((y) => y.id === top[0]) : null;
    if (!g || no.has(`theme:${d}:${g.id}`)) continue;
    const month = new Date(Date.now() - 15 * DAY).toLocaleDateString("en-US", { month: "long", timeZone: TZ });
    return { ymd: day, day: weekday(day), goal: g.name, goalId: g.id, line: `Most of your ${weekday(day)} hours went to ${g.name} in ${month}. Make it ${weekday(day)}\u2019s theme?` };
  }
  return null;
}
export async function answerThemeIdea(i: { ymd: string; goal: string; goalId: string }, yes: boolean) {
  const r = yes ? await setTheme(i.ymd, i.goal, true) : { ok: true as const };
  if (r.ok) await sql()`insert into start_marks (user_id, key, title, kind, choice) values (${USER_ID}, ${`theme:${noon(i.ymd).getUTCDay()}:${i.goalId}`}, ${i.goal}, 'theme', ${yes ? "done" : "wrong"})`.catch(() => null);
  return r;
}
