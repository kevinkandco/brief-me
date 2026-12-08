/**
 * Where in the week a brief lands, in Pacific time. A Monday 5 AM brief is a weekend recap plus a
 * plan for the week; a Friday afternoon brief wraps the week and says what can wait till Monday;
 * a Saturday evening brief stays light. Used by the composer (lib/compose.ts), the greeting
 * (lib/framing.ts), the brief page, and the check-in's guidance (get_state / post_brief).
 */
export const TZ = "America/Los_Angeles";
export type Part = "early" | "morning" | "afternoon" | "evening" | "late";
export type MomentKey = "monday_morning" | "weekday" | "friday_wrap" | "weekend" | "sunday_evening";

export type Moment = {
  key: MomentKey;
  weekday: string; // "Monday"
  part: Part;
  /** Start of the stretch this brief looks back over, when it's a recap (weekend, or the work week). */
  recapFrom: Date | null;
  /** Short label for the brief page's eyebrow. */
  label: string;
  /** One line for the check-in on how to shape this brief. */
  guide: string;
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Pacific wall-clock parts for a moment. */
export function ptParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, dow };
}

/** The UTC instant for a Pacific wall-clock time `daysBack` days before `now`'s Pacific date. */
export function ptAt(now: Date, daysBack: number, hour: number) {
  const p = ptParts(now);
  const wallAsUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  const offset = wallAsUtc - Math.floor(now.getTime() / 60000) * 60000; // Pacific minus UTC, in ms
  return new Date(Date.UTC(p.y, p.m - 1, p.d - daysBack, hour) - offset);
}

export function partOf(h: number): Part {
  return h < 5 ? "late" : h < 12 ? (h < 7 ? "early" : "morning") : h < 17 ? "afternoon" : h < 22 ? "evening" : "late";
}

export function momentNow(now = new Date()): Moment {
  const { h, dow } = ptParts(now);
  const part = partOf(h);
  const weekday = DAYS[dow];
  // Monday before noon (and the small hours of Monday): the weekend just ended, the week is starting.
  if (dow === 1 && h < 12) {
    return { key: "monday_morning", weekday, part, recapFrom: ptAt(now, 3, 17), label: "Monday · weekend recap and your week",
      guide: "Monday morning: open with what happened over the weekend (since Friday 5 PM), then the week ahead: the few things to focus on this week, meetings that need prep, and deadlines. Chapters: Over the weekend, Top priorities, Your week ahead, Waiting on others, Handled." };
  }
  // Friday from noon: wrap the week, flag the weekend, and say plainly what can wait till Monday.
  if (dow === 5 && h >= 12) {
    return { key: "friday_wrap", weekday, part, recapFrom: ptAt(now, 4, 0), label: "Friday · week wrap",
      guide: "Friday afternoon/evening: what changed, then only what has to happen before the weekend, a short recap of the week (what got closed, by Kevin vs without him), a heads-up on anything this weekend, and what can wait till Monday (say it can wait). Chapters: What changed, Before the weekend, Your week, This weekend, Can wait till Monday." };
  }
  // Sunday evening: still the weekend, but a quiet look at the week ahead helps.
  if (dow === 0 && h >= 16) {
    return { key: "sunday_evening", weekday, part, recapFrom: null, label: "Sunday · a look at the week",
      guide: "Sunday evening: keep it short and calm. Only anything truly urgent, then a light preview of the week ahead (Monday's first meetings, big deadlines). Everything else can wait till Monday; say so. Chapters: Only if it can't wait, Your week ahead, Can wait till Monday." };
  }
  // Saturday, and Sunday until the evening: light.
  if (dow === 6 || dow === 0) {
    return { key: "weekend", weekday, part, recapFrom: null, label: `${weekday} · weekend, keeping it light`,
      guide: "Weekend: keep it light and under a minute. Only what truly can't wait (urgent, today), then one line on how much is waiting for Monday. No work-week detail, no long handled list. Chapters: Only if it can't wait, Can wait till Monday." };
  }
  return { key: "weekday", weekday, part, recapFrom: null, label: "Living brief",
    guide: "Weekday: lead with what changed since the last brief, then the top 3 priorities, then coming up, waiting on others, handled. Chapters: What changed, Top priorities, Coming up, Also on your list, Waiting on others, Handled." };
}

/** True when the moment says work can wait till Monday (Friday wrap and the weekend). */
export const waitsForMonday = (m: Moment) => m.key === "friday_wrap" || m.key === "weekend" || m.key === "sunday_evening";

/** Chapter keys, shared by the spoken brief, the audio player and the brief page's sections. */
export type ChapterKey = "changed" | "priorities" | "week" | "ahead" | "slipping" | "later" | "waiting" | "handled";
export type Chapter = { key: ChapterKey | string; title: string; start: number; frac?: number; at?: number };

const KEY_HINTS: [RegExp, ChapterKey][] = [
  [/wait till monday|can wait|also on/i, "later"],
  [/changed|away|over the weekend|since/i, "changed"],
  [/focus|priorit|before the weekend|can't wait|matters/i, "priorities"],
  [/slipping|left behind|stale/i, "slipping"],
  [/week/i, "week"],
  [/coming up|this weekend|today|calendar/i, "ahead"],
  [/waiting/i, "waiting"],
  [/handled|done|wrapped/i, "handled"],
];

/**
 * Chapters from a spoken brief written elsewhere (the check-in). Each chapter starts with a marker
 * line, "## Title", that is never read aloud. Returns the text without markers and the chapter marks.
 */
export function splitChapters(spoken: string): { text: string; chapters: Chapter[] } {
  const re = /(^|\n)\s*##\s+([^\n]+)\n/g;
  if (!re.test(spoken)) return { text: spoken, chapters: [] };
  re.lastIndex = 0;
  const pieces: { title: string; body: string }[] = [];
  let lastEnd = 0, lastTitle: string | null = null, lead = "";
  for (let mt; (mt = re.exec(spoken)); ) {
    const body = spoken.slice(lastEnd, mt.index).trim();
    if (lastTitle === null) lead = body; else pieces.push({ title: lastTitle, body });
    lastTitle = mt[2].trim().replace(/[:.]$/, "");
    lastEnd = mt.index + mt[0].length;
  }
  if (lastTitle !== null) pieces.push({ title: lastTitle, body: spoken.slice(lastEnd).trim() });
  let text = lead;
  const used = new Set<string>();
  const chapters: Chapter[] = [];
  pieces.filter((p) => p.body).forEach((p, i) => {
    let key = KEY_HINTS.find(([r, k]) => r.test(p.title) && !used.has(k))?.[1] ?? (["changed", "priorities", "week", "ahead", "later", "waiting", "handled"] as ChapterKey[]).find((k) => !used.has(k)) ?? "later";
    used.add(key);
    const start = i === 0 ? 0 : text.length + 1;
    text = text ? `${text} ${p.body}` : p.body;
    chapters.push({ key, title: p.title, start });
  });
  return { text, chapters };
}

/** Re-find chapter starts after text was added around the brief (a greeting, a sign-off). */
export function relocate(chapters: Chapter[], before: string, after: string): Chapter[] {
  const shift = after.indexOf(before.slice(0, 60));
  if (shift < 0) return chapters.map((c, i) => ({ ...c, start: i === 0 ? 0 : c.start }));
  return chapters.map((c, i) => ({ ...c, start: i === 0 ? 0 : c.start + shift, frac: (i === 0 ? 0 : c.start + shift) / after.length }));
}
