/**
 * Later (snooze) choices for triage. Pure, so the browser can show exact times in Kevin's own time zone
 * and send the resolved time to the server. Defaults are set in Settings (profiles.later_defaults).
 */

export type LaterDefaults = {
  /** "Later today" = now plus this many hours. */
  later_hours: number;
  /** HH:MM, 24h. */
  evening: string;
  morning: string;
  weekend: string;
  next_week: string;
};

export const LATER_DEFAULTS: LaterDefaults = { later_hours: 3, evening: "19:00", morning: "09:00", weekend: "10:00", next_week: "09:00" };

export function laterDefaults(v: Partial<LaterDefaults> | null | undefined): LaterDefaults {
  const d = { ...LATER_DEFAULTS, ...(v ?? {}) };
  const hhmm = (s: string, f: string) => (/^\d{2}:\d{2}$/.test(s) ? s : f);
  return {
    later_hours: Math.min(12, Math.max(1, Math.round(Number(d.later_hours) || 3))),
    evening: hhmm(d.evening, LATER_DEFAULTS.evening),
    morning: hhmm(d.morning, LATER_DEFAULTS.morning),
    weekend: hhmm(d.weekend, LATER_DEFAULTS.weekend),
    next_week: hhmm(d.next_week, LATER_DEFAULTS.next_week),
  };
}

function at(base: Date, days: number, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  d.setHours(h, m, 0, 0);
  return d;
}

export type LaterOption = { key: string; label: string; at: Date };

/** The named choices, in menu order, resolved against `now` in the local time zone. */
export function laterOptions(d: LaterDefaults, now = new Date()): LaterOption[] {
  const out: LaterOption[] = [];
  const soon = new Date(now.getTime() + d.later_hours * 3600_000);
  const evening = at(now, 0, d.evening);
  // "Later today" only while it still lands before the evening time; after that, the evening covers it.
  if (soon.getTime() < evening.getTime() - 30 * 60_000) out.push({ key: "later_today", label: "Later today", at: soon });
  if (evening.getTime() > now.getTime() + 30 * 60_000) out.push({ key: "evening", label: "This evening", at: evening });
  out.push({ key: "tomorrow", label: "Tomorrow", at: at(now, 1, d.morning) });
  const dow = now.getDay(); // 0 Sun .. 6 Sat
  if (dow >= 1 && dow <= 5) out.push({ key: "weekend", label: "This weekend", at: at(now, 6 - dow, d.weekend) });
  out.push({ key: "next_week", label: "Next week", at: at(now, ((8 - dow) % 7) || 7, d.next_week) });
  return out;
}

export function inHours(n: number, now = new Date()) {
  return new Date(now.getTime() + Math.max(1, n) * 3600_000);
}

/** N days from today at the morning time. */
export function inDays(n: number, d: LaterDefaults, now = new Date()) {
  return at(now, Math.max(1, n), d.morning);
}

/** "3:00 PM", "Wed 9:00 AM" or "Dec 14, 9:00 AM", whichever is clearest from today. */
export function whenLabel(t: Date, now = new Date()) {
  const time = t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const days = Math.round((at(t, 0, "00:00").getTime() - at(now, 0, "00:00").getTime()) / 86400_000);
  if (days === 0) return time;
  if (days > 0 && days < 7) return `${t.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
  return `${t.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}
