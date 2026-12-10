import { sql, USER_ID } from "./db";
import { pipeline } from "./pipeline";

/**
 * Check on open: when Kevin opens the app and the last check-in is stale, fire the check-in now
 * (Claude routine API trigger) instead of waiting for the next hourly run. Needs CHECKIN_FIRE_TOKEN,
 * the routine's API token, set in Vercel. The fire URL defaults to the current check-in routine.
 */
const TRIGGER = "trig_018exSwEkBY13GMSX8XvnaBe";
const FIRE_URL = () => process.env.CHECKIN_FIRE_URL || `https://api.anthropic.com/v1/claude_code/routines/${TRIGGER}/fire`;
/** Opening the app checks again only if the last check-in is older than this. Each check-in is a full
 * Claude session, so this was raised from 15 minutes to an hour (Dec 10 cost plan). */
export const STALE_MIN = 60;
/** Code mode: the check-in is a long-tail sweep (task tools, Notion, Claude work), so it can be older. */
export const CODE_STALE_MIN = 240;
export const canFire = () => !!process.env.CHECKIN_FIRE_TOKEN;

/** POST the routine's fire URL, after claiming an events row so two callers can't fire twice. */
/**
 * The text a delivery-only fire sends with the run (the routines API passes it next to the saved prompt).
 * PROMPT.md sends such a run to DELIVER.md: deliver what Kevin confirmed, no sweep. A full sweep costs about
 * $1.70; three of five runs on Dec 10 were only delivering one confirmed reply.
 */
export const DELIVERY_TEXT = "DELIVERY ONLY. The Brief Me app fired this run to deliver things Kevin already confirmed in the app (replies, task check-offs, captures, queued agents). Follow skill/checkin/DELIVER.md, not the full check-in.";

export async function fireCheckin(summary: "gate" | "open-check" | "send-now", reason?: string, text?: string): Promise<boolean> {
  if (!canFire()) return false;
  const db = sql();
  const [claim] = await db<{ created_at: Date }[]>`insert into events (user_id, type, summary, reason) values (${USER_ID}, 'run', ${summary}, ${reason ?? null}) returning created_at`;
  try {
    const r = await fetch(FIRE_URL(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CHECKIN_FIRE_TOKEN}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(text ? { text } : {}),
    });
    if (!r.ok) throw new Error(`fire ${r.status}`);
    return true;
  } catch (e) {
    console.error("fire", summary, (e as Error).message);
    await db`delete from events where user_id = ${USER_ID} and type = 'run' and summary = ${summary} and created_at = ${claim.created_at}`.catch(() => {});
    return false;
  }
}

/**
 * When the last run of any kind finished: a sweep sets last_run_at, a delivery-only run (DELIVER.md) leaves
 * last_run_at alone, so the next sweep still reads everything since the last sweep, and logs 'Delivery: ...'.
 */
export async function lastFinish(): Promise<Date | null> {
  const [r] = await sql()<{ at: Date | null }[]>`
    select greatest((select last_run_at from profiles where user_id = ${USER_ID}),
                    (select max(created_at) from events where user_id = ${USER_ID} and type = 'run' and summary like 'Delivery:%')) as at`;
  return r?.at ? new Date(r.at) : null;
}

export async function lastRun(): Promise<Date | null> {
  const [p] = await sql()<{ last_run_at: Date | null }[]>`select last_run_at from profiles where user_id = ${USER_ID}`;
  return p?.last_run_at ? new Date(p.last_run_at) : null;
}

/** Fire a check-in if the last one is stale and none was fired from the app in the last STALE_MIN minutes. */
export async function checkOnOpen(): Promise<{ state: "fresh" | "checking" | "off" | "error"; last: string | null; firedAt?: string; error?: string }> {
  const last = await lastRun();
  const lastIso = last?.toISOString() ?? null;
  // In code mode mail and calendar are already current (the poll sorts them every minute), so opening the app
  // only fires a Claude sweep when the last one is hours old. The poll runs the judge and calendar on its own.
  const stale = (await pipeline()) === "code" ? CODE_STALE_MIN : STALE_MIN;
  if (last && Date.now() - last.getTime() < stale * 60_000) return { state: "fresh", last: lastIso };
  if (!canFire()) return { state: "off", last: lastIso };
  const db = sql();
  const [recent] = await db<{ created_at: Date }[]>`
    select created_at from events where user_id = ${USER_ID} and type = 'run' and summary in ('open-check', 'gate', 'send-now')
    and created_at > now() - make_interval(mins => ${stale}) order by created_at desc limit 1`;
  if (recent) return { state: "checking", last: lastIso, firedAt: new Date(recent.created_at).toISOString() };
  const firedAt = new Date().toISOString();
  return (await fireCheckin("open-check"))
    ? { state: "checking", last: lastIso, firedAt }
    : { state: "error", last: lastIso, error: "fire failed" };
}

/**
 * Kevin just confirmed something that only the check-in can deliver (a reply to a Claude thread, a Slack
 * post, a comment). Fire the check-in now instead of waiting. Skip only when a run fired in the last two
 * minutes and hasn't finished yet; a run that already finished (or was past its delivery step) can't
 * pick this up, which is how a Claude reply sat undelivered on Dec 10. The gate catches the rest
 * (missedDeliveries).
 */
export async function fireNow(): Promise<boolean> {
  if (!canFire()) return false;
  const [recent] = await sql()<{ created_at: Date }[]>`
    select created_at from events where user_id = ${USER_ID} and type = 'run' and summary in ('send-now', 'open-check', 'gate')
    and created_at > now() - interval '2 minutes' order by created_at desc limit 1`;
  const last = await lastFinish();
  if (recent && !(last && last > new Date(recent.created_at))) return true;
  return fireCheckin("send-now", "delivery", DELIVERY_TEXT);
}

/**
 * Confirmed replies the check-in still has to deliver that no run has had a chance at: confirmed after the
 * newest fire, and that fire's run has already finished. Anything with a delivery error is left alone
 * (Kevin sees "Not posted" and can retry or copy it), so an unreachable Slack workspace can't keep firing runs.
 */
export async function missedDeliveries(): Promise<number> {
  const db = sql();
  const [f] = await db<{ at: Date | null }[]>`
    select max(created_at) as at from events where user_id = ${USER_ID} and type = 'run' and summary in ('send-now', 'open-check', 'gate')`;
  const last = await lastFinish();
  const fired = f?.at ? new Date(f.at) : null;
  if (fired && !(last && last > fired)) return 0; // a run is in flight; let it finish
  const since = (fired ?? new Date(0)).toISOString();
  const [n] = await db<{ n: number }[]>`
    select count(*)::int as n from loops where user_id = ${USER_ID} and (
      (context->>'session_reply' = 'pending' and context->>'session_reply_error' is null and (context->>'session_reply_confirmed_at')::timestamptz > ${since}::timestamptz)
      or (context->>'slack_post' = 'pending' and context->>'slack_post_error' is null and (context->>'slack_post_confirmed_at')::timestamptz > ${since}::timestamptz)
      or (context->>'comment_post' = 'pending' and context->>'comment_post_error' is null and (context->>'comment_confirmed_at')::timestamptz > ${since}::timestamptz))`;
  return n?.n ?? 0;
}
