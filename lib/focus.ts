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
export type TimeBucket = { label: string; hours: number; always?: boolean; unseen?: boolean };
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
    // hours null = the check-in couldn't see where that work happens. Shown as "can't see", never as none.
    .filter((b) => b && typeof b.label === "string" && (b.hours === null || Number.isFinite(Number(b.hours))))
    .map((b) => ({ label: b.label, hours: b.hours === null ? 0 : Math.max(0, Number(b.hours)), always: !!b.always, unseen: b.hours === null }))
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
  time?: { summary: string; since?: string | null; buckets: { label: string; hours: number | null; always?: boolean }[] } | null;
}) {
  const db = sql();
  const at = new Date().toISOString();
  const time = input.time ? await withMacTime(input.time).catch(() => input.time!) : null;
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
    if (time) {
      await tx`insert into events (user_id, type, summary, reason) values (${USER_ID}, 'time', ${time.summary},
               ${JSON.stringify({ since: time.since ?? null, buckets: time.buckets })})`;
    }
  });
  return { focus: ids.length, slipping: slipIds.length, time: !!time, time_saved: time };
}

type TimeIn = { summary: string; since?: string | null; buckets: { label: string; hours: number | null; always?: boolean }[] };
const tw = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !["the", "and", "a", "of"].includes(w));
const hrs = (h: number) => (h >= 10 ? `${Math.round(h)}h` : `${Math.round(h * 2) / 2}h`);

/**
 * The check-in can't see Claude Code on the Mac, so its time picture under-counts whatever Kevin does
 * there (the Sound deck, Dec 10: "almost none" vs ~15 hours). Fold in the hook-measured hours
 * (lib/timespent.ts): a bucket for that project never shows less than the Mac alone, and a project
 * missing from the buckets is added. If that changes the picture, the sentence is rewritten from the numbers.
 */
export async function withMacTime(t: TimeIn): Promise<TimeIn> {
  const { macClaudeTime } = await import("./timespent");
  const sinceD = t.since && Number.isFinite(new Date(t.since).getTime()) ? new Date(t.since) : new Date(Date.now() - 3 * 86_400_000);
  const mac = (await macClaudeTime(sinceD)).filter((m) => m.hours >= 0.5 && !m.project.startsWith("Other"));
  if (!mac.length) return t;
  const buckets = t.buckets.map((b) => ({ ...b }));
  let changed = false;
  for (const m of mac) {
    const mw = tw(m.project);
    const b = buckets.find((x) => { const bw = tw(x.label); return mw.every((w) => bw.includes(w)) && bw.length <= mw.length + 1; });
    if (b) { if ((b.hours ?? 0) + 0.25 < m.hours) { b.hours = m.hours; changed = true; } }
    else if (buckets.length < 6) { buckets.push({ label: m.project, hours: m.hours }); changed = true; }
  }
  if (!changed) return t;
  buckets.sort((a, b) => (b.hours ?? -1) - (a.hours ?? -1));
  const since = sinceD.toLocaleDateString("en-US", { weekday: "long", timeZone: "America/Los_Angeles" });
  const top = buckets.filter((b) => (b.hours ?? 0) >= 1).slice(0, 3).map((b) => `${b.label} about ${hrs(b.hours!)}`);
  const thin = buckets.filter((b) => b.always && b.hours !== null && b.hours < 1).map((b) => b.label);
  const summary = `Since ${since}: ${top.join(", ") || "not much I can see"}.${thin.length ? ` ${thin.join(" and ")} got little time, and ${thin.length === 1 ? "it's" : "both are"} marked Always.` : ""}`;
  return { ...t, buckets, summary: summary.slice(0, 200) };
}
