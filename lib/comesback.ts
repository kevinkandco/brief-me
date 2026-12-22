import { laAt } from "./notewhen";
import { firstName, whatYouSent } from "./waiting";

/**
 * When something Kevin is waiting on comes back (Paper "Waiting comes back on its own (Dec 22)", Pa24).
 * Pure and client-safe. Every waiting item has one date. Brief Me picks it from what kind of thing it is and says
 * why; a deadline counts back so there's time to chase it; what Kevin says always wins. The state rides on the
 * loop as context.check, so nothing new is needed in the database. lib/checkback.ts reads and writes it.
 */

export type WaitKind = "sales" | "money" | "favor" | "other";
export type Check = {
  /** When it comes back. */
  at: string;
  kind: WaitKind;
  /** Working days between follow-ups. null = Kevin picked one date. */
  every: number | null;
  /** Kevin's own words or tap. Never overwritten by a guess. */
  by: "me" | "you";
  /** The clock runs from here: the last thing Kevin sent, or when this started. */
  from: string;
  /** Follow-ups sent so far, oldest first. */
  sent: string[];
  /** When this plan was made or last restarted. */
  set_at: string;
  /** An answer is needed by then. */
  deadline?: string | null;
  /** Where the deadline came from, word for word. */
  quote?: string | null;
  /** The one interrupt a deadline gets went out. */
  pinged_at?: string | null;
  /** The follow-up for this round is in draft_text. */
  wrote_at?: string | null;
  write_tries?: number;
  /** The message was read for a deadline and its kind (lib/checkback.ts readPlan). */
  read?: boolean;
  /** They wrote back since Kevin last sent something, so his next message isn't a follow-up. */
  answered?: boolean;
  /** Moved off a day that already had several coming back. */
  spread?: boolean;
};

export const MAX_TRIES = 3;
export const EVERY: Record<WaitKind, number> = { sales: 3, money: 2, favor: 4, other: 5 };
/** Early enough to be in the morning brief. */
const MORNING = 6;
const TZ = "America/Los_Angeles";
const DAY = 86_400_000;

// ---------- days ----------

export const ymd = (t: number | string | Date) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
const noon = (day: string) => Date.parse(`${day}T12:00:00Z`);
export const plusDays = (day: string, n: number) => new Date(noon(day) + n * DAY).toISOString().slice(0, 10);
const dow = (day: string) => new Date(noon(day)).getUTCDay();
const morning = (day: string) => laAt(day, MORNING);

const nth = (y: number, m: number, wd: number, n: number) => {
  const first = dow(`${y}-${String(m).padStart(2, "0")}-01`);
  return `${y}-${String(m).padStart(2, "0")}-${String(1 + ((wd - first + 7) % 7) + (n - 1) * 7).padStart(2, "0")}`;
};
const observed = (day: string) => (dow(day) === 6 ? plusDays(day, -1) : dow(day) === 0 ? plusDays(day, 1) : day);
const cache = new Map<number, Set<string>>();
/** US holidays when most offices are closed, on the day they're observed. */
function holidays(y: number): Set<string> {
  let s = cache.get(y);
  if (!s) {
    const thanks = nth(y, 11, 4, 4);
    const may31 = `${y}-05-31`;
    s = new Set([
      observed(`${y}-01-01`), nth(y, 1, 1, 3), nth(y, 2, 1, 3), plusDays(may31, -((dow(may31) + 6) % 7)), observed(`${y}-06-19`), observed(`${y}-07-04`),
      nth(y, 9, 1, 1), thanks, plusDays(thanks, 1), observed(`${y}-12-25`), observed(`${y + 1}-01-01`),
    ]);
    cache.set(y, s);
  }
  return s;
}
export const isWorkday = (day: string) => dow(day) !== 0 && dow(day) !== 6 && !holidays(Number(day.slice(0, 4))).has(day);
export function addWorkdays(day: string, n: number): string {
  const step = n < 0 ? -1 : 1;
  let left = Math.abs(n), d = day;
  while (left > 0) { d = plusDays(d, step); if (isWorkday(d)) left--; }
  return d;
}
const onWorkday = (day: string) => (isWorkday(day) ? day : addWorkdays(day, 1));
/** Dec 24 to Jan 1: nothing without a deadline comes back then. */
const inHolidayWeek = (day: string) => day.slice(5) >= "12-24" || day.slice(5) === "01-01";
const afterHolidays = (day: string) => addWorkdays(`${Number(day.slice(0, 4)) + (day.slice(5) >= "12" ? 1 : 0)}-01-01`, 1);

