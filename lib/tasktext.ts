/**
 * Words into tasks, and days into words. Pure and client-safe: the ask box shows what it understood as you type,
 * and the server uses the same rules. Days are "YYYY-MM-DD" in Pacific time.
 */

const TZ = "America/Los_Angeles";
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export const todayYmd = (now = Date.now()) => new Date(now).toLocaleDateString("en-CA", { timeZone: TZ });
export const plusDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const dowOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
export const isWeekend = (ymd: string) => [0, 6].includes(dowOf(ymd));
const fmt = (ymd: string, o: Intl.DateTimeFormatOptions) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
export const shortDate = (ymd: string) => fmt(ymd, { month: "short", day: "numeric" });
export const weekdayShort = (ymd: string) => fmt(ymd, { weekday: "short" });

/** "today", "tomorrow", "Thursday", "Jan 14". */
export function dayLabel(ymd: string | null, today = todayYmd()): string {
  if (!ymd) return "No day";
  const n = daysBetween(today, ymd);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return fmt(ymd, { weekday: "long" });
  return shortDate(ymd);
}
/** The same word inside a sentence: "moved to tomorrow", "moved to Thursday". */
export const dayInLine = (ymd: string | null, today?: string) => { const l = dayLabel(ymd, today); return /^(Today|Tomorrow|Yesterday|No day)$/.test(l) ? l.toLowerCase() : l; };
export const len = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
/** The Monday after this week. */
export const nextMonday = (today = todayYmd()) => plusDays(today, ((8 - dowOf(today)) % 7) || 7);

// ---- Repeats ---------------------------------------------------------------------------------------

export type Rule = { kind: "days"; days: number[]; every: number } | { kind: "month"; date: number } | { kind: "daily"; every: number };
const DAY_RE = "(?:sun|mon|tue|tues|wed|weds|wednes|thu|thur|thurs|fri|sat|satur)(?:day)?s?";
const dayNum = (w: string) => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(w.toLowerCase().slice(0, 3));

/** "every Wednesday", "every weekday", "every 2 weeks on Mon", "every month on the 3rd", "every day". */
export function parseRepeat(text: string | null | undefined): Rule | null {
  const s = (text ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/\b(weekdays?|every work ?day)\b/.test(s)) return { kind: "days", days: [1, 2, 3, 4, 5], every: 1 };
  const month = s.match(/\b(?:every month|monthly)(?:\s+on)?(?:\s+the)?(?:\s+(\d{1,2})(?:st|nd|rd|th)?)?/);
  if (month) return { kind: "month", date: Math.min(31, Math.max(1, Number(month[1] ?? 1))) };
  const named = [...s.matchAll(new RegExp(`\\b(${DAY_RE})\\b`, "g"))].map((m) => dayNum(m[1])).filter((n) => n >= 0);
  const every = /\b(every other|every 2 weeks|biweekly|every two weeks)\b/.test(s) ? 2 : Number(s.match(/\bevery (\d+) weeks?\b/)?.[1] ?? 1);
  if (named.length) return { kind: "days", days: [...new Set(named)].sort(), every };
  const nDays = s.match(/\bevery (\d+) days?\b/);
  if (nDays) return { kind: "daily", every: Math.max(1, Number(nDays[1])) };
  if (/\b(every day|daily|every other day)\b/.test(s)) return { kind: "daily", every: /other/.test(s) ? 2 : 1 };
  if (/\b(every week|weekly)\b/.test(s) || every > 1) return { kind: "days", days: [], every };
  return null;
}

/** The first time it comes round after a day. */
export function nextOccurrence(rule: Rule, after: string): string {
  if (rule.kind === "daily") return plusDays(after, rule.every);
  if (rule.kind === "month") {
    const [y, m] = after.split("-").map(Number);
    for (let i = 0; i < 3; i++) {
      const last = new Date(Date.UTC(y, m + i, 0)).getUTCDate();
      const d = new Date(Date.UTC(y, m - 1 + i, Math.min(rule.date, last))).toISOString().slice(0, 10);
      if (d > after) return d;
    }
    return plusDays(after, 30);
  }
  const days = rule.days.length ? rule.days : [dowOf(after)];
  for (let i = 1; i <= 7; i++) {
    const d = plusDays(after, i);
    // Every other week: when the week turns over, skip the weeks in between.
    if (days.includes(dowOf(d))) return rule.every > 1 && dowOf(d) <= dowOf(after) ? plusDays(d, 7 * (rule.every - 1)) : d;
  }
  return plusDays(after, 7);
}

// ---- What you typed --------------------------------------------------------------------------------

export type Parsed = {
  title: string; day: string | null; minutes: number | null; repeats: string | null; area: string | null;
  /** You named a day, a length or a repeat, so Enter adds it rather than asking. */
  sure: boolean;
};
const QUESTION = /^\s*(what|who|whom|whose|when|where|why|how|which|did|does|do i|do we|is|are|am|was|were|can|could|should|would|will|has|have|catch me|show|tell|find|summari[sz]e|draft|reply|anything|any )\b/i;
const MOVE = /^\s*(move|reschedule|cancel|push|shift)\b/i;

