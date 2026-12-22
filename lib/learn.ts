import { sql, USER_ID } from "./db";
import { knowledgeReady, SOURCE_LABEL, type Known } from "./knowledge";

/**
 * The learning place (/learn, Paper "Learning place (Dec 8)"). One question at a time, like triage:
 * timing checks against plain Claude, and guesses about who and what matters. Below that, the rules
 * Brief Me picked up this week and where each came from, each with Undo.
 */

export type Learned = { id: string; rule: string; kind: string; source: string; created_at: Date; from: string };

/** Where a rule came from, in Kevin's words. */
const FROM: Record<string, string> = {
  triage: "From triage",
  kept_out: "From something I kept out",
  handoff: "From a Claude hand-off",
  check: "From a quick check",
  pattern: "From triage, a pattern",
  grade: "From a ping you graded",
  user: "You told me",
};

export async function learnedThisWeek(days = 7, limit = 12): Promise<Learned[]> {
  const rows = await sql()<{ id: string; rule: string; kind: string; source: string; created_at: Date }[]>`
    select id, rule, kind, source, created_at from lessons
    where user_id = ${USER_ID} and active and source <> 'knowledge' and created_at > now() - make_interval(days => ${days})
    order by created_at desc limit ${limit}`;
  return rows.map((r) => ({ ...r, from: FROM[r.source] ?? "Learned" }));
}

export type Guess = { id: string; kind: Known["kind"]; name: string; note: string | null; evidence: string | null; from: string };

/** Who-and-what-matters guesses waiting on Kevin, best first. People and projects only. */
export async function guesses(limit = 12): Promise<Guess[]> {
  if (!(await knowledgeReady())) return [];
  const rows = await sql()<Known[]>`
    select * from knowledge where user_id = ${USER_ID} and status = 'suggested' and kind in ('person','project','channel')
    order by score desc, updated_at desc limit ${limit}`;
  return rows.map((k) => ({ id: k.id, kind: k.kind, name: k.name, note: k.note, evidence: k.evidence, from: SOURCE_LABEL[k.source] ?? k.source }));
}
