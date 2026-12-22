/**
 * Why something is back in triage, in the words shown after "Back:" (Paper "Why it's back in triage (Dec 22)", Pa27).
 * Null when it never left, or when the reason isn't known: then triage leaves the line out.
 */

const TZ = "America/Los_Angeles";
const DAY = 86400_000;

const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const weekday = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
const date = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
const time = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const hour = (d: Date) => Number(d.toLocaleTimeString("en-US", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).slice(0, 2));

/** "today", "yesterday", "Friday", then "Dec 3". */
function day(d: Date, now: Date): string {
  if (dayKey(d) === dayKey(now)) return "today";
  const back = Math.round((Date.parse(dayKey(now)) - Date.parse(dayKey(d))) / DAY);
  return back === 1 ? "yesterday" : back > 1 && back < 7 ? weekday(d) : date(d);
}
const on = (d: Date, now: Date) => { const w = day(d, now); return w === "today" || w === "yesterday" ? w : `on ${w}`; };
/** "today at 2:04 PM", "on Friday at 2:04 PM". */
const stamp = (d: Date, now: Date) => `${on(d, now)} at ${time(d)}`;
/** Where Kevin moved it to: "this morning", "yesterday", "Friday". */
const spot = (d: Date, now: Date) => {
  const w = day(d, now);
  return w !== "today" ? w : hour(d) < 12 ? "this morning" : hour(d) < 17 ? "this afternoon" : "this evening";
};

/** A reason written when it was held can say "tomorrow", which is wrong by the time it's back. */
const RELATIVE = /\b(today|tonight|tomorrow|yesterday|this (morning|afternoon|evening|week)|next|later|now)\b/i;

export type BackFrom = {
  status: string;
  snooze_until: Date | string | null;
  context: { change?: string; change_at?: string; claude_question?: boolean; resurface?: { at?: string; reason?: string } } | null;
  /** When Kevin last pushed it to later. */
  snoozed_at?: Date | string | null;
};

export function backLine(it: BackFrom, now = new Date()): string | null {
  const c = it.context;
  if (it.status === "snoozed") {
    const until = it.snooze_until ? new Date(it.snooze_until) : null;
    if (!until || until > now) return null;
    // Held by the judge unless Kevin moved it himself since: then the two times differ.
    const held = c?.resurface?.at ? new Date(c.resurface.at) : null;
    if (held && Math.abs(held.getTime() - until.getTime()) < 60_000) {
      const why = c?.resurface?.reason?.trim();
      return `I held it until ${day(until, now)} at ${time(until)}.${why && !RELATIVE.test(why) ? ` ${why.replace(/[.\s]*$/, "")}.` : ""}`;
    }
    if (!it.snoozed_at) return null;
    const made = new Date(it.snoozed_at);
    const said = on(made, now);
    return `${said === "today" ? "earlier today" : said} you moved it to ${spot(until, now)}.`;
  }
  if (it.status !== "open" || !c?.change || !c.change_at) return null;
  const at = new Date(c.change_at);
  if (Number.isNaN(at.getTime())) return null;
  const change = c.change.trim();
  if (/^You took it back from /.test(change)) return `you took it back from ${change.slice(22)} ${stamp(at, now)}.`;
  if (/ wrote (back|again)$/.test(change)) return `${change} ${stamp(at, now)}.`;
  if (/^Claude Code finished: /.test(change)) return c.claude_question ? `Claude Code asked you something ${stamp(at, now)}.` : `Claude Code finished ${stamp(at, now)}. It needs your OK.`;
  if (/^Your scheduled email to .* didn't send/.test(change)) return `y${change.slice(1)}`;
  return null;
}