export function parseTask(text: string, areas: string[] = [], now = Date.now()): Parsed | null {
  if (/^\s*ideas?\s*:/i.test(text)) return null;
  let s = ` ${text.trim().replace(/\s+/g, " ")} `;
  if (s.trim().length < 3 || /\?\s*$/.test(s) || QUESTION.test(s) || MOVE.test(s)) return null;
  const today = todayYmd(now);
  let day: string | null = null, minutes: number | null = null, repeats: string | null = null, area: string | null = null;
  const take = (re: RegExp) => { const m = s.match(re); if (m) s = s.replace(m[0], " "); return m; };

  s = s.replace(/^\s*(?:please\s+)?(?:remind me to|remind me about|remind me|i need to|i have to|i should|don'?t let me forget to|remember to|add(?: a)? task(?: to)?:?|todo:|to-do:|note:)\s+/i, " ");

  // Length: "for 15 min", "1h 30m", "1.5 hours", "half an hour".
  const L = take(/\s(?:for )?(?:about )?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)(?:\s*(\d{1,2})\s*(?:m|min|mins|minutes)?)?(?=[\s,.])/i);
  if (L) minutes = Math.round(Number(L[1]) * 60) + Number(L[2] ?? 0);
  else {
    const M = take(/\s(?:for )?(?:about )?(\d{1,3})\s*(?:m|min|mins|minute|minutes)(?=[\s,.])/i);
    if (M) minutes = Number(M[1]);
    else if (take(/\s(?:for )?half an hour(?=[\s,.])/i)) minutes = 30;
    else if (take(/\s(?:for )?an hour(?=[\s,.])/i)) minutes = 60;
  }
  if (minutes !== null) minutes = Math.min(600, Math.max(5, minutes));

  const R = take(new RegExp(`\\s(every (?:other |two |\\d+ )?(?:day|days|weekday|weekdays|week|weeks|month)(?: on (?:the )?(?:${DAY_RE}|\\d{1,2}(?:st|nd|rd|th)?))?|every (?:other )?${DAY_RE}(?:(?:,| and|, and) ${DAY_RE})*|daily|weekly|monthly)(?=[\\s,.])`, "i"));
  if (R) repeats = R[1].toLowerCase().replace(new RegExp(`\\b${DAY_RE}\\b`, "gi"), (d) => DAYS[dayNum(d)]).replace(/^daily$/, "every day").replace(/^weekly$/, "every week").replace(/^monthly$/, "every month");

  if (take(/\s(?:on |by )?today(?=[\s,.])/i)) day = today;
  else if (take(/\s(?:on |by )?(?:tomorrow|tmrw|tmr)(?=[\s,.])/i)) day = plusDays(today, 1);
  else if (take(/\snext week(?=[\s,.])/i)) day = nextMonday(today);
  else if (take(/\s(?:some ?day|no day|whenever)(?=[\s,.])/i)) day = null;
  else {
    // "sat" and "sun" are words too, so they only count after on, by, this or next.
    const D = take(new RegExp(`\\s(?:(?:on|by|this) )?(next )?(${DAY_RE.replace("(?:day)?s?", "day")}|mon|tues?|weds?|thur?s?|fri)(?=[\\s,.])`, "i")) ?? take(/\s(?:on|by|this) ()?(sat|sun)(?=[\s,.])/i) ?? take(/\s(next )(sat|sun)(?=[\s,.])/i);
    if (D) {
      day = plusDays(today, ((dayNum(D[2]) - dowOf(today) + 7) % 7) || 7);
      if (D[1] && day < nextMonday(today)) day = plusDays(day, 7);
    }
    if (!day) {
      const M = take(/\s(?:on |by )?(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?=[\s,.])/i) ?? null;
      if (M) {
        const y = Number(today.slice(0, 4)), mo = MONTHS.indexOf(M[1].toLowerCase().slice(0, 3)) + 1;
        const d = (yy: number) => `${yy}-${String(mo).padStart(2, "0")}-${String(Number(M[2])).padStart(2, "0")}`;
        day = d(y) < today ? d(y + 1) : d(y);
        if (Number.isNaN(Date.parse(day)) || new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) !== day) day = null;
      }
    }
  }
  const H = take(/\s#([\w-]+)(?=[\s,.])/);
  if (H) area = areas.find((a) => a.toLowerCase().replace(/\W/g, "") === H[1].toLowerCase().replace(/\W/g, "")) ?? H[1];
  area ??= areas.find((a) => a.length > 3 && new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(s)) ?? null;
  if (repeats && !day) { const r = parseRepeat(repeats); if (r) day = nextOccurrence(r, plusDays(today, -1)); }

  const title = s.trim().replace(/^[,.:\s-]+|[,.\s]+$/g, "").replace(/\s+(on|by|for|at)$/i, "").replace(/\s+,/g, ",").replace(/^\w/, (c) => c.toUpperCase());
  if (title.length < 2) return null;
  return { title: title.slice(0, 200), day, minutes, repeats, area, sure: !!(day || minutes || repeats) };
}
