import { addWorkdays, isWorkday, plusDays, ymd } from "./comesback";
import { laAt } from "./notewhen";

/**
 * When Claude's work comes back to Kevin (Paper "When Claude's work comes back (Dec 26)", Pa2F).
 * Kevin (Dec 26): "sometimes I might want that back whenever it's done. Sometimes by a certain date. And sometimes
 * I might want to check in on how it's coming along." So every hand-off carries one of these, guessed from his words:
 * in the next brief, the working morning before he needs it, or the moment it's done; and, for long work, an outline
 * he OKs first. Pure and client-safe. It rides on the dispatch as plan.back, so nothing new is needed in the database.
 * lib/backwork.ts reads and writes it.
 */

export type Back = {
  /** next = his next brief. date = held until `at`, even when it's done early. moment = an alert when it's done. */
  mode: "next" | "date" | "moment";
  /** When he sees the finished work (mode date only). */
  at: string | null;
  /** The day he needs it himself, YYYY-MM-DD, and the words that said so. */
  need_by?: string | null;
  quote?: string | null;
  /** Who picked it. Kevin's own pick is never overwritten by a guess. */
  by: "me" | "you";
  /** Claude stops at an outline and waits for his OK. */
  outline: boolean;
  /** What the round this rides on makes. */
  stage: "outline" | "full";
  /** Set once he said the outline looks right ("you"), or he didn't get to it and Claude went ahead ("late"). */
  ok?: "you" | "late" | null;
  /** He tapped Read it now on a result that was being held. */
  released?: string | null;
  /** The one alert for work that's stuck with a date coming up. */
  pinged?: string | null;
};

export type BackGuess = { need_by?: string | null; quote?: string | null; outline?: boolean };
export type BackPick = { mode: "next" | "moment" } | { mode: "date"; day?: string } | { outline: boolean };

