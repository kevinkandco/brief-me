/** Times for the ideas on home (lib/starthere, app/starthere). Safe in the browser: no database here. */
const TZ = "America/Los_Angeles";
const MIN = 60_000;
/** "Not now" on home: the ideas stay folded until this runs out. */
export const IDEAS_COOKIE = "bm_ideas";

/** "1:30 PM", "3 PM" */
export const at = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
/** "1:30–2 PM", "11:30 AM–12 PM" */
export const span = (a: number, b: number) => {
  const [x, y] = [at(a), at(b)];
  return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)}–${y}` : `${x}–${y}`;
};
/** "25 min", "1 hr", "1 hr 15 min" */
export const len = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`);

/** Today at "14:30" from a time field, in the app's time zone. */
export function todayAt(hhmm: string, now: number): number | null {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const [nh, nm] = new Date(now).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).split(":").map(Number);
  return Math.floor(now / MIN) * MIN + (h * 60 + m - (nh * 60 + nm)) * MIN;
}

export type Slot = { start: number; end: number };

/** Up to two times to offer besides Now: the start of each open stretch, and later in a long one. */
export function slotStarts(slots: Slot[], now: number): Slot[] {
  const out: Slot[] = [];
  for (const s of slots) {
    const start = Math.ceil(Math.max(s.start, now) / (5 * MIN)) * 5 * MIN;
    if (start - now >= 10 * MIN && s.end - start >= 15 * MIN) out.push({ start, end: s.end });
    const later = Math.ceil((start + 90 * MIN) / (30 * MIN)) * 30 * MIN;
    if (s.end - later >= 30 * MIN) out.push({ start: later, end: s.end });
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 2);
}
