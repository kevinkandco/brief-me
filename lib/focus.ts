import { sql, USER_ID } from "./db";

/**
 * Where to focus. The check-in watches what Kevin is doing, what's coming in, what's coming up and what's
 * slipping, across every connected tool, and writes three things the brief reads:
 *  - a focus call: one sentence on where his attention should go today (events.type 'focus'),
 *  - up to three focus items, ranked, each with a reason (loops.context.focus = {rank, why, at}),
 *  - where his time went lately (events.type 'time', reason = JSON {since, buckets}).
 * Slipping items are loops with context.ahead 'drift' or 'quiet', or context.slipping set.
 */

export type FocusMark = { rank?: number; why?: string; at?: string };
export type TimeBucket = { label: string; hours: number; always?: boolean };
export type TimeSpent = { summary: string; since: string | null; buckets: TimeBucket[]; at: string };

const FRESH_FOCUS_H = 26;

/** A focus mark counts for a day after the check-in set it. */
export function focusRank(c: { focus?: FocusMark } | null | undefined): number | null {
  const f = c?.focus;
  if (!f?.rank || !f.at) return null;
  const at = new Date(f.at).getTime();
  if (!Number.isFinite(at) || Date.now() - at > FRESH_FOCUS_H * 3600_000) return null;
  return f.rank;
}

export const isSlipping = (c: { ahead?: string; slipping?: unknown } | null | undefined) =>
  c?.ahead === "drift" || c?.ahead === "quiet" || !!c?.slipping;

/** Pull the focus items out of a list, best first, at most three. */
export function pickFocus<T extends { context?: unknown }>(list: T[]): T[] {
  return list
    .map((it) => ({ it, r: focusRank(it.context as { focus?: FocusMark } | null) }))
    .filter((x) => x.r !== null)
    .sort((a, b) => a.r! - b.r!)
    .slice(0, 3)
    .map((x) => x.it);
}

/** The latest focus call, if the check-in made one in the last 26 hours (the first run of each day recomputes it). */
export async function latestFocus(): Promise<{ line: string; spoken: string | null; at: string } | null> {
  const [r] = await sql()<{ summary: string; reason: string | null; created_at: Date }[]>`
    select summary, reason, created_at from events where user_id = ${USER_ID} and type = 'focus'
    and created_at > now() - interval '26 hours' order by created_at desc limit 1`.catch(() => []);
  return r?.summary ? { line: r.summary, spoken: r.reason, at: new Date(r.created_at).toISOString() } : null;
}

/** Where Kevin's time went lately, if the check-in worked it out in the last 36 hours. */
export async function latestTime(): Promise<TimeSpent | null> {
  const [r] = await sql()<{ summary: string; reason: string | null; created_at: Date }[]>`
    select summary, reason, created_at from events where user_id = ${USER_ID} and type = 'time'
    and created_at > now() - interval '36 hours' order by created_at desc limit 1`.catch(() => []);
  if (!r?.summary) return null;
  let data: { since?: string; buckets?: TimeBucket[] } = {};
  try { data = JSON.parse(r.reason ?? "{}"); } catch { /* keep the sentence alone */ }
  const buckets = (Array.isArray(data.buckets) ? data.buckets : [])
    .filter((b) => b && typeof b.label === "string" && Number.isFinite(Number(b.hours)))
    .map((b) => ({ label: b.label, hours: Math.max(0, Number(b.hours)), always: !!b.always }))
    .slice(0, 6);
  return { summary: r.summary, since: data.since ?? null, buckets, at: new Date(r.created_at).toISOString() };
}

/**
 * Save the check-in's focus call. Replaces the previous picks: loops not in `items` lose their focus
 * mark, and loops not in `slipping` lose their slipping mark (drift/quiet items keep theirs via ahead).
 */
export async function saveFocus(input: {
  line: string; spoken?: string | null;
  items: { loop_id: string; rank: number; why: string }[];
  slipping?: { loop_id: string; why: string; days?: number | null }[];
  time?: { summary: string; since?: string | null; buckets: TimeBucket[] } | null;
}) {
  const db = sql();
  const at = new Date().toISOString();
  const ids = input.items.map((i) => i.loop_id);
  const slipIds = (input.slipping ?? []).map((s) => s.loop_id);
  await db.begin(async (tx) => {
    await tx`update loops set context = context - 'focus' where user_id = ${USER_ID} and context ? 'focus' and not (id = any(${ids}::uuid[]))`;
    for (const it of input.items) {
      await tx`update loops set context = coalesce(context, '{}'::jsonb) || jsonb_build_object('focus', ${tx.json({ rank: it.rank, why: it.why, at })}::jsonb)
               where user_id = ${USER_ID} and id = ${it.loop_id}`;
    }
    if (input.slipping) {
      await tx`update loops set context = context - 'slipping' where user_id = ${USER_ID} and context ? 'slipping' and not (id = any(${slipIds}::uuid[]))`;
      for (const s of input.slipping) {
        await tx`update loops set context = coalesce(context, '{}'::jsonb) || jsonb_build_object('slipping', ${tx.json({ why: s.why, days: s.days ?? null })}::jsonb)
                 where user_id = ${USER_ID} and id = ${s.loop_id}`;
      }
    }
    await tx`insert into events (user_id, type, summary, reason) values (${USER_ID}, 'focus', ${input.line}, ${input.spoken ?? null})`;
    if (input.time) {
      await tx`insert into events (user_id, type, summary, reason) values (${USER_ID}, 'time', ${input.time.summary},
               ${JSON.stringify({ since: input.time.since ?? null, buckets: input.time.buckets })})`;
    }
  });
  return { focus: ids.length, slipping: slipIds.length, time: !!input.time };
}
