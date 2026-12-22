/**
 * The reason behind a call, in the words shown after "Brought to you:", "Kept out:" or "Not sure:"
 * (Paper "Why triage made each call (Dec 22)", Pa1Z). Safe to import from the browser.
 */

const LEADS = new Set(["a", "an", "the", "it's", "it", "this", "that", "there's", "there", "these", "you", "you've", "you're", "your", "they", "nothing", "no", "she", "he", "we", "their", "his", "her",
  "newsletter", "newsletters", "routine", "automated", "promotion", "promotional", "promo", "receipt", "generic", "cold", "bulk", "unsolicited", "product", "podcast", "marketing",
  "statement", "statements", "duplicate", "someone", "sender", "mail", "and", "sign-in", "password", "social"]);
const VERBS: Record<string, string> = { has: "have", does: "do", "doesn't": "don't", is: "are", "isn't": "aren't", was: "were", "hasn't": "haven't", wants: "want", needs: "need", treats: "treat", said: "said", asked: "asked", set: "set" };

/** Older reasons talk about Kevin to someone else. This one is read by Kevin, so it says "you". */
const toYou = (s: string) => s
  .replace(/\bKevin's\b/g, "your")
  .replace(/\bKevin (\S+?)(?=[\s,.;]|$)/g, (_, v: string) => `you ${VERBS[v.toLowerCase()] ?? v}`)
  .replace(/\bKevin\b/g, "you");

/** Ready to follow a label and a colon: no rule prefix, no jargon, and no stray capital after the colon. */
export function reasonLine(why: string | null | undefined, after = true): string | null {
  let s = (why ?? "").trim();
  if (!s) return null;
  s = toYou(s.replace(/^Rule:\s*(?:[^:]{1,60}:\s*)?/i, "").replace(/,?\s*(?:and\s+)?counted in Handled(?=\.|$)/i, "")).trim();
  const first = s.split(/\s/)[0].replace(/[.,]$/, "").toLowerCase();
  if (after && LEADS.has(first)) s = s[0].toLowerCase() + s.slice(1);
  if (!after) s = s[0].toUpperCase() + s.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** The sorter was down for this one, so there's no reason to give: say that instead. */
export const UNSORTED = "I couldn't sort this one, so I'm showing it to you.";
export const isUnsorted = (why: string | null | undefined) => why === UNSORTED || /couldn't sort this one automatically/.test(why ?? "");
