import { sql, USER_ID } from "./db";

/**
 * Check on open: when Kevin opens the app and the last check-in is stale, fire the check-in now
 * (Claude routine API trigger) instead of waiting for the next hourly run. Needs CHECKIN_FIRE_TOKEN,
 * the routine's API token, set in Vercel. The fire URL defaults to the current check-in routine.
 */
const TRIGGER = "trig_018exSwEkBY13GMSX8XvnaBe";
const FIRE_URL = () => process.env.CHECKIN_FIRE_URL || `https://api.anthropic.com/v1/claude_code/routines/${TRIGGER}/fire`;
export const STALE_MIN = 15;
export const canFire = () => !!process.env.CHECKIN_FIRE_TOKEN;

export async function lastRun(): Promise<Date | null> {
  const [p] = await sql()<{ last_run_at: Date | null }[]>`select last_run_at from profiles where user_id = ${USER_ID}`;
  return p?.last_run_at ? new Date(p.last_run_at) : null;
}

/** Fire a check-in if the last one is stale and none was fired from the app in the last STALE_MIN minutes. */
export async function checkOnOpen(): Promise<{ state: "fresh" | "checking" | "off" | "error"; last: string | null; firedAt?: string; error?: string }> {
  const last = await lastRun();
  const lastIso = last?.toISOString() ?? null;
  if (last && Date.now() - last.getTime() < STALE_MIN * 60_000) return { state: "fresh", last: lastIso };
  if (!canFire()) return { state: "off", last: lastIso };
  const db = sql();
  const [recent] = await db<{ created_at: Date }[]>`
    select created_at from events where user_id = ${USER_ID} and type = 'run' and summary = 'open-check'
    and created_at > now() - make_interval(mins => ${STALE_MIN}) order by created_at desc limit 1`;
  if (recent) return { state: "checking", last: lastIso, firedAt: new Date(recent.created_at).toISOString() };
  // Claim the slot first so two tabs opening at once fire one run, not two.
  const [claim] = await db<{ created_at: Date }[]>`insert into events (user_id, type, summary) values (${USER_ID}, 'run', 'open-check') returning created_at`;
  try {
    const r = await fetch(FIRE_URL(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CHECKIN_FIRE_TOKEN}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    if (!r.ok) throw new Error(`fire ${r.status}`);
    return { state: "checking", last: lastIso, firedAt: new Date(claim.created_at).toISOString() };
  } catch (e) {
    await db`delete from events where user_id = ${USER_ID} and type = 'run' and summary = 'open-check' and created_at = ${claim.created_at}`.catch(() => {});
    return { state: "error", last: lastIso, error: (e as Error).message };
  }
}

/**
 * Kevin just confirmed something that only the check-in can deliver (a reply to a Claude thread, a Slack
 * post, a comment). Fire the check-in now instead of waiting for the hour. One fire per two minutes.
 */
export async function fireNow(): Promise<boolean> {
  if (!canFire()) return false;
  const db = sql();
  const [recent] = await db<{ created_at: Date }[]>`
    select created_at from events where user_id = ${USER_ID} and type = 'run' and summary in ('send-now', 'open-check')
    and created_at > now() - interval '2 minutes' limit 1`;
  if (recent) return true;
  const [claim] = await db<{ created_at: Date }[]>`insert into events (user_id, type, summary) values (${USER_ID}, 'run', 'send-now') returning created_at`;
  try {
    const r = await fetch(FIRE_URL(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CHECKIN_FIRE_TOKEN}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    if (!r.ok) throw new Error(`fire ${r.status}`);
    return true;
  } catch {
    await db`delete from events where user_id = ${USER_ID} and type = 'run' and summary = 'send-now' and created_at = ${claim.created_at}`.catch(() => {});
    return false;
  }
}
