/**
 * Once Kevin has replied, the item is about the other person: "Send Ashutosh Kelsey's name and email"
 * becomes "Hear back from Ashutosh: Kelsey's name and email for the option exercise". Reading the old
 * to-do under Waiting on others made it sound like he still owed it.
 */
const TZ = "America/Los_Angeles";
const VERB = /^(send|reply to|respond to|tell|answer|email|write|message|get back to|follow up with|confirm with|share with|forward)\s+/i;

export const firstName = (who: string | null | undefined) =>
  (who ?? "").replace(/^(Claude|Codex): /, "").replace(/<[^>]*>/g, "").replace(/\(.*?\)/g, "").trim().split(/\s+/)[0] || "them";

/** What Kevin's part was, without the verb and the person: "Kelsey's name and email for the option exercise". */
export function whatYouSent(yourPart: string, who: string | null | undefined): string {
  const first = firstName(who);
  let t = yourPart.trim().replace(/\.$/, "").replace(VERB, "");
  t = t.replace(new RegExp(`^${first.replace(/[^\w]/g, "")}(?:'s)?\\b\\s*(?:about|on|with)?\\s*`, "i"), "");
  return t || yourPart;
}

export function waitingTitle(yourPart: string, who: string | null | undefined): string {
  return `Hear back from ${firstName(who)}: ${whatYouSent(yourPart, who)}`;
}

/** "last night", "this morning", "yesterday afternoon", "Monday". */
export function whenSaid(iso: string | Date, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: TZ });
  const h = Number(d.toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  const part = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
  const y = new Date(now.getTime() - 86_400_000);
  if (day(d) === day(now)) return h < 5 ? "overnight" : `this ${part}`;
  if (day(d) === day(y)) return h >= 17 ? "last night" : `yesterday ${part}`;
  return d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
}

/** One spoken line for a they_owe loop. */
export function waitingSpoken(l: { title: string; counterparty: string | null; context?: { sent_at?: string; your_part?: string } | null }): string {
  const c = l.context ?? {};
  const first = firstName(l.counterparty);
  if (c.sent_at) {
    const what = whatYouSent(c.your_part ?? l.title.replace(/^Hear back from [^:]+:\s*/, ""), l.counterparty);
    return `${first} to get back to you on ${what.toLowerCase().startsWith(first.toLowerCase()) ? what : lowerFirst(what)}, which you sent ${whenSaid(c.sent_at)}`;
  }
  return "";
}
const lowerFirst = (t: string) => (/^[A-Z][a-z]/.test(t) && !/^[A-Z][a-z]+'s\b/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
