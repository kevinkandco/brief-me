import { sql, USER_ID } from "./db";
import { activeGoals, listGoals, patch, SITS, type Goal } from "./goals";

/**
 * Which goal a task is settled on, and counting it once it's done. Kept apart from lib/goalmatch.ts, which decides,
 * because lib/tasks.ts needs this on every save: it must stay light and import nothing that imports tasks.
 * Everything here stands down quietly until migration 0033 is applied.
 */
export type GoalBy = "you" | "auto" | "guess";
export type TaskGoal = {
  id: string; title: string; status: "open" | "done"; area: string | null; minutes: number | null; spent: number; day: string | null; done_day: string | null; done_at: string | null;
  goal: string | null; goal_by: GoalBy | null; goal_guess: string | null; goal_why: string | null; notes: string | null;
};
export const norm = (s: string) => s.trim().toLowerCase();
export const cols = () => sql()`id, title, status, area, minutes, spent, to_char(day, 'YYYY-MM-DD') as day, to_char(done_at at time zone 'America/Los_Angeles', 'YYYY-MM-DD') as done_day, done_at::text as done_at,
  goal, goal_by, goal_guess::text as goal_guess, goal_why, left(notes, 240) as notes`;
export const off = (e: unknown) => { if (!/(goal_by|goal_guess|goal_why|relation "tasks").* does not exist/.test((e as Error).message)) console.error("goalmatch", (e as Error).message); return []; };

export const byIds = async (ids: string[]) => (ids.length ? [...(await sql()<TaskGoal[]>`select ${cols()} from tasks where user_id = ${USER_ID} and id = any(${ids})`.catch(off))] : []);


/** The goal a task is settled on, or the one I'd guess. */
export function placed(t: Pick<TaskGoal, "goal" | "goal_by" | "goal_guess">, live: Goal[]): { goal: Goal | null; guess: boolean } {
  if (t.goal_by === "guess") { const g = live.find((x) => x.id === t.goal_guess) ?? null; return { goal: g, guess: !!g }; }
  return { goal: t.goal ? live.find((x) => norm(x.name) === norm(t.goal!)) ?? null : null, guess: false };
}

// ---- A finished task counts ------------------------------------------------------------------------------------

/** A finished task that moves a goal counts for that day. Time already in Focus isn't counted twice. */
export async function countTask(id: string): Promise<void> {
  const [t] = await byIds([id]);
  if (!t || t.status !== "done" || !t.done_at) return;
  const { goal: g, guess } = placed(t, activeGoals(await listGoals()));
  if (!g || guess || g.sits.some((s) => s.id === `task:${id}`)) return;
  // For a goal to keep up, doing it counts and getting ready for it doesn't: booking a court isn't a game.
  if (g.rhythm && (t.minutes ?? 0) < g.rhythm.minutes * 0.6) return;
  const at = new Date(t.done_at);
  await patch(g.id, { sits: [...g.sits, { id: `task:${id}`, at: at.toISOString(), min: t.spent > 0 ? 0 : t.minutes ?? 0, what: t.title.slice(0, 120), from: "task" as const }].slice(-SITS) });
}
export async function uncountTask(id: string): Promise<void> {
  const k = `task:${id}`;
  for (const g of await listGoals()) if (g.sits.some((s) => s.id === k)) await patch(g.id, { sits: g.sits.filter((s) => s.id !== k) });
}
