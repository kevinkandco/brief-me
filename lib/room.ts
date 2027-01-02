import { calendarWeek } from "./blocks";
import { laAt } from "./notewhen";
import { tasksBetween } from "./tasks";
import { dowOf, isWeekend, plusDays, todayYmd } from "./tasktext";

/**
 * How much room each day has for tasks: the open part of the workday (8 to 6, from now on today), less what's
 * already planned. A day never counts for more than FULL_DAY of task work, so an empty calendar doesn't fill up.
 * Weekends only take personal things.
 */
export const FULL_DAY = 300;
const DEFAULT_MIN = 30;
const PERSONAL = /personal|home|family|health|life/i;

export type Slot = { start: number; end: number };
export type RoomDay = {
  ymd: string; weekend: boolean;
  /** Open minutes on the calendar, capped at a full day. */
  open: number;
  planned: number; n: number;
  /** What's left for more tasks. */
  left: number;
  gaps: Slot[];
};

/** Today and the days after it. */
export async function roomDays(n = 9, now = new Date()): Promise<RoomDay[]> {
  const today = todayYmd(now.getTime());
  const last = plusDays(today, n - 1);
  // Only the calendar weeks these days touch.
  const toSunday = (7 - dowOf(today)) % 7;
  const weeks = [today, ...(n > toSunday + 1 ? [plusDays(today, 7)] : []), ...(n > toSunday + 8 ? [plusDays(today, 14)] : [])];
  const [read, mine, plans] = await Promise.all([Promise.all(weeks.map((d) => calendarWeek(now, d))), tasksBetween(today, last), import("./firewall").then((f) => f.todaysPlans()).catch(() => [])]);
  const t = now.getTime();
  return read.flatMap((w) => w.days).filter((d) => d.ymd >= today && d.ymd <= last).map((d) => {
    const isToday = d.ymd === today;
    const from = Math.max(laAt(d.ymd, 8), isToday ? Math.ceil(t / 300_000) * 300_000 : 0), to = laAt(d.ymd, 18);
    const busy = [...d.meetings.filter((m) => !m.free).map((m) => ({ start: m.start, end: m.end })), ...d.held.map((h) => ({ start: Date.parse(h.start), end: Date.parse(h.end) }))].sort((x, y) => x.start - y.start);
    const gaps: Slot[] = [];
    let cur = from;
    for (const x of busy) { if (x.start > cur && cur < to) gaps.push({ start: cur, end: Math.min(x.start, to) }); cur = Math.max(cur, x.end); }
    if (cur < to) gaps.push({ start: cur, end: to });
    const openMin = Math.round(gaps.reduce((s, g) => s + g.end - g.start, 0) / 60_000);
    // A task with a block already has its time.
    const held = new Set(d.held.flatMap((h) => h.tasks.map((x) => x.key)));
    const tasks = isToday
      ? plans.flatMap((p) => (p.plan.tasks ?? []).filter((x) => !x.done && !x.timebox).map((x) => ({ key: `task:${x.id ?? x.title}`, minutes: x.minutes_planned ?? null })))
      : mine.filter((x) => x.day === d.ymd && x.status === "open").map((x) => ({ key: `task:${x.id}`, minutes: x.minutes }));
    const counted = tasks.filter((x) => !held.has(x.key));
    const planned = counted.reduce((s, x) => s + (x.minutes || DEFAULT_MIN), 0);
    const open = Math.min(openMin, FULL_DAY);
    return { ymd: d.ymd, weekend: isWeekend(d.ymd), open, planned, n: tasks.length, left: Math.max(0, open - planned), gaps };
  });
}

export const canTake = (d: RoomDay, area: string | null) => !d.weekend || PERSONAL.test(area ?? "");

/** First day with this much room; if none has it, the day with the most. */
export function pickDay(days: RoomDay[], minutes: number, area: string | null, after?: string): string {
  const ok = days.filter((d) => canTake(d, area) && (!after || d.ymd > after));
  const fit = ok.find((d) => d.left >= minutes);
  if (fit) return fit.ymd;
  const most = [...ok].sort((a, b) => b.left - a.left)[0];
  // Everything is full: the next workday that isn't the worst of them.
  return most && most.left > 0 ? most.ymd : ([...ok].sort((a, b) => a.planned - b.planned)[0] ?? days[0]).ymd;
}

/** The first gap on a day that fits, leaving ten minutes before whatever comes next. Starts at 9 at the earliest. */
export function gapOn(d: RoomDay | undefined, minutes: number): Slot | null {
  if (!d) return null;
  const nine = laAt(d.ymd, 9), six = laAt(d.ymd, 18);
  for (const g of d.gaps) {
    const start = Math.max(g.start, nine);
    if (Math.min(g.end, six) - (g.end < six ? 600_000 : 0) - start >= minutes * 60_000) return { start, end: start + minutes * 60_000 };
  }
  return null;
}

/** "1h", "2h 30m", "free", "full" under a day in the strip. */
export function roomLabel(d: RoomDay): string {
  if (d.left < 15) return "full";
  if (!d.planned && d.open >= FULL_DAY) return "free";
  const m = Math.round(d.left / 15) * 15;
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
}
