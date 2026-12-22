/**
 * An email's words, whole. Anything that reads mail (the live sorter, the judge, the reply writer, the item
 * panel) goes through here, so a question near the bottom of a long email is never lost on the way.
 * Pure functions, no network.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
export const decode = (s: string) => s.replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m));

export function htmlToText(html: string) {
  return decode(
    html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  );
}

/** Cut to n characters and say so, so whoever reads it knows there was more. */
export const clipWhole = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[Cut here for length. The message goes on for ${s.length - n} more characters.]` : s);

const ATTRIBUTION = /^On .{4,200} wrote:$/;
/** Mail programs wrap that line in plain text, often in the middle of the address. */
const WRAPPED = /^(On [^\n>]{4,120})\n([^\n>]{0,120}>? ?wrote:)[ \t]*$/gm;
const FORWARDED = /^-{2,}\s*Original Message/i;
/** A quoted run longer than this is history, not a question being answered line by line. */
const QUOTE_RUN = 12;

/**
 * Drop quoted earlier replies so the message reads cleanly. When someone answered between the quoted
 * lines, their answers stay, with the lines they were answering.
 */
export function tidy(text: string, max = 40_000) {
  // Some senders put a literal "\n" in their plain text (Amazon Pharmacy, Dec 14); read it as a line break.
  const lines = text.replace(/\r/g, "").replace(/\\n/g, "\n").replace(WRAPPED, "$1$2").split("\n");
  const cut = lines.findIndex((l) => ATTRIBUTION.test(l.trim()) || FORWARDED.test(l.trim()) || /^>/.test(l));
  let kept = lines;
  if (cut > 0) {
    const rest = lines.slice(cut);
    const firstQuote = rest.findIndex((l) => /^>/.test(l));
    const answered = !FORWARDED.test(rest[0].trim()) && firstQuote >= 0 && rest.slice(firstQuote).some((l) => l.trim() && !/^>/.test(l));
    kept = lines.slice(0, cut);
    if (answered) {
      for (let i = 0; i < rest.length; ) {
        if (!/^>/.test(rest[i])) { kept.push(rest[i++]); continue; }
        let j = i;
        while (j < rest.length && /^>/.test(rest[j])) j++;
        kept.push(...(j - i > QUOTE_RUN ? ["> [earlier message]"] : rest.slice(i, j)));
        i = j;
      }
    }
  }
  return clipWhole(kept.map((l) => l.replace(/[ \t]+/g, " ").trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim(), max);
}

/** A message's words from its two parts. Some senders put only a stub in the plain part ("View this email in your browser"). */
export function messageText(plain: string, html: string) {
  const p = tidy(plain);
  if (!html || p.length > 300) return p;
  const h = tidy(htmlToText(html));
  return h.length > p.length * 3 ? h : p || h;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** How many days ahead the calendar has to be read to cover every date the text names (two weeks at least, 90 at most). */
export function daysAhead(text: string, now = new Date()): number {
  let far = 14;
  const add = (mo: number, d: number) => {
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return;
    let t = Date.UTC(now.getUTCFullYear(), mo, d);
    if (t < now.getTime() - 60 * 864e5) t = Date.UTC(now.getUTCFullYear() + 1, mo, d);
    const n = Math.ceil((t - now.getTime()) / 864e5) + 2;
    if (n > far && n <= 90) far = n;
  };
  for (const m of text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi)) add(MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]));
  for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi)) add(MONTHS.indexOf(m[2].toLowerCase()), Number(m[1]));
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)) add(Number(m[1]) - 1, Number(m[2]));
  return far;
}
