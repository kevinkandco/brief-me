/**
 * Rewrite a brief so a voice reads it the way a person would say it.
 * Money, times, dates, ordinals, symbols and abbreviations become spoken words before
 * the text goes to ElevenLabs (which also normalizes, as a second pass).
 */
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORD: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };

export function words(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (n < 0) return `minus ${words(-n)}`;
  n = Math.floor(n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${words(n % 100)}` : ""}`;
  for (const [v, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]] as const) {
    if (n >= v) return `${words(Math.floor(n / v))} ${name}${n % v ? ` ${words(n % v)}` : ""}`;
  }
  return String(n);
}

export function ordinal(n: number): string {
  const w = words(n);
  const parts = w.split(/([ -])/);
  const last = parts.pop()!;
  const o = ORD[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return parts.join("") + o;
}

const MONTHS: Record<string, string> = {
  jan: "January", feb: "February", mar: "March", apr: "April", may: "May", jun: "June", jul: "July",
  aug: "August", sep: "September", sept: "September", oct: "October", nov: "November", dec: "December",
};
const MONTH_RE = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?";
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m: string) => MONTHS[m.toLowerCase().replace(/\.$/, "").slice(0, m.toLowerCase().startsWith("sept") ? 4 : 3)] ?? m;
const DAYS: Record<string, string> = { mon: "Monday", tue: "Tuesday", tues: "Tuesday", wed: "Wednesday", thu: "Thursday", thur: "Thursday", thurs: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

function money(whole: string, cents?: string, suffix?: string) {
  const n = Number(whole.replace(/,/g, ""));
  const big = suffix ? { k: "thousand", m: "million", b: "billion" }[suffix.toLowerCase()] : undefined;
  if (big) return `${words(n)}${cents ? ` point ${cents.split("").map((d) => ONES[+d]).join(" ")}` : ""} ${big} dollars`;
  const c = cents ? Number(cents.padEnd(2, "0")) : 0;
  return `${words(n)} ${n === 1 ? "dollar" : "dollars"}${c ? ` and ${words(c)} ${c === 1 ? "cent" : "cents"}` : ""}`;
}

function clock(h: string, m: string | undefined, ap: string | undefined) {
  const hh = Number(h), mm = m ? Number(m) : 0;
  const mins = mm === 0 ? "" : mm < 10 ? ` oh ${words(mm)}` : ` ${words(mm)}`;
  const suffix = ap ? ` ${ap.replace(/\./g, "").toLowerCase().startsWith("a") ? "A M" : "P M"}` : mm === 0 ? " o'clock" : "";
  return `${words(hh)}${mins}${suffix}`;
}

export function speakable(input: string): string {
  let s = ` ${input} `;

  // Markdown and symbols that get read aloud literally.
  s = s.replace(/\*\*|__|`|#+\s/g, "").replace(/https?:\/\/\S+/g, "");
  s = s.replace(/\s→\s/g, " to ").replace(/\s&\s/g, " and ").replace(/\s\+\s/g, " plus ").replace(/\s[–—]\s/g, ", ");

  // ISO dates: 2026-12-03 → December third, 2026
  s = s.replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (_, y, m, d) => `${FULL[+m - 1]} ${ordinal(+d)}, ${words(Math.floor(+y / 100))} ${words(+y % 100)}`);
  // Numeric dates: 12/28 or 12/28/2026
  s = s.replace(/\b(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?:\/(20)?(\d\d))?\b/g, (_, m, d) =>
    `${FULL[+m - 1]} ${ordinal(+d)}`);
  // Month day: Dec 28, December 1st, Jan 31
  s = s.replace(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(20\\d\\d))?`, "gi"), (_, m, d, y) =>
    `${monthName(m)} ${ordinal(+d)}${y ? `, ${words(Math.floor(+y / 100))} ${words(+y % 100)}` : ""}`);
  // Day month: 28 Dec
  s = s.replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\b`, "gi"), (_, d, m) => `${monthName(m)} ${ordinal(+d)}`);
  // Weekday abbreviations: Tue → Tuesday
  s = s.replace(/\b(Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)\.?(?=[\s,])/g, (m) => DAYS[m.toLowerCase().replace(/\.$/, "")] ?? m);

  // Money: $423.84, $1,200, $2.5M
  s = s.replace(/\$\s?(\d[\d,]*)(?:\.(\d{1,2}))?([kKmMbB](?![a-z]))?/g, (_, w, c, k) => money(w, c, k));
  // Percent
  s = s.replace(/(\d+(?:\.\d+)?)\s?%/g, (_, n) => `${n.includes(".") ? n.replace(".", " point ") : words(+n)} percent`);

  // Times: 8:30 PM, 9:30, 7 PM, 7pm, 10–11am
  s = s.replace(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s?([AaPp]\.?[Mm])(?![a-z])/g, (_, h, m, ap) => clock(h, m, ap));
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => clock(h, m, undefined));

  // Ordinals: 1st, 22nd, 3rd
  s = s.replace(/\b(\d+)(st|nd|rd|th)\b/g, (_, n) => ordinal(+n));
  // Counts and references: #577 → number 577, x4 → four times, 3x → three times
  s = s.replace(/#(\d+)/g, (_, n) => `number ${words(+n)}`);
  s = s.replace(/\bx(\d+)\b/g, (_, n) => `${words(+n)} times`).replace(/\b(\d+)x\b/g, (_, n) => `${words(+n)} times`);
  // Years on their own: 2026 → twenty twenty-six
  s = s.replace(/\b(19|20)(\d\d)\b/g, (_, a, b) => `${words(+a)} ${+b === 0 ? "hundred" : +b < 10 ? `oh ${words(+b)}` : words(+b)}`);
  // Decimals, then plain numbers with commas.
  s = s.replace(/\b(\d+)\.(\d+)\b/g, (_, a, b) => `${words(+a)} point ${b.split("").map((d: string) => ONES[+d]).join(" ")}`);
  s = s.replace(/\b\d{1,3}(?:,\d{3})+\b|\b\d+\b/g, (n) => words(Number(n.replace(/,/g, ""))));

  // Abbreviations a voice stumbles on.
  s = s.replace(/\bPRs\b/g, "pull requests").replace(/\bPR\b/g, "pull request").replace(/\bLLC\b/g, "L L C")
    .replace(/\bWA\b/g, "Washington").replace(/\bFYI\b/gi, "for your information").replace(/\bvs\.?\s/g, "versus ")
    .replace(/\be\.g\.\s?/g, "for example, ").replace(/\bi\.e\.\s?/g, "that is, ").replace(/\betc\.?/g, "and so on");
  // Slashes between words read as "slash": Founders/Hospitality → Founders and Hospitality
  s = s.replace(/([A-Za-z])\/([A-Za-z])/g, "$1 and $2");
  // Parentheses become pauses.
  s = s.replace(/\s*\(([^)]*)\)/g, ", $1,").replace(/,\s*,/g, ",").replace(/,\s*\./g, ".");

  s = s.replace(/\s+/g, " ").trim();
  return s.replace(/(^|[.!?]\s+)([a-z])/g, (_, a, b) => a + b.toUpperCase());
}
