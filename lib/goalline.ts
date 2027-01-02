// Client-safe words and shapes for goals (lib/goalweek.ts reads the data).
import type { Goal, GoalPlan, GoalResult, GoalStep, Rhythm } from "./goals";

/** teal: moving this week. grey: even. orange: quiet, only after two quiet days. */
export type GoalTone = "moving" | "even" | "quiet";
export type GoalTagT = { id: string; name: string; tone: GoalTone; /** Its picture. */ icon?: string; /** My guess, until he says yes. */ guess?: boolean };
/** How full the week is: n parts, d of them done. */
export type Ring = { n: number; d: number; unit: string | null };
/** One day of a goal's week. done: what counted. set: on the calendar. open: a time that would fit. */
export type DayCell = {
  ymd: string; state: "done" | "set" | "open"; label: string;
  items?: { id: string; line: string; sub: string }[];
  slot?: { start: string; end: string }; title?: string; key?: string;
};
/** A task beside the goal it moves. week: it's on this week's list. */
export type TaskLine = { key: string; title: string; minutes: number | null; done: boolean; doneDay: string | null; week: boolean; goalId: string | null; guess: boolean; why: string | null; area: string | null };
export type WeekCol = { ymd: string; wd: string; date: number; today: boolean; past: boolean };
/** One of the last 12 weeks. d null = before I was counting. */
export type PastWeek = { start: string; month: string | null; d: number | null; off: boolean; now: boolean };
export type IdeaRow = { id: string; text: string; goalId: string | null; at: string };
export type GoalRowT = GoalTagT & {
  by: string | null; thisWeek: string | null; metric: string | null;
  steps: (GoalStep & { sub: string | null; slot: { start: string; end: string } | null })[];
  plan: GoalPlan | null; results: GoalResult[]; why: string | null; draft: { url: string; label: string } | null;
  ideas: IdeaRow[]; quietDays: number; focusUntil: string; pausedAt: string | null; stuck: string | null; line: string | null;
  ring: Ring; cells: DayCell[]; rhythm: Rhythm | null; off: boolean; weeks: PastWeek[]; quietSince: string | null; calWords: string[]; /** Two thin weeks in a row: offer a smaller rhythm. */ ease: number | null;
};
export type NoticedT = { id: string; name: string; evidence: string };

export const isEvenings = (name: string) => /\bevenings?\b/i.test(name);
export const stepKey = (goalId: string, stepId: string) => `goal:${goalId}:${stepId}`;
export function fromStepKey(key: string | null | undefined): { goalId: string; stepId: string } | null {
  const m = (key ?? "").match(/^(?:resume:)?goal:([0-9a-f-]{36}):(.+)$/i);
  return m ? { goalId: m[1], stepId: m[2] } : null;
}
/** "by Dec 31", "all year". */
export const byWords = (by: string | null) => (!by ? null : /^(by|all|ongoing|until|every|this|next|end)\b/i.test(by) ? by.replace(/^ongoing$/i, "all year") : `by ${by}`);
const NUM = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const num = (n: number) => NUM[n] ?? String(n);
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
/** "Five days a week comes to about 73 hours a year." */
export const yearLine = (p: Pick<GoalPlan, "minutes" | "days">) => `${cap(num(p.days))} ${p.days === 1 ? "day" : "days"} a week comes to about ${Math.floor((p.minutes * p.days * 52) / 60)} hours a year.`;
/** The verb he uses for it: "write" for a book. Used in "You wrote today" and "when you sit down to write". */
const VERB: [RegExp, string, string][] = [
  [/\b(write|writing|book|essay|novel|memoir|blog|newsletter)\b/i, "write", "wrote"], [/\b(run|running|marathon|5k|10k)\b/i, "run", "ran"],
  [/\b(read|reading)\b/i, "read", "read"], [/\b(learn|study|language|spanish|french)\b/i, "study", "studied"], [/\b(train|workout|gym|lift|exercise|fit)\b/i, "train", "trained"],
  [/\b(draw|paint|sketch)\b/i, "draw", "drew"], [/\b(practice|piano|guitar)\b/i, "practice", "practiced"],
];
export const verbOf = (name: string): { now: string; past: string } | null => { const v = VERB.find(([re]) => re.test(name)); return v ? { now: v[1], past: v[2] } : null; };
export const sitLine = (name: string) => { const v = verbOf(name); return v ? `sit down to ${v.now}` : `work on ${name}`; };

export type { Goal, GoalPlan, GoalResult, GoalStep, Rhythm };

// ---- Pictures -------------------------------------------------------------------------------------------