// ---------- words ----------

const fmt = (t: number | string | Date, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString("en-US", { ...o, timeZone: TZ });
/** "Today", "Tomorrow", "Mon, Dec 28". */
export function dayLabel(t: number | string | Date, now = Date.now()): string {
  const d = ymd(t), today = ymd(now);
  if (d === today) return "Today";
  if (d === plusDays(today, 1)) return "Tomorrow";
  return fmt(t, { weekday: "short", month: "short", day: "numeric" });
}
const shortDay = (t: number | string | Date) => fmt(t, { weekday: "short", month: "short", day: "numeric" });
const timeLabel = (t: number | string | Date) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
/** "Wed, Dec 30, 5 PM". */
export const deadlineLabel = (t: number | string | Date) => `${shortDay(t)}, ${timeLabel(t)}`;
const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const num = (n: number) => NUM[n] ?? String(n);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// ---------- picking the date ----------

const SALES = /\b(proposal|pilot|contract|pricing|quote|sow|scope of work|retainer|demo|prospect|client|customer|deal|partnership|sponsor(ship)?|consulting|engagement|invest(or|ment)s?|term sheet)\b/i;
const MONEY = /\$\s?\d|\b(invoice|payment|refund|reimburse(ment)?|payroll|wire|bill|billing|bounced|overdue|past due|owed|deposit|charge|tax(es)?)\b/i;
const FAVOR = /\b(intro|introduction|introduce|connect (me|you|us)|refer(ral|ence)?|favor|recommendation|advice|feedback|coffee|catch up)\b/i;
/** A first guess from the words alone, until the message itself is read. */
export function kindFrom(text: string, category?: string | null): WaitKind {
  if (/^(sales|money|favor|other)$/.test(category ?? "")) return category as WaitKind;
  if (category === "bills" || MONEY.test(text)) return "money";
  if (FAVOR.test(text)) return "favor";
  if (category === "customer" || category === "investors" || SALES.test(text)) return "sales";
  return "other";
}

/** Two working days before the deadline, then one, then that morning: the first that's still ahead. */
function countBack(deadline: number, after: number): number | null {
  const d = ymd(deadline);
  const last = isWorkday(d) ? d : addWorkdays(d, -1);
  const steps = [morning(addWorkdays(last, -2)), morning(addWorkdays(last, -1)), morning(d)];
  return steps.find((t) => t > after && t < deadline) ?? (deadline > after ? deadline : null);
}

/** The next time this comes back, given the clock's start. Always ahead of now. */
export function nextAt(c: Pick<Check, "every" | "kind" | "deadline" | "from" | "by">, now = Date.now()): number {
  if (c.deadline) {
    const t = countBack(Date.parse(c.deadline), Math.max(now, Date.parse(c.from)));
    if (t) return t;
  }
  let day = addWorkdays(ymd(c.from), c.every ?? EVERY[c.kind]);
  if (c.by === "me" && c.kind === "other" && inHolidayWeek(day)) day = afterHolidays(day);
  const t = morning(day);
  return t > now ? t : morning(addWorkdays(ymd(now), 1));
}

/** 2 PM on the working day before a deadline: still time to do something else about it. */
export function pingAt(deadline: string): number {
  const d = ymd(deadline);
  return laAt(addWorkdays(isWorkday(d) ? d : addWorkdays(d, -1), isWorkday(d) ? -1 : 0), 14);
}

/** A fresh plan for something that just started waiting. */
export function firstCheck(o: { from: number; now?: number; kind: WaitKind; deadline?: string | null; quote?: string | null; every?: number | null; by?: "me" | "you" }): Check {
  const now = o.now ?? Date.now();
  const deadline = o.deadline && Date.parse(o.deadline) > now ? o.deadline : null;
  const c: Check = { at: "", kind: o.kind, every: o.every ?? EVERY[o.kind], by: o.by ?? "me", from: new Date(o.from).toISOString(), sent: [], set_at: new Date(now).toISOString(), deadline, quote: deadline ? o.quote ?? null : null };
  c.at = new Date(nextAt(c, now)).toISOString();
  return c;
}

/** Kevin sent something: the clock starts over. followUp = it was chasing an earlier message. */
export function restarted(c: Check, o: { at: number; followUp: boolean; now?: number }): Check {
  const now = o.now ?? Date.now();
  const n: Check = { ...c, from: new Date(o.at).toISOString(), set_at: new Date(now).toISOString(), sent: o.followUp ? [...c.sent, new Date(o.at).toISOString()].slice(-10) : [], wrote_at: null, write_tries: 0, spread: false };
  // One picked date is used up once he's followed up. After that it's the usual gap for this kind.
  if (n.every === null) { n.every = EVERY[n.kind]; n.by = "me"; }
  if (n.deadline && Date.parse(n.deadline) <= now) { n.deadline = null; n.quote = null; n.pinged_at = null; }
  n.at = new Date(nextAt(n, now)).toISOString();
  return n;
}

// ---------- what Kevin says ----------

export type Said = { every: number } | { at: string } | { deadline: string } | { deadline: null } | { never: true };
const WD = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const word = (s: string) => { const i = NUM.indexOf(s); return i > 0 ? i : s === "a" || s === "an" ? 1 : s === "couple" ? 2 : s === "few" ? 3 : Number(s); };
const N = "(\\d{1,2}|an?|one|two|three|four|five|six|seven|eight|nine|ten|(?:a )?couple(?: of)?|(?:a )?few)";
const count = (s: string) => word(s.replace(/^a (?=couple|few)/, "").replace(/ of$/, ""));

/** The day named in the words, as YYYY-MM-DD. */
function dayIn(t: string, today: string): string | null {
  let m: RegExpMatchArray | null;
  if (/\bafter (the )?(holidays?|new year'?s?|break)\b/.test(t)) return afterHolidays(today.slice(5) >= "06" ? today : `${Number(today.slice(0, 4)) - 1}-12-31`);
  if (/\bday after tomorrow\b/.test(t)) return plusDays(today, 2);
  if (/\btomorrow\b/.test(t)) return plusDays(today, 1);
  if (/\b(today|tonight|now)\b/.test(t)) return today;
  if ((m = t.match(new RegExp(`\\bin ${N} (working |business )?(day|week|month)s?\\b`)))) {
    const n = count(m[1]);
    return m[3] === "day" ? (m[2] ? addWorkdays(today, n) : plusDays(today, n)) : plusDays(today, m[3] === "week" ? n * 7 : n * 30);
  }
  if ((m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?\b/)) || (m = t.match(/\b(\d{1,2})\/(\d{1,2})\b/))) {
    const mo = /\d/.test(m[1]) ? Number(m[1]) : MON.indexOf(m[1].slice(0, 3)) + 1, d = Number(m[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const y = Number(today.slice(0, 4));
    const day = (yr: number) => `${yr}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const real = (x: string) => new Date(noon(x)).toISOString().slice(0, 10) === x;
    const pick = day(y) >= today ? day(y) : day(y + 1);
    return real(pick) ? pick : null;
  }
  if ((m = t.match(/\b(next |this )?(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rs|rsday|urday)?\b/))) {
    const off = (WD.indexOf(m[2]) - dow(today) + 7) % 7 || 7;
    // "next Tuesday" said on a Sunday to Tuesday still means the coming week's one.
    const nextWeek = m[1] === "next " && dow(today) !== 0 && dow(today) + off < 7;
    return plusDays(today, off + (nextWeek ? 7 : 0));
  }
  if (/\bnext week\b/.test(t)) return plusDays(today, ((8 - dow(today)) % 7) || 7);
  if (/\bend of (the |this )?week\b/.test(t)) return plusDays(today, (5 - dow(today) + 7) % 7);
  if (/\bend of (the |this )?month\b/.test(t)) return new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  if (/\bnext month\b/.test(t)) return onWorkday(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10));
  return null;
}

/** "5pm", "at noon", "by 3:30": the hour named, or null. */
function timeIn(t: string): [number, number] | null {
  if (/\bnoon\b/.test(t)) return [12, 0];
  const m = t.match(/\b(\d{1,2})(?::(\d{2}))?\s?(am|pm|a\.m\.|p\.m\.)(?!\w)/) ?? t.match(/\bat (\d{1,2})(?::(\d{2}))?()\b/);
  if (!m) return null;
  let h = Number(m[1]);
  if (h > 23) return null;
  if (/^p/.test(m[3]) && h < 12) h += 12;
  else if (/^a/.test(m[3]) && h === 12) h = 0;
  else if (!m[3] && h >= 1 && h <= 7) h += 12;
  return [h, Number(m[2] ?? 0)];
}

/** "every 2 days until Dana answers", "weekly", "next Tuesday", "I need this by Friday 5pm", "never". */
export function parseSaid(text: string, now = Date.now()): Said | null {
  const t = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (/\bno deadline\b/.test(t)) return { deadline: null };
  if (/^(never|no|don'?t|let it go|forget (it|about it))\b|\bno (answer|reply) needed\b|\bnever\b/.test(t)) return { never: true };
  const today = ymd(now);
  let m: RegExpMatchArray | null;
  if (/\b(every|each) other day\b/.test(t)) return { every: 2 };
  if ((m = t.match(new RegExp(`\\b(?:every|each) ${N}(?:(?:-|–| to | or )(\\d{1,2}))? (?:working |business )?(day|week)s?\\b`)))) {
    const n = count(m[1]);
    if (n >= 1 && n <= 60) return { every: Math.min(60, m[3] === "week" ? n * 5 : n) };
  }
  if (/\b(daily|every ?day|each day)\b/.test(t)) return { every: 1 };
  if (/\b(biweekly|every other week|fortnightly)\b/.test(t)) return { every: 10 };
  if (/\b(weekly|once a week|every week|each week)\b/.test(t)) return { every: 5 };
  if (/\b(monthly|every month)\b/.test(t)) return { every: 21 };
  const day = dayIn(t, today);
  if (/\b(by|before|deadline|due|no later than)\b/.test(t) && (day || timeIn(t))) {
    const [h, mi] = timeIn(t) ?? [17, 0];
    const at = laAt(day ?? today, h, mi);
    return at > now ? { deadline: new Date(at).toISOString() } : null;
  }
  if (!day) return null;
  const hm = timeIn(t);
  const at = hm ? laAt(day, hm[0], hm[1]) : day === today ? now : morning(day);
  return at >= now ? { at: new Date(at).toISOString() } : null;
}

/** YYYY-MM-DD from a date field: that morning, or right now for today. */
export const pickedAt = (day: string, now = Date.now()) => new Date(day <= ymd(now) ? now : morning(day)).toISOString();
export const deadlineAt = (day: string, h = 17, m = 0) => new Date(laAt(day, h, m)).toISOString();

/** Kevin changed the plan. Follow-ups already sent still count, unless he asks for a new rhythm after three. */
export function changed(c: Check, s: Exclude<Said, { never: true }>, now = Date.now()): Check {
  const n: Check = { ...c, by: "you", set_at: new Date(now).toISOString(), wrote_at: null, write_tries: 0, spread: false };
  if (n.sent.length >= MAX_TRIES) n.sent = n.sent.slice(-(MAX_TRIES - 1));
  if ("deadline" in s) {
    n.deadline = s.deadline; n.quote = null; n.pinged_at = null;
    if (!n.every) n.every = EVERY[n.kind];
    if (!s.deadline) n.by = "me";
    n.at = new Date(nextAt(n, now)).toISOString();
  } else if ("every" in s) {
    n.every = s.every;
    n.at = new Date(nextAt({ ...n, deadline: null }, now)).toISOString();
    if (n.deadline && Date.parse(n.at) > Date.parse(n.deadline)) n.at = new Date(nextAt(n, now)).toISOString();
  } else {
    n.every = null; n.at = s.at;
  }
  return n;
}

// ---------- what the screens show ----------

/** One waiting item's plan in words. Built on the server (lib/today.ts toRow), shown everywhere. */
export type Wait = {
  at: string; every: number | null; by: "me" | "you"; kind: WaitKind;
  who: string;
  /** What it's about, without "Hear back from". */
  what: string;
  /** "Tomorrow", "Mon, Dec 28". */
  day: string;
  /** "Tomorrow morning". */
  big: string;
  why: string;
  /** "You sent it Friday." */
  sentLine: string | null;
  sentDay: string | null;
  quietDays: number;
  back: boolean;
  /** Three follow-ups and nothing: Kevin decides. */
  stuck: boolean;
  tries: string[];
  /** Dates of the follow-ups still to come. */
  next: string[];
  /** If he sends the follow-up today, when it comes back after that. */
  after: string;
  /** If he waits longer after three tries. */
  longer: { at: string; day: string };
  deadline: { at: string; label: string; quote: string | null; ping: string | null; past: boolean } | null;
};

type LoopLike = { kind: string; status: string; title: string; summary?: string | null; category?: string | null; counterparty: string | null; source: string | null; first_seen_at: string | Date; context?: unknown };
type Ctx = { check?: Check; handoff?: unknown; sent_at?: string; your_part?: string };

const isAgent = (l: { source: string | null; counterparty: string | null }) => l.source === "claude" || l.source === "codex" || /^(Claude|Codex):/.test(l.counterparty ?? "");
/** Only people get a date here: agents say when they're done, and hand-offs keep their own (lib/delegate.ts). */
export const hasDate = (l: LoopLike) => l.kind === "they_owe" && (l.status === "open" || l.status === "waiting") && !isAgent(l) && !(l.context as Ctx | null)?.handoff;

export function checkOf(l: LoopLike, now = Date.now()): Check {
  const c = (l.context as Ctx | null) ?? {};
  if (c.check?.at) return c.check;
  const from = Date.parse(c.sent_at ?? "") || new Date(l.first_seen_at).getTime();
  return firstCheck({ from, now, kind: kindFrom(`${c.your_part ?? ""} ${l.title} ${l.summary ?? ""}`, l.category) });
}

/** "Hear back from Ivailo: the Tribute Labs intro" is about "The Tribute Labs intro". */
export function aboutWhat(l: { title: string; counterparty: string | null; context?: unknown }): string {
  const c = (l.context as Ctx | null) ?? {};
  const m = l.title.match(/^(?:Hear back from|Waiting on) [^:]+:\s*(.+)$/);
  const t = (m?.[1] ?? (c.your_part ? whatYouSent(c.your_part, l.counterparty) : l.title)).trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function whyLine(c: Check, now: number): string {
  if (c.deadline) {
    const left = Math.max(0, workdaysBetween(ymd(c.at), ymd(c.deadline)));
    const lead = `You need an answer by ${shortDay(c.deadline)}.`;
    if (Date.parse(c.deadline) <= now) return `You needed an answer by ${shortDay(c.deadline)}.`;
    if (c.every === null && c.by === "you") return `${lead} You picked this date.`;
    return left ? `${lead} This leaves ${num(left)} ${left === 1 ? "day" : "days"} to chase it.` : lead;
  }
  if (c.by === "you") return c.every ? `You asked for ${everyWords(c.every)}.` : "You picked this date.";
  if (c.spread) return "It's been a while, so I'm bringing it back to check.";
  if (c.kind === "sales") return `A sales conversation, so ${everyWords(c.every ?? 3)}.`;
  if (c.kind === "money") return "It's money, so I check sooner.";
  if (c.kind === "favor") return `A favor, so I give it ${num(c.every ?? 4)} working days.`;
  if (Date.parse(c.at) - Date.parse(c.from) > 7.5 * DAY && ymd(c.at).slice(5) < "01-08" && ymd(c.from).slice(5) > "12-10") return "I don't see a deadline, so this waits until after the holidays.";
  return "I don't see a deadline, so I give it a week.";
}
export const everyWords = (n: number) => (n === 1 ? "every working day" : n === 5 ? "once a week" : n % 5 === 0 ? `every ${num(n / 5)} weeks` : `every ${n} working days`);
function workdaysBetween(a: string, b: string): number {
  let n = 0;
  for (let d = a; d < b && n < 99; ) { d = plusDays(d, 1); if (isWorkday(d)) n++; }
  return n;
}

export function waitOf(l: LoopLike, now = Date.now()): Wait | null {
  if (!hasDate(l)) return null;
  const ctx = (l.context as Ctx | null) ?? {};
  const c = checkOf(l, now);
  const who = firstName(l.counterparty);
  const at = Date.parse(c.at);
  const back = at <= now;
  const stuck = back && c.sent.length >= MAX_TRIES;
  const quietDays = Math.max(0, Math.round((noon(ymd(now)) - noon(ymd(c.from))) / DAY));
  const sentAt = ctx.sent_at ?? null;
  // The dates after this one, as if each follow-up goes out the day it comes back.
  const next: string[] = [];
  let sim = c, t = Math.max(at, now);
  for (let i = c.sent.length; i < MAX_TRIES; i++) {
    next.push(shortDay(t));
    sim = restarted(sim, { at: t + 3 * 3600_000, followUp: true, now: t + 3 * 3600_000 });
    t = Date.parse(sim.at);
    if (c.deadline && t >= Date.parse(c.deadline)) break;
  }
  const longerAt = morning(addWorkdays(ymd(now), 10));
  const ping = c.deadline ? pingAt(c.deadline) : null;
  return {
    at: c.at, every: c.every, by: c.by, kind: c.kind, who, what: aboutWhat(l),
    day: back ? "Today" : dayLabel(at, now),
    big: back ? "Today" : dayLabel(at, now) === "Tomorrow" && at === morning(ymd(at)) ? "Tomorrow morning" : at === morning(ymd(at)) ? dayLabel(at, now) : `${dayLabel(at, now)}, ${timeLabel(at)}`,
    why: whyLine(c, now),
    sentLine: c.sent.length ? `You followed up ${sentWord(c.sent[c.sent.length - 1], now)}.` : sentAt ? `You sent it ${sentWord(sentAt, now)}.` : null,
    sentDay: sentAt ? shortDay(sentAt) : null,
    quietDays, back, stuck,
    tries: c.sent.map((s) => fmt(s, { month: "short", day: "numeric" })),
    next, after: dayLabel(restarted(c, { at: now, followUp: true, now }).at, now),
    longer: { at: new Date(longerAt).toISOString(), day: shortDay(longerAt) },
    deadline: c.deadline ? {
      at: c.deadline, label: deadlineLabel(c.deadline), quote: c.quote ?? null, past: Date.parse(c.deadline) <= now,
      ping: ping && ping > now && !c.pinged_at ? `${fmt(ping, { weekday: "short", month: "short", day: "numeric" })}, ${timeLabel(ping)}` : null,
    } : null,
  };
}
/** "today", "yesterday", "Friday", "Dec 9". */
function sentWord(t: string, now: number): string {
  const n = Math.round((noon(ymd(now)) - noon(ymd(t))) / DAY);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : n < 7 ? fmt(t, { weekday: "long" }) : fmt(t, { month: "short", day: "numeric" });
}
export const quietWords = (n: number) => (n <= 0 ? "Quiet since today" : `Quiet ${n} ${n === 1 ? "day" : "days"}`);

/** "The Tribute Labs intro" after a colon is "the Tribute Labs intro". */
export const midSentence = (t: string) => (/^(The|A|An|Your|My|This)\s/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
/** What it's called once it's back in Needs you. */
export function backTitle(w: Wait): string {
  if (w.stuck) return `${w.who[0].toUpperCase()}${w.who.slice(1)} hasn't answered three follow-ups`;
  return `Follow up with ${w.who}: ${midSentence(w.what)}`;
}
export const stuckLine = (w: Wait) => `${w.sentDay ? `You sent it ${w.sentDay.replace(/^\w+, /, "")}, then` : "You"} followed up on ${list(w.tries.slice(-MAX_TRIES))}. What do you want to do?`;
export const quietPlan = (w: Wait) => (w.next.length ? `${w.next.length === 1 ? "A follow-up" : "Follow-ups"} on ${list(w.next)}. I write each one, you send it. After ${num(MAX_TRIES)} I ask what you want to do.` : "I'll ask what you want to do.");
/** The title to show right now: a waiting item that has come back reads as a follow-up. */
export function titleNow(l: LoopLike): string {
  const w = waitOf(l);
  return w?.back ? backTitle(w) : l.title;
}
