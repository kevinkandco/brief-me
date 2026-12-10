import { sql, USER_ID } from "./db";

/**
 * Which system sorts Kevin's day (profiles.pipeline, migration 0019). One flag, so it's also the kill switch:
 *  - agent:  the Claude check-in reads and judges everything (how it worked before Phase 2)
 *  - shadow: the code path runs next to the check-in and records its calls, but changes nothing
 *  - code:   code listens and sorts, a batched Sonnet judge handles what's escalated, and the check-in
 *            only sweeps what code can't reach (task tools, Notion, Claude work, other connectors)
 */
export type Pipeline = "agent" | "shadow" | "code";

export async function pipeline(): Promise<Pipeline> {
  const [p] = await sql()<{ pipeline: string | null }[]>`select pipeline from profiles where user_id = ${USER_ID}`.catch(() => [] as { pipeline: string | null }[]);
  const v = p?.pipeline;
  return v === "shadow" || v === "code" ? v : "agent";
}

export async function setPipeline(v: Pipeline) {
  await sql()`update profiles set pipeline = ${v} where user_id = ${USER_ID}`;
  await sql()`insert into events (user_id, type, summary) values (${USER_ID}, 'run', ${`pipeline:${v}`})`.catch(() => {});
}

export const SONNET = process.env.JUDGE_MODEL ?? "claude-sonnet-5-5";
export const OPUS = process.env.HARD_MODEL ?? "claude-opus-5-5";
