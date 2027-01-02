import { sql, USER_ID } from "./db";
import { mondayOf, patch, SITS, type Goal, type Sit } from "./goals";
import { everyWords, lenOf, stepKey, type DayCell, type PastWeek, type WeekCol } from "./goalline";
import { laAt } from "./notewhen";
import { plusDays } from "./tasktext";

/**
 * A goal's week, day by day (Paper "Goals as habits (Jan 1)", round 3): what counted, what's on the calendar, and one
 * open time that would fit. Everything that counts is a Sit on the goal, whatever it came from, so the ring, the days
 * and the last 12 weeks always agree.
 */
const TZ = "America/Los_Angeles", DAY = 86_400_000;
export type Week = Awaited<ReturnType<typeof import("./blocks").calendarWeek>>;
const ymd = (d: Date | number | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
const hm = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ [AP]M/, "");
const minuteOf = (t: number) => { const [h, m] = new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }).split(":").map(Number); return h * 60 + m; };
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const long = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

export const offNow = (g: Goal) => g.away.includes(mondayOf());
/** This week's sits by day. */
export function sitsByDay(g: Goal, from = mondayOf()): Map<string, Sit[]> {
  const to = plusDays(from, 7), m = new Map<string, Sit[]>();
  for (const s of g.sits) { const d = ymd(s.at); if (d >= from && d < to) m.set(d, [...(m.get(d) ?? []), s]); }
  return m;
}

export function weekCols(now = Date.now()): WeekCol[] {
  const mon = mondayOf(new Date(now)), t = ymd(now);
  return Array.from({ length: 7 }, (_, i) => { const d = plusDays(mon, i); return { ymd: d, wd: long(d).slice(0, 3), date: Number(d.slice(8)), today: d === t, past: d < t }; });
}

// ---- Counting from the calendar -----------------------------------------------------------------------------

type Ev = { title: string; start: number; end: number };
const wordRe = (words: string[]) => (words.length ? new RegExp(`(?<![a-z0-9])(${words.map((w) => w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean).join("|")})(?![a-z0-9])`, "i") : null);
/** "Play better tennis" counts anything on your calendar with tennis in its name. */
export const countsAs = (g: Goal) => { const re = g.rhythm ? wordRe(g.rhythm.words) : null; return (title: string) => !!re?.test(title); };
const idOf = (e: Ev) => `cal:${new Date(e.start).toISOString()}`;
const sitOf = (e: Ev): Sit => ({ id: idOf(e), at: new Date(e.end).toISOString(), min: Math.round((e.end - e.start) / 60_000), what: e.title.slice(0, 120), from: "calendar" });
/** A Focus block for the goal already counts through Focus. */
const clash = (s: Sit, e: Ev) => s.from !== "calendar" && s.min > 0 && Date.parse(s.at) > e.start && Date.parse(s.at) - s.min * 60_000 < e.end;

/** Put what's over on this week's calendar on each goal to keep up. An event that moved or went away stops counting. */
export async function countCalendar(goals: Goal[], week: Week | null): Promise<void> {
  if (!week?.connected) return;
  const now = Date.now(), mon = week.monday, end = plusDays(mon, 7);
  const evs = week.days.flatMap((d) => d.meetings.filter((m) => !m.free && m.end <= now));
  for (const g of goals) {
    if (!g.rhythm?.words.length) continue;
    const hit = countsAs(g);
    const want = evs.filter((e) => hit(e.title) && !g.skips.includes(idOf(e)) && !g.sits.some((s) => clash(s, e))).map(sitOf);
    const have = g.sits.filter((s) => s.from === "calendar" && ymd(s.at) >= mon && ymd(s.at) < end);
    if (want.length === have.length && want.every((w) => have.some((h) => h.id === w.id && h.min === w.min))) continue;
    g.sits = [...g.sits.filter((s) => !have.includes(s)), ...want].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-SITS);
    await patch(g.id, { sits: g.sits }).catch(() => null);
  }
}
/** The last 12 weeks of the calendar, once, so a goal he already keeps up starts with its history. */
export async function backfill(g: Goal): Promise<void> {
  if (!g.rhythm?.words.length) return;
  const { calendarWhileAway } = await import("./calendar");
  const mon = laAt(mondayOf(), 0), from = mon - 77 * DAY;
  // Three weeks at a time: a busy calendar is cut off past 250 events.
  const reads = await Promise.all(Array.from({ length: 4 }, (_, i) => calendarWhileAway(new Date(from + i * 21 * DAY), new Date(Math.min(from + (i + 1) * 21 * DAY, mon))).catch(() => ({ events: [], source: "none" as const }))));
  if (reads.some((r) => r.source !== "google")) return;
  const hit = countsAs(g);
  const past = reads.flatMap((r) => r.events).filter((e) => !e.allDay && e.end && e.kind !== "ooo" && e.kind !== "place" && hit(e.title)).map((e) => ({ title: e.title, start: e.start.getTime(), end: e.end!.getTime() }));
  const keep = g.sits.filter((s) => s.from !== "calendar" || Date.parse(s.at) >= mon);
  const add = past.filter((e) => !g.skips.includes(idOf(e)) && !keep.some((s) => clash(s, e))).map(sitOf);
  await patch(g.id, { sits: [...add, ...keep].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-SITS), counted_from: ymd(from + 12 * 3600_000) });
}

