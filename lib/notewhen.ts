/**
 * When a note from Focus or Away comes back (Paper "Note something in Focus + Away (Dec 14)", Pb1K).
 * Pure and client-safe: the guard guesses as you save, from your words and today's calendar, and offers a few
 * other times under "When". The check-in still files the note in your task tool; this only says when Brief Me
 * shows it to you again (Start here, or Rest of today for a set time).
 */

export type NoteWhen = {
  key: string;
  /** Pill label under "When". */
  pill: string;
  /** "Noted. Back …" */
  line: string;
  /** When it comes back. null = your next brief. */
  at: string | null;
  /** "Do it in this block": add it to this Focus instead. */
  block?: boolean;
};
export type NoteMeeting = { start: number; title: string; people: string[] };

const TZ = "America/Los_Angeles";
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "").replace(/ (AM|PM)$/, "");
const ymd = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
/** Pacific wall time on a given Pacific day, as epoch ms (DST-safe). */
export function laAt(day: string, h: number, m = 0): number {
  const guess = Date.parse(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
  const shown = new Date(guess).toLocaleString("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const [md, hm] = shown.split(", ");
  const [mo, d, y] = md.split("/");
  const asUtc = Date.parse(`${y}-${mo}-${d}T${hm}:00Z`);
  return guess + (guess - asUtc);
}
const dayPlus = (now: number, n: number) => ymd(laAt(ymd(now), 12) + n * 86_400_000);
const hourNow = (now: number) => Number(new Date(now).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }));
const dow = (now: number) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Date(now).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ }));
const iso = (ms: number) => new Date(ms).toISOString();

/** "before 6", "by 5:30pm", "at 3" → today's (or the next) wall time. */
function said(text: string, now: number): { kind: "before" | "at"; t: number; shown: string } | null {
  const m = text.match(/\b(before|by|at|around)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/i);
  if (!m) return null;
  let h = Number(m[2]);
  const min = Number(m[3] ?? 0);
  if (h > 23 || min > 59) return null;
  const ap = m[4]?.toLowerCase().replace(/\./g, "");
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  // No am/pm: the next time that clock reading comes round, preferring afternoon for 1-7.
  if (!ap && h >= 1 && h <= 7) h += 12;
  else if (!ap && h < 12 && laAt(ymd(now), h, min) <= now && laAt(ymd(now), h + 12, min) > now) h += 12;
  let t = laAt(ymd(now), h, min);
  if (t <= now) t = laAt(dayPlus(now, 1), h, min);
  const shown = `${m[2]}${m[3] ? `:${m[3]}` : ""}${ap ? ` ${ap.toUpperCase()}` : ""}`;
  return { kind: /^(before|by)$/i.test(m[1]) ? "before" : "at", t, shown };
}

/** First name of someone on an upcoming meeting today who is named in the note. */
function personMeeting(text: string, now: number, meetings: NoteMeeting[]): { name: string; start: number } | null {
  const words = new Set(text.toLowerCase().match(/[a-z']+/g) ?? []);
  const today = ymd(now);
  for (const mt of [...meetings].sort((a, b) => a.start - b.start)) {
    if (mt.start <= now || ymd(mt.start) !== today) continue;
    const fromTitle = mt.title.match(/\bwith\s+([A-Z][\w'-]+)/)?.[1];
    const names = [...mt.people, fromTitle ?? ""].map((p) => p.split(/[\s@]/)[0]).filter((p) => p.length >= 3);
    const hit = names.find((n) => words.has(n.toLowerCase()));
    if (hit) return { name: hit[0].toUpperCase() + hit.slice(1), start: mt.start };
  }
  return null;
}

/** The best guess first, then the other choices for "When". */
export function noteWhens(text: string, o: { now: number; mode: string; until: number | null; evening: boolean; meetings: NoteMeeting[] }): NoteWhen[] {
  const { now } = o;
  const focus = o.mode === "focus";
  const out: NoteWhen[] = [];
  const t = text.toLowerCase();
  const tomorrow: NoteWhen = { key: "tomorrow", pill: "Tomorrow", line: "Back tomorrow morning.", at: iso(laAt(dayPlus(now, 1), 9)) };
  const late = hourNow(now) >= 18;
  const tonight: NoteWhen = { key: "tonight", pill: "Tonight", line: late ? "Back in an hour." : "Back tonight at 7.", at: iso(late ? now + 3600_000 : laAt(ymd(now), 19)) };
  const satOff = ((6 - dow(now)) + 7) % 7;
  const weekend: NoteWhen = { key: "weekend", pill: "This weekend", line: satOff === 0 ? "Back this weekend." : "Back Saturday morning.", at: iso(laAt(dayPlus(now, satOff || (hourNow(now) < 10 ? 0 : 1)), 10)) };
  const next: NoteWhen = focus && o.until
    ? { key: "next", pill: "When Focus ends", line: `Back when Focus ends at ${clock(o.until)}.`, at: iso(o.until) }
    : o.until && !o.evening
      ? { key: "next", pill: "Next brief", line: `Back in your ${clock(o.until)} brief.`, at: iso(o.until) }
      : { key: "next", pill: "Next brief", line: "Back in your next brief.", at: null };

  const s = said(text, now);
  const who = personMeeting(text, now, o.meetings);
  if (s) {
    const at = s.kind === "before" ? Math.max(now + 5 * 60_000, s.t - 45 * 60_000) : Math.max(now + 5 * 60_000, s.t - 10 * 60_000);
    out.push({ key: "said", pill: `${s.kind === "before" ? "Before" : "At"} ${s.shown}`, line: s.kind === "before" ? `Back at ${clock(at)}, before ${s.shown}.` : `Back at ${clock(at)}.`, at: iso(at) });
  } else if (/\btomorrow\b/.test(t)) out.push(tomorrow);
  else if (/\btonight\b/.test(t)) out.push(tonight);
  else if (/\b(weekend|saturday|sunday)\b/.test(t)) out.push(weekend);
  if (who) {
    const at = Math.max(now + 5 * 60_000, who.start - 30 * 60_000);
    out.push({ key: "person", pill: `Before ${who.name} at ${clock(who.start)}`, line: `Back before your ${clock(who.start)} with ${who.name}.`, at: iso(at) });
  }
  // Nothing in the words: Focus brings it back when Focus ends, an evening away waits for the morning.
  const evening = !focus && o.evening;
  for (const w of evening ? [tomorrow, next, weekend, tonight] : [next, tomorrow]) if (!out.some((x) => x.key === w.key)) out.push(w);
  if (focus) out.push({ key: "block", pill: "Do it in this block", line: "Added to this block.", at: null, block: true });
  return out.slice(0, 5);
}
