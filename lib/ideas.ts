import { IDEA_RE, isIdea } from "./goalline";
export { IDEA_RE, isIdea };
import { sql, USER_ID } from "./db";
import { activeGoals, goalMatcher, listGoals, type Goal } from "./goals";
import type { IdeaRow } from "./goalline";

/**
 * Ideas (Jan 1 2027). "Idea: open every chapter with a job that no longer exists", said anywhere: the ask box, the
 * note line in Focus and Away, the widget, Siri, Claude. No date, no task, no alert. Brief Me guesses which goal it
 * goes with, he can change it, and it comes back when he focuses on that goal. Loose ones open from Goals.
 */

const STOP = new Set("the a an and or of to in on for with my your our at by is be it that this from as into more every new get make do up out about".split(" "));
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ings?|ers?|es|s)$/, ""));
/** Words that go with a kind of goal even when its name doesn't say them. */
const KIN: [RegExp, string][] = [
  [/\b(book|novel|memoir)\b/i, "chapter scene character plot paragraph opening ending title page story draft"],
  [/\b(users?|customers?|launch|app)\b/i, "onboard signup feature landing invite trial pricing screen"],
  [/\b(run|marathon|fit|train)\b/i, "route pace mile shoe workout stretch"],
];

/** The goal an idea most likely goes with, from shared words. Null when nothing matches: it stays loose. */
export function guessGoal(text: string, goals: Goal[]): Goal | null {
  const live = activeGoals(goals);
  const m = goalMatcher(goals)({ title: text, counterparty: null, context: null });
  if (m) return live.find((g) => g.id === m.id) ?? null;
  const t = new Set(words(text));
  let best: Goal | null = null, top = 0;
  for (const g of live) {
    const name = new Set([...words(g.name), ...g.aliases.filter((a) => !a.includes("@")).flatMap(words)]);
    const kin = new Set(KIN.filter(([re]) => re.test(g.name)).flatMap(([, w]) => words(w)));
    const rest = new Set(words([g.moving, g.why, g.week?.outcome, ...(g.week?.steps ?? []).map((s) => s.title)].filter(Boolean).join(" ")));
    let n = 0;
    for (const w of t) n += name.has(w) ? 3 : kin.has(w) ? 2 : rest.has(w) ? 1 : 0;
    if (n > top) { top = n; best = g; }
  }
  return top >= 2 ? best : null;
}

/** Said while focusing on a goal and nothing else fits: it goes with that goal. */
async function focusGoal(goals: Goal[]): Promise<Goal | null> {
  const [s] = await sql()<{ working: Parameters<typeof import("./goalweek").sessionGoal>[0] | null }[]>`
    select working from away_sessions where user_id = ${USER_ID} and mode = 'focus' and ended_at is null order by started_at desc limit 1`.catch(() => []);
  const g = s?.working ? await (await import("./goalweek")).sessionGoal(s.working).catch(() => null) : null;
  return g ? goals.find((x) => x.id === g.id) ?? null : null;
}

export type KeptIdea = { ok: true; id: string; title: string; idea: true; goal: { id: string; name: string } | null };
/** Keep an idea. goalId: what he picked ("" or null = loose); left out = guess. */
export async function keepIdea(said: string, via: string, goalId?: string | null): Promise<KeptIdea | { ok: false; error: string }> {
  const text = said.replace(IDEA_RE, "").trim().replace(/^\w/, (c) => c.toUpperCase()).slice(0, 1000);
  if (!text) return { ok: false, error: "Say the idea after \u201cIdea:\u201d" };
  const goals = await listGoals().catch(() => [] as Goal[]);
  const g = goalId === undefined ? guessGoal(text, goals) ?? (await focusGoal(goals)) : goalId ? goals.find((x) => x.id === goalId) ?? null : null;
  const [row] = await sql()<{ id: string }[]>`
    insert into ideas (user_id, text, goal_id, guessed, via) values (${USER_ID}, ${text}, ${g?.id ?? null}, ${goalId === undefined}, ${via.slice(0, 40)}) returning id`.catch((e) => { console.error("keep idea", e); return []; });
  if (!row) return { ok: false, error: "Couldn't keep it. Try again." };
  return { ok: true, id: row.id, title: text, idea: true, goal: g ? { id: g.id, name: g.name } : null };
}

/** Every kept idea, newest first. Empty before migration 0032. */
export async function listIdeas(goalId?: string | null): Promise<IdeaRow[]> {
  const db = sql();
  const rows = await db<{ id: string; text: string; goal_id: string | null; created_at: Date }[]>`
    select id, text, goal_id, created_at from ideas where user_id = ${USER_ID} and state = 'kept'
      ${goalId === undefined ? db`` : goalId === null ? db`and goal_id is null` : db`and goal_id = ${goalId}`}
    order by created_at desc limit 200`.catch(() => []);
  return rows.map((r) => ({ id: r.id, text: r.text, goalId: r.goal_id, at: new Date(r.created_at).toISOString() }));
}
export async function setIdeaGoal(id: string, goalId: string | null) {
  await sql()`update ideas set goal_id = ${goalId}, guessed = false where id = ${id} and user_id = ${USER_ID}`;
}
/** used: it went into the work. dropped: taken away (undo brings it back). */
export async function setIdeaState(id: string, state: "kept" | "used" | "dropped") {
  await sql()`update ideas set state = ${state} where id = ${id} and user_id = ${USER_ID}`;
}
export async function ideasShown(goalId: string) {
  await sql()`update ideas set shown_at = now() where user_id = ${USER_ID} and goal_id = ${goalId} and state = 'kept'`.catch(() => null);
}