/** Pictures a goal can have, with the words that pick one. The first match wins; a flag when nothing does. */
export const PICS: [name: string, label: string, re: RegExp | null][] = [
  ["pen", "Pen", /\b(writ\w*|book draft|novel|memoir|essays?|blog|newsletter|substack)\b/i],
  ["racket", "Racket", /\b(tennis|pickleball|squash|padel|racket)\b/i],
  ["run", "Run", /\b(run|running|marathon|5k|10k|half)\b/i],
  ["weights", "Weights", /\b(fit|fitness|gym|strength|lift\w*|work ?outs?|exercise|train|muscle|weight|yoga|pilates|stretch\w*)\b/i],
  ["book", "Book", /\b(read|reading|books?)\b/i],
  ["moon", "Moon", /\b(evenings?|nights?|sleep|rest|bed)\b/i],
  ["money", "Money", /\b(rais\w*|fund\w*|invest\w*|revenue|income|sav\w*|money|budget|debt|sell|sales)\b/i],
  ["people", "People", /\b(family|friends?|kids?|people|team|hire|hiring|clients?|customers?|users?|network\w*|community)\b/i],
  ["compass", "Compass", /\b(decid\w*|choose|figure out|explore|direction|plan)\b/i],
  ["rocket", "Rocket", /\b(launch\w*|ship\w*|build\w*|release|start|startup|app|product)\b/i],
  ["home", "Home", /\b(home|house|garden|move|renovat\w*)\b/i],
  ["chat", "Talk", /\b(spanish|french|italian|german|japanese|language|speak\w*|talks?|podcast)\b/i],
  ["leaf", "Leaf", /\b(meditat\w*|calm|mindful\w*|health\w*|eat\w*|cook\w*|outside|walk\w*|hik\w*)\b/i],
  ["music", "Music", /\b(piano|guitar|sing\w*|music|band|drums?)\b/i],
  ["plane", "Travel", /\b(travel\w*|trips?|visit)\b/i],
  ["brush", "Brush", /\b(draw\w*|paint\w*|design\w*|sketch\w*|art)\b/i],
  ["learn", "Learn", /\b(learn\w*|study\w*|course|class|degree)\b/i],
  ["flag", "Flag", null],
];
export const isPic = (s: string | null | undefined): s is string => !!s && PICS.some(([n]) => n === s);
export const picFor = (name: string, saved?: string | null) => (isPic(saved) ? saved : PICS.find(([, , re]) => re?.test(name))?.[0] ?? "flag");

// ---- How often ------------------------------------------------------------------------------------------

const WORDS: Record<string, number> = { once: 1, one: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, daily: 7 };
/** "twice a week", "four nights a week", "every day" → how often. Null when it doesn't say. */
export function rhythmOf(text: string): { times: number; unit: Rhythm["unit"] } | null {
  const t = text.toLowerCase();
  const m = t.match(/\b(once|twice|one|two|three|four|five|six|seven|[1-7])\s*(?:x|times?|days?|nights?|evenings?|sessions?|mornings?)?\s*(?:a|per|each|every|\/)\s*week\b/);
  if (m) return { times: WORDS[m[1]] ?? Number(m[1]), unit: /night|evening/.test(m[0]) ? "nights" : /days?|mornings?/.test(m[0].replace(/week/, "")) ? "days" : "times" };
  if (/\b(every ?night|each night|nightly)\b/.test(t)) return { times: 7, unit: "nights" };
  if (/\b(every weekday|each weekday)\b/.test(t)) return { times: 5, unit: "days" };
  if (/\b(every ?day|each day|daily)\b/.test(t)) return { times: 7, unit: "days" };
  if (/\b(weekly|every week|each week)\b/.test(t)) return { times: 1, unit: "times" };
  return null;
}
/** Does it sound like something to keep up, with no end? A date or a thing to make says otherwise. */
export const soundsKept = (text: string) => !!rhythmOf(text) || (!/\b(by|before|until)\s+(the\s+)?(end|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|next|spring|summer|fall|winter)/i.test(text)
  && /^\W*(i (want|would like|need|plan) to\s+)?(stay|keep|play|practi[cs]e|exercise|work ?out|meditate|read more|run more|walk|sleep|cook|be (more|better)|get better at|spend more)\b|\b(more often|regularly|habit|consisten\w+)\b/i.test(text));
export const everyWords = (r: Pick<Rhythm, "times" | "unit">) => (r.times === 7 ? (r.unit === "nights" ? "every night" : "every day") : r.unit === "times" ? `${r.times === 1 ? "once" : r.times === 2 ? "twice" : `${num(r.times)} times`} a week` : `${num(r.times)} ${r.times === 1 ? r.unit.slice(0, -1) : r.unit} a week`);
/** "That's both this week", "2 of 3 this week". */
export const movedLine = (r: Ring) => (r.d >= r.n ? (r.n === 1 ? "That\u2019s it for this week" : r.n === 2 ? "That\u2019s both this week" : `That\u2019s all ${num(r.n)} this week`) : `${r.d} of ${r.n}${r.unit ? ` ${r.unit}` : ""} this week`);
export const lenOf = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

/** "Idea: …" anywhere: kept with no date and no task. */
export const IDEA_RE = /^\s*ideas?\s*[:\u2013\u2014-]\s*/i;
export const isIdea = (s: string) => IDEA_RE.test(s) && s.replace(IDEA_RE, "").trim().length > 1;
/** When a kept idea comes back. */
export const ideaBack = (goal: string | null) => (goal ? `I\u2019ll bring it back when you ${sitLine(goal)}.` : "It waits on Goals.");
