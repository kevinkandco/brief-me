// Client-safe words and shapes for goals (lib/goalweek.ts reads the data).
import type { Goal, GoalPlan, GoalResult, GoalStep } from "./goals";

/** teal: moving this week. grey: even. orange: quiet, only after two quiet days. */
export type GoalTone = "moving" | "even" | "quiet";
export type GoalTagT = { id: string; name: string; tone: GoalTone };
export type IdeaRow = { id: string; text: string; goalId: string | null; at: string };
export type GoalRowT = GoalTagT & {
  by: string | null; thisWeek: string | null; metric: string | null;
  steps: (GoalStep & { sub: string | null; slot: { start: string; end: string } | null })[];
  plan: GoalPlan | null; results: GoalResult[]; why: string | null; draft: { url: string; label: string } | null;
  ideas: IdeaRow[]; quietDays: number; focusUntil: string; pausedAt: string | null; stuck: string | null; line: string | null;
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

export type { Goal, GoalPlan, GoalResult, GoalStep };

/** "Idea: …" anywhere: kept with no date and no task. */
export const IDEA_RE = /^\s*ideas?\s*[:\u2013\u2014-]\s*/i;
export const isIdea = (s: string) => IDEA_RE.test(s) && s.replace(IDEA_RE, "").trim().length > 1;
/** When a kept idea comes back. */
export const ideaBack = (goal: string | null) => (goal ? `I\u2019ll bring it back when you ${sitLine(goal)}.` : "It waits on Goals.");
