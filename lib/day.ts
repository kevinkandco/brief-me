import { calendarWhileAway } from "./calendar";

/**
 * The shape of today for the brief's "Your day" strip: busy blocks, travel, and the open windows in
 * between, from the user's own calendar. Travel only shows when the calendar has it (a commute, flight,
 * drive or travel event); Brief Me never guesses one.
 */

const TZ = "America/Los_Angeles";
export type Block = { start: number; end: number; title: string; kind: "busy" | "travel" };
export type Window = { start: number; end: number };
export type DayShape = {
  from: number; to: number; now: number;
  blocks: Block[];
  windows: Window[];      // open stretches of 30+ minutes from now on
  current: Window | null; // the open window you're in right now
  nextBusy: Block | null; // the next meeting or event after now
  freeMin: number;        // open minutes left today
};

const TRAVEL = /\b(commute|travel|drive|driving|flight|fly|train|uber|lyft|transit|ferry)\b/i;
const ptDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const offset = (d: Date) => {
  // Pacific offset for that date, e.g. "-08:00".
  const s = d.toLocaleString("en-US", { timeZone: TZ, timeZoneName: "longOffset" });
  return s.match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-08:00";
};
const at = (d: Date, hhmm: string) => new Date(`${ptDate(d)}T${hhmm}:00${offset(d)}`).getTime();
export const hm = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "").replace(/ (AM|PM)$/, "");
/** A list time column, as in Paper: "1:00", "10:30", no AM/PM (the section or "Rest of today" says which). */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ (AM|PM)$/, "");
export const hmFull = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");

/** Today's shape, or null when there's no calendar or nothing worth drawing (evenings, empty days). */
export async function dayShape(now = new Date()): Promise<DayShape | null> {
  const t = now.getTime();
  const workStart = at(now, "08:00"), workEnd = at(now, "18:00");
  if (t > workEnd - 30 * 60_000) return null;
  const { events, source } = await calendarWhileAway(new Date(workStart), new Date(at(now, "20:00"))).catch(() => ({ events: [], source: "none" as const }));
  if (source !== "google") return null;
  // Events Kevin said don't block him (or hid) count as free time.
  const { eventMarks, markOf } = await import("./eventmarks");
  const marks = await eventMarks();
  const blocks: Block[] = events
    .filter((e) => !e.allDay && e.kind !== "place" && e.kind !== "ooo" && e.end)
    .filter((e) => !markOf(marks, e.title, e.start.getTime()))
    .map((e) => ({ start: e.start.getTime(), end: e.end!.getTime(), title: e.title, kind: TRAVEL.test(e.title) ? "travel" as const : "busy" as const }))
    .filter((b) => b.end > workStart && b.end - b.start < 6 * 3600_000)
    .sort((a, b) => a.start - b.start);
  if (!blocks.some((b) => b.kind === "busy" && b.end > t)) return null;
  const from = Math.min(workStart, blocks[0].start);
  const to = Math.max(workEnd, ...blocks.map((b) => b.end));
  // Open windows: gaps of 30+ minutes from now until the end of the workday.
  const windows: Window[] = [];
  let cursor = Math.max(t, from);
  for (const b of blocks) {
    if (b.end <= cursor) continue;
    if (b.start - cursor >= 30 * 60_000) windows.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (workEnd - cursor >= 30 * 60_000) windows.push({ start: cursor, end: workEnd });
  const current = windows.find((w) => w.start <= t + 60_000 && w.end > t) ?? null;
  const nextBusy = blocks.find((b) => b.kind === "busy" && b.start > t) ?? null;
  const freeMin = Math.round(windows.reduce((a, w) => a + (w.end - w.start), 0) / 60_000);
  return { from, to, now: t, blocks, windows, current, nextBusy, freeMin };
}

/** "4h 15m" */
export const dur = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ""}` : `${min}m`);

/** The run of back-to-back busy blocks starting at the next meeting: "11 to 3 · 4 meetings, back to back". */
export function busyRun(d: DayShape): { start: number; end: number; n: number } | null {
  const first = d.nextBusy ?? d.blocks.find((b) => b.kind === "busy" && b.end > d.now);
  if (!first) return null;
  let end = first.end, n = 1;
  for (const b of d.blocks) {
    if (b === first || b.kind !== "busy" || b.start < first.start) continue;
    if (b.start - end <= 15 * 60_000) { end = Math.max(end, b.end); n++; }
  }
  return { start: first.start, end, n };
}

/** Evenings: tomorrow's shape, for the "Tomorrow" strip (Paper: "On the go", G). Null without a calendar or meetings. */
export async function tomorrowShape(now = new Date()): Promise<DayShape | null> {
  const next = new Date(now.getTime() + 24 * 3600_000);
  return dayShape(new Date(at(next, "07:00")));
}