const MORNING = 6;
/** Late enough that the evening is his, early enough that Claude is done by morning. */
const NIGHT = 21;
const PING = 14;
const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** A real day from today on, within four months. Anything else is no date at all. */
export function cleanDay(d: unknown, now = Date.now()): string | null {
  if (typeof d !== "string" || !DAY_RE.test(d)) return null;
  const t = Date.parse(`${d}T12:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) return null;
  const today = ymd(now);
  return d >= today && d <= plusDays(today, 120) ? d : null;
}

/** The working morning before he needs it, when there still is one. */
export function morningBefore(needBy: string, now = Date.now()): string | null {
  const t = laAt(addWorkdays(needBy, -1), MORNING);
  return t > now ? new Date(t).toISOString() : null;
}

/** The first guess, from a date in his words (or the item's own) and how long the work is. */
export function firstBack(g: BackGuess, now = Date.now()): Back {
  const need = cleanDay(g.need_by, now);
  const at = need ? morningBefore(need, now) : null;
  const b: Back = { mode: at ? "date" : "next", at, need_by: need, quote: need ? g.quote ?? null : null, by: "me", outline: !!g.outline, stage: "full" };
  // Needed today or tomorrow: there's no time to wait for an OK.
  // Nor when he'd have to answer it within hours: that would only be Claude going ahead by itself.
  const go = goAt(b);
  if (need && (!at || (go !== null && go < now + 12 * 3600_000))) b.outline = false;
  return staged(b);
}
/** A plan that hasn't started yet makes the outline first when that's on. */
const staged = (b: Back): Back => ({ ...b, stage: b.outline ? "outline" : "full" });

/** Kevin changed the ask: a new date in it counts, but his own picks stay unless the new words name a day. */
export function reguess(prev: Back | null | undefined, g: BackGuess, now = Date.now()): Back {
  const fresh = firstBack(g, now);
  if (!prev) return fresh;
  if (prev.by === "you") return !fresh.need_by || fresh.need_by === prev.need_by ? prev : { ...fresh, outline: prev.outline, stage: prev.stage };
  return fresh.need_by || !prev.need_by ? fresh : staged({ ...prev, outline: fresh.outline });
}

/** A tap in the Change menu. Null when the day can't be used. */
export function picked(b: Back, p: BackPick, now = Date.now()): Back | null {
  if ("outline" in p) return staged({ ...b, outline: p.outline });
  if (p.mode !== "date") return { ...b, mode: p.mode, at: null, by: "you" };
  if (p.day) {
    const day = cleanDay(p.day, now);
    if (!day || day === ymd(now)) return null;
    return { ...b, mode: "date", at: new Date(laAt(day, MORNING)).toISOString(), by: "you" };
  }
  const at = b.need_by ? morningBefore(b.need_by, now) : null;
  return at ? { ...b, mode: "date", at, by: "you" } : null;
}

/** 9 PM the night before he's due to see it: Claude goes ahead from its own outline. Null = it waits for him. */
export function goAt(b: Back): number | null {
  return b.outline && b.mode === "date" && b.at ? laAt(plusDays(ymd(b.at), -1), NIGHT) : null;
}

/** Held: finished, but it isn't time yet. A question, a failure or an outline is never held. */
export function heldUntil(b: Back | null | undefined, now = Date.now()): string | null {
  return b && b.stage === "full" && b.mode === "date" && b.at && !b.released && Date.parse(b.at) > now ? b.at : null;
}

/** Stuck work with a date gets one alert, from this time on: 2 PM the working day before he's due to see it. Null = no date, no alert. */
export function riskAt(b: Back | null | undefined): number | null {
  if (!b) return null;
  const day = b.mode === "date" && b.at ? ymd(b.at) : b.need_by ?? null;
  return day ? laAt(addWorkdays(day, -1), PING) : null;
}

/** What a reply's round carries over. An outline sent back is an outline again; after that he's in it, so it comes straight back. */
export function nextRound(b: Back | null | undefined, stuck = false): Back | null {
  if (!b) return null;
  // He only answered a question: the work he asked for is still coming, on the day he asked for.
  if (stuck) return { ...b, released: null, pinged: null, ok: null };
  if (b.stage === "outline") return { ...b, pinged: null, ok: null };
  return { ...b, mode: b.mode === "moment" ? "moment" : "next", at: null, outline: false, stage: "full", released: null, pinged: null, ok: null };
}
/** The round that writes the rest, from the outline. */
export const afterOutline = (b: Back, ok: "you" | "late"): Back => ({ ...b, stage: "full", ok, pinged: null });

export const isQuestion = (userPart: string | null | undefined) => /^\s*Question:/i.test(userPart ?? "");

// ---------- words ----------

/** "today", "tomorrow", "Thursday", or "Monday, Jan 4" once it's a week off. */
export function dayWords(t: string | number | Date, now = Date.now()): string {
  const d = typeof t === "string" && DAY_RE.test(t) ? t : ymd(t);
  const today = ymd(now);
  if (d === today) return "today";
  if (d === plusDays(today, 1)) return "tomorrow";
  const at = new Date(`${d}T12:00:00Z`);
  const wd = at.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return d <= plusDays(today, 6) ? wd : `${wd}, ${at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Wednesday morning", "tomorrow morning", "Monday, Jan 4". */
export const morningWords = (iso: string, now = Date.now()) => { const d = dayWords(iso, now); return d.includes(",") ? d : d === "today" ? "this morning" : `${d} morning`; };
export const nightWords = (t: number, now = Date.now()) => { const d = dayWords(t, now); return d === "today" ? "tonight" : d.includes(",") ? `the night of ${d}` : `${d} night`; };

/** Working days between seeing it and needing it. */
function spare(b: Back): number {
  if (!b.at || !b.need_by) return 0;
  let n = 0;
  for (let d = ymd(b.at); d < b.need_by && n < 30; d = plusDays(d, 1)) if (isWorkday(d)) n++;
  return n;
}
const NUM = ["no", "a", "two", "three", "four", "five"];

/** The "Back to you" block: one or two lines, each with a reason. */
export function backLines(b: Back, now = Date.now()): { head: string; sub: string }[] {
  const out: { head: string; sub: string }[] = [];
  const need = b.need_by && b.need_by >= ymd(now) ? b.need_by : null;
  if (b.outline) {
    const go = goAt(b);
    out.push({ head: "Outline in your next brief", sub: go && go > now ? `Claude waits for your OK, until ${nightWords(go, now)}.` : "Claude waits for your OK." });
  }
  const full = b.outline ? "Full version " : "";
  if (b.mode === "moment") out.push({ head: cap(`${full}the moment it's done`), sub: "Sends you an alert." });
  else if (b.mode === "date" && b.at) {
    const n = spare(b);
    const why = need && need > ymd(b.at) ? `You need it ${dayWords(need, now)}.${n > 0 ? ` This leaves ${NUM[n] ?? n} ${n === 1 ? "day" : "days"} to send it back.` : ""}`
      : need && need <= ymd(b.at) ? `You need it ${dayWords(need, now)}, so this is ${need === ymd(b.at) ? "that morning" : "after that"}.`
        : b.by === "you" ? "You picked this." : "";
    out.push({ head: cap(`${full}${morningWords(b.at, now)}`), sub: why || "It waits until then, even if it's done early." });
  } else if (b.outline) out.push({ head: "Full version in the brief after your OK", sub: need ? `You need it ${dayWords(need, now)}.` : "No date on this one." });
  else if (need && need <= plusDays(ymd(now), 1)) out.push({ head: "As soon as it's done", sub: `You need it ${dayWords(need, now)}.` });
  else out.push({ head: "In your next brief", sub: need ? `You need it ${dayWords(need, now)}.` : "No date on this one." });
  return out;
}

/** One sentence for toasts and rows while Claude works: "You'll see it Wednesday morning." */
export function backSentence(b: Back | null | undefined, now = Date.now()): string {
  if (!b) return "The result comes back in your next brief.";
  if (b.stage === "outline") return "You'll see the outline in your next brief.";
  if (b.mode === "moment") return "You'll get an alert when it's done.";
  if (heldUntil(b, now)) return `You'll have it ${morningWords(b.at!, now)}.`;
  if (b.need_by && b.need_by >= ymd(now)) return `You need it ${dayWords(b.need_by, now)}, so you'll see it as soon as it's done.`;
  return "It's in your next brief.";
}

/** Under the outline itself: what happens if he doesn't get to it. */
export function outlineLine(b: Back, now = Date.now()): string {
  const go = goAt(b);
  if (!go || go <= now) return "Claude waits for your OK before it writes the rest.";
  return `If you don't get to this by ${nightWords(go, now)}, Claude writes it from this outline. You'll have it ${morningWords(b.at!, now)} either way.`;
}
/** The same, short, for a list row. */
export function outlineRow(b: Back, now = Date.now()): string {
  const go = goAt(b);
  return go && go > now ? `If you don't get to it by ${nightWords(go, now)}, Claude goes ahead.` : "Claude waits for your OK before it writes the rest.";
}
/** Under a finished one: how it was written, and whether there's time to send it back. */
export function doneRow(b: Back, now = Date.now()): string | null {
  const how = b.ok === "you" ? "Claude wrote it from the outline you approved." : b.ok === "late" ? "You didn't get to the outline, so Claude wrote it from its own." : "";
  const today = ymd(now);
  let n = 0;
  if (b.need_by) for (let d = today; d < b.need_by && n < 30; d = plusDays(d, 1)) if (isWorkday(d)) n++;
  const room = b.need_by && n > 0 ? `If you want changes, there's still ${n === 1 ? "a day" : `${NUM[n] ?? n} days`} for another round.` : "";
  return [how, room].filter(Boolean).join(" ") || null;
}
/** "Thursday" for the Due tag, while it's still ahead. */
export const dueWord = (b: Back | null | undefined, now = Date.now()) => (b?.need_by && b.need_by >= ymd(now) ? dayWords(b.need_by, now) : null);

/** What the row is called once it's back: "OK the outline for the Q4 report", "Read the Q4 report". Null = keep the item's own title. */
export function backTitle(b: Back | null | undefined, thing: string | null | undefined, userPart?: string | null, category?: string | null): string | null {
  const t = thing?.trim().replace(/[.\s]+$/, "");
  if (!b || !t || isQuestion(userPart)) return null;
  return b.stage === "outline" ? `OK the outline for ${t}` : `${category === "code_fix" ? "Check" : "Read"} ${t}`;
}