/** Weeks mostly on vacation are off for every goal. */
export async function vacationWeeks(): Promise<Set<string>> {
  const rows = await sql()<{ s: Date; e: Date }[]>`select started_at as s, coalesce(ended_at, planned_until, now()) as e from away_sessions
    where user_id = ${USER_ID} and mode = 'vacation' and coalesce(ended_at, planned_until, now()) > now() - interval '90 days'`.catch(() => []);
  const out = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const mon = plusDays(mondayOf(), -7 * i), a = laAt(mon, 0), b = a + 5 * DAY;
    if (rows.reduce((n, r) => n + Math.max(0, Math.min(b, new Date(r.e).getTime()) - Math.max(a, new Date(r.s).getTime())), 0) >= 3 * DAY) out.add(mon);
  }
  return out;
}

// ---- The last 12 weeks ----------------------------------------------------------------------------------------

export function pastWeeks(g: Goal, vac: Set<string>): PastWeek[] {
  const mon = mondayOf();
  const from = [g.countedFrom, g.rhythm?.at ? ymd(g.rhythm.at) : null, g.plan?.at ? ymd(g.plan.at) : null, g.sits[0] ? ymd(g.sits[0].at) : null].filter((x): x is string => !!x).sort()[0] ?? mon;
  let last = "";
  return Array.from({ length: 12 }, (_, i) => {
    const start = plusDays(mon, -7 * (11 - i)), m = new Date(`${start}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    const month = m !== last ? m : null; last = m;
    return { start, month, d: plusDays(start, 6) < from ? null : sitsByDay(g, start).size, off: g.away.includes(start) || vac.has(start), now: i === 11 };
  });
}
/** Two full weeks in a row under what he set: offer less, once he can see it. */
export function easeTo(g: Goal, weeks: PastWeek[]): number | null {
  const t = g.rhythm?.times ?? 0;
  const two = weeks.filter((w) => !w.now && !w.off).slice(-2);
  if (t < 2 || two.length < 2 || two.some((w) => w.d === null || w.d >= t)) return null;
  return Math.max(1, Math.min(t - 1, Math.max(...two.map((w) => w.d!))));
}

// ---- The days ------------------------------------------------------------------------------------------------

const FROM: Record<NonNullable<Sit["from"]>, string> = { focus: "from Focus", task: "a task you finished", calendar: "from your calendar", you: "You marked it" };
function item(s: Sit, d: string) {
  const end = Date.parse(s.at), timed = s.min > 0 && s.from !== "task" && s.from !== "you";
  const from = FROM[s.from ?? "focus"];
  return { id: s.id, line: timed ? `${long(d)}, ${hm(end - s.min * 60_000)} to ${hm(end)}` : long(d), sub: s.what ? `${s.what}, ${from}` : from[0].toUpperCase() + from.slice(1) };
}

/** When in the day he tends to do it, in minutes: from what counted before, else from his own words. */
function usual(g: Goal): number {
  const at = g.sits.filter((s) => s.min > 0 && s.from !== "task" && s.from !== "you").slice(-12).map((s) => minuteOf(Date.parse(s.at) - s.min * 60_000)).sort((a, b) => a - b);
  if (at.length >= 3) return at[Math.floor(at.length / 2)];
  const w = `${g.plan?.when ?? ""} ${g.plan?.text ?? ""}`.toLowerCase();
  const clock = w.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (clock) return ((Number(clock[1]) % 12) + (clock[3] === "pm" ? 12 : 0)) * 60 + Number(clock[2] ?? 0);
  const bare = w.match(/\b(\d{1,2}):(\d{2})\b/);
  if (bare) { const h = Number(bare[1]); return (h < 12 && (h < 7 || g.rhythm?.unit === "nights" || /\b(night|evening|bed|dinner)\b/.test(w)) ? h + 12 : h) * 60 + Number(bare[2]); }
  if (g.rhythm?.unit === "nights" || /\b(night|evening|bed|dinner)\b/.test(w)) return 20 * 60 + 30;
  if (/\b(late morning|before (noon|lunch))\b/.test(w)) return 11 * 60;
  if (/\blunch|noon\b/.test(w)) return 12 * 60;
  if (/\bafternoon|after work\b/.test(w)) return /after work/.test(w) ? 17 * 60 + 30 : 14 * 60;
  return 9 * 60;
}

export type Held = { start: number; end: number; goalId: string; title: string };
export type Ctx = { week: Week | null; cols: WeekCol[]; held: Held[]; /** Times already offered to another goal. */ used: { start: number; end: number }[] };

/** An open time of that length on a day, as near as it can be to when he usually does it. */
function gapNear(d: Week["days"][number], g: Goal, min: number, used: Ctx["used"]): { start: number; end: number } | null {
  const now = Date.now(), want = usual(g), late = want >= 18 * 60;
  const [a, b] = g.rhythm ? (late ? [17, 22] : [7, 20]) : late ? [17, 22] : [8, 18];
  const from = Math.max(laAt(d.ymd, a), d.ymd === ymd(now) ? Math.ceil((now + 120_000) / 300_000) * 300_000 : 0), to = laAt(d.ymd, b), at = laAt(d.ymd, Math.floor(want / 60), want % 60), need = min * 60_000;
  const busy = [...d.meetings.filter((m) => !m.free), ...d.held.map((h) => ({ start: Date.parse(h.start), end: Date.parse(h.end) })), ...used].filter((x) => x.end > from && x.start < to).sort((x, y) => x.start - y.start);
  let best: number | null = null, cur = from;
  for (const x of [...busy, { start: to, end: to }]) {
    if (x.start - cur >= need) { const s = Math.min(Math.max(cur, at), x.start - need), r = Math.ceil(s / 300_000) * 300_000, t = r + need <= x.start ? r : s; if (best === null || Math.abs(t - at) < Math.abs(best - at)) best = t; }
    cur = Math.max(cur, x.end);
  }
  return best === null ? null : { start: best, end: best + need };
}

/** What counted, what's booked, and one open time. today: the slot already offered for its next step. */
export function daysOf(g: Goal, c: Ctx, need: number, next: { title: string; key: string; minutes: number; slot: { start: string; end: string } | null }): DayCell[] {
  const by = sitsByDay(g), out = new Map<string, DayCell>(), now = Date.now();
  for (const [d, sits] of by) {
    const min = sits.reduce((n, s) => n + s.min, 0);
    out.set(d, { ymd: d, state: "done", label: min ? lenOf(min) : "Done", items: sits.map((s) => item(s, d)) });
  }
  const hit = countsAs(g);
  const coming = [...c.held.filter((h) => h.goalId === g.id && h.end > now), ...(c.week?.days.flatMap((d) => d.meetings.filter((m) => !m.free && m.end > now && hit(m.title))) ?? [])].sort((a, b) => a.start - b.start);
  for (const h of coming) { const d = ymd(h.start); if (!out.has(d) && d >= c.cols[0].ymd && d <= c.cols[6].ymd) out.set(d, { ymd: d, state: "set", label: h.start <= now ? "Now" : hm(h.start), items: [{ id: "", line: `${long(d)}, ${hm(h.start)} to ${hm(h.end)}`, sub: h.title }] }); }
  if (out.size >= need || !c.week?.connected) return [...out.values()];
  const weekends = !!g.rhythm || (g.plan?.days ?? 5) > 5;
  for (const col of c.cols) {
    if (col.past || out.has(col.ymd) || (!weekends && dow(col.ymd) % 6 === 0)) continue;
    const day = c.week.days.find((d) => d.ymd === col.ymd);
    const s = col.today && next.slot ? { start: Date.parse(next.slot.start), end: Date.parse(next.slot.end) } : day ? gapNear(day, g, next.minutes, c.used) : null;
    if (!s) continue;
    c.used.push(s);
    out.set(col.ymd, { ymd: col.ymd, state: "open", label: col.today && g.rhythm?.unit === "nights" ? "Tonight" : hm(s.start), slot: { start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString() }, title: next.title, key: next.key });
    break;
  }
  return [...out.values()];
}
/** A goal to keep up has no steps: blocking time for it is the goal itself. */
export const nextFor = (g: Goal) => ({ title: g.name, key: stepKey(g.id, "open"), minutes: g.rhythm?.minutes ?? g.plan?.minutes ?? 25, slot: null });
export { everyWords };

// ---- Changing what counts --------------------------------------------------------------------------------------

/** "This didn't count". A calendar event stays off even when the calendar is read again. Returns what to put back. */
export async function dropSit(g: Goal, id: string): Promise<Sit | null> {
  const s = g.sits.find((x) => x.id === id);
  if (!s) return null;
  await patch(g.id, { sits: g.sits.filter((x) => x.id !== id), ...(s.from === "calendar" ? { skips: [...new Set([...g.skips, id])].slice(-60) } : {}) });
  return s;
}
export async function putSit(g: Goal, s: Sit) {
  await patch(g.id, { sits: [...g.sits.filter((x) => x.id !== s.id), s].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-SITS), skips: g.skips.filter((x) => x !== s.id) });
}
/** He did it, and nothing told me. */
export async function markDay(g: Goal, d: string): Promise<Sit> {
  const s: Sit = { id: `you:${d}`, at: new Date(laAt(d, 12)).toISOString(), min: g.rhythm?.minutes ?? g.plan?.minutes ?? 0, from: "you" };
  await putSit(g, s);
  return s;
}
