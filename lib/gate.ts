import { sql, USER_ID, getProfile, activeMode } from "./db";
import { canFire, DELIVERY_TEXT, fireCheckin, lastRun, missedDeliveries } from "./opencheck";
import { pipeline } from "./pipeline";

/**
 * The check-in gate. A check-in is a full Claude session and costs about the same whether it finds
 * anything or not (most runs used to find nothing). So the check-in no longer runs on a fixed hourly
 * clock. Its own schedule is a few long-tail sweeps a day, and this gate fires it in between, but only
 * when there's a reason:
 *  - a scheduled brief is due (within a few minutes of its time, not an hour early),
 *  - new mail the live classifier filed as now or today came in since the last run (not in code mode,
 *    where lib/judge.ts handles it without a check-in),
 *  - something only the check-in can do is waiting: a capture to file, a reply to draft, a queued agent.
 * Never more than once per GAP_MIN, and never overnight unless a brief is due.
 * Called every minute from /api/poll, after new mail is handled. All checks are cheap SQL.
 */
export const GAP_MIN = 60;
const TZ = "America/Los_Angeles";

type Why = { fire: boolean; why: string; delivery?: boolean };

function ptNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" })
      .formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return { minutes: Number(parts.hour) * 60 + Number(parts.minute), weekend: parts.weekday === "Sat" || parts.weekday === "Sun" };
}
const toMin = (hhmm: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Is a scheduled brief due now (from 5 minutes before its time) and not written yet today? */
async function briefDue(): Promise<string | null> {
  const p = await getProfile();
  const s = p.brief_schedule ?? { mode: "set", morning: "06:45", evening: null, weekends: false };
  const { minutes, weekend } = ptNow();
  if (weekend && !s.weekends) return null;
  const db = sql();
  const [have] = await db<{ morning: boolean; evening: boolean }[]>`
    select bool_or(kind = 'morning') as morning, bool_or(kind = 'evening') as evening from briefs
    where user_id = ${USER_ID} and created_at >= (date_trunc('day', now() at time zone ${TZ}) at time zone ${TZ})`;
  if (!have?.morning) {
    let target = toMin(s.morning) ?? (s.mode === "calendar" ? 8 * 60 : 6 * 60 + 45);
    if (s.mode === "calendar") {
      // Today's first meeting the check-in knows about (prep items carry the start).
      const [m] = await db<{ start: Date | null }[]>`
        select min((context->'meeting'->>'start')::timestamptz) as start from loops
        where user_id = ${USER_ID} and context->'meeting'->>'start' is not null
        and (context->'meeting'->>'start')::timestamptz >= (date_trunc('day', now() at time zone ${TZ}) at time zone ${TZ})
        and (context->'meeting'->>'start')::timestamptz < (date_trunc('day', now() at time zone ${TZ}) at time zone ${TZ}) + interval '1 day'`;
      if (m?.start) {
        const fm = toMin(new Date(m.start).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }));
        if (fm !== null) target = Math.max(6 * 60, Math.min(fm - 45, 9 * 60));
      }
    }
    if (minutes >= target - 5) return "morning";
  }
  const ev = toMin(s.evening);
  if (ev !== null && !have?.evening && minutes >= ev - 5 && minutes < 23 * 60) return "evening";
  return null;
}

/** Why the check-in should run now, if it should. Doesn't fire anything. */
export async function shouldRun(): Promise<Why> {
  if (!canFire()) return { fire: false, why: "no fire token" };
  const db = sql();
  const last = await lastRun();
  // Something the app fired recently (open-check, send-now or this gate) counts as a run in flight.
  const [recent] = await db<{ n: number }[]>`
    select count(*)::int as n from events where user_id = ${USER_ID} and type = 'run'
    and summary in ('gate', 'open-check', 'send-now') and created_at > now() - make_interval(mins => ${GAP_MIN})`;
  const due = await briefDue();
  // A due brief waits only for a run in flight, not for the full gap. At most two tries a day, so a
  // check-in that decides the brief isn't due after all can't be fired over and over.
  if (due) {
    const [f] = await db<{ flight: number; tries: number }[]>`
      select count(*) filter (where created_at > now() - interval '10 minutes')::int as flight,
             count(*) filter (where summary = 'gate' and reason = ${`${due} brief due`}
                              and created_at >= (date_trunc('day', now() at time zone ${TZ}) at time zone ${TZ}))::int as tries
      from events where user_id = ${USER_ID} and type = 'run' and summary in ('gate', 'open-check', 'send-now')
      and created_at > now() - interval '24 hours'`;
    const ranSince = last && Date.now() - last.getTime() < 10 * 60_000;
    if (!f?.flight && !ranSince && (f?.tries ?? 0) < 2) return { fire: true, why: `${due} brief due` };
  }
  // A reply Kevin confirmed after the last run started would otherwise wait up to an hour.
  const missed = await missedDeliveries().catch(() => 0);
  if (missed) return { fire: true, why: `${missed} confirmed repl${missed === 1 ? "y" : "ies"} to deliver`, delivery: true };
  if (recent?.n) return { fire: false, why: "fired recently" };
  if (last && Date.now() - last.getTime() < GAP_MIN * 60_000) return { fire: false, why: "ran recently" };
  const { minutes } = ptNow();
  if (minutes < 6 * 60 || minutes >= 22 * 60) return { fire: false, why: "overnight" };
  const p = await getProfile();
  if (p.mode && activeMode(p)) {
    // Away or in focus: only things that can't wait. The live classifier already alerts for those,
    // so the check-in waits for its sweep or for "I'm back".
    return { fire: false, why: `in ${p.mode}` };
  }
  const since = last ?? new Date(Date.now() - 24 * 3600_000);
  const [w] = await db<{ urgent: number; pending: number; queued: number }[]>`
    select
      (select count(*)::int from loops where user_id = ${USER_ID} and status = 'open' and urgency in ('now','today')
        and source in ('gmail','slack') and dedupe_key not like 'otp:%' and first_seen_at > ${since}) as urgent,
      (select count(*)::int from loops where user_id = ${USER_ID} and status in ('open','snoozed','waiting')
        and (context->'captured'->>'pending' = 'true' or context->>'draft_request' = 'pending' or context->>'draft_save' = 'pending'
             or (context->>'comment_post' = 'pending' and context->>'comment_post_error' is null)
             or (context->>'session_reply' = 'pending' and context->>'session_reply_error' is null)
             or (context->>'slack_post' = 'pending' and context->>'slack_post_error' is null))) as pending,
      (select count(*)::int from dispatches where user_id = ${USER_ID} and status = 'queued') as queued`.catch(async () =>
    // dispatches may not exist on an older database
    db<{ urgent: number; pending: number; queued: number }[]>`select 0 as urgent, 0 as pending, 0 as queued`);
  // In code mode new mail is sorted and judged in code (lib/judge.ts), so it never needs a check-in on its own.
  if (w?.urgent && (await pipeline()) !== "code") return { fire: true, why: `${w.urgent} new to sort` };
  if (w?.pending) return { fire: true, why: `${w.pending} waiting on the check-in`, delivery: true };
  if (w?.queued) return { fire: true, why: `${w.queued} agent${w.queued === 1 ? "" : "s"} queued`, delivery: true };
  return { fire: false, why: "nothing new" };
}

/** Fire the check-in if the gate says so. Returns what it decided. */
export async function gate(): Promise<Why & { fired?: boolean }> {
  const w = await shouldRun();
  if (!w.fire) return w;
  // Things only Claude can deliver (confirmed replies, captures, queued agents) get a delivery-only run, not a sweep.
  const fired = await fireCheckin("gate", w.why, w.delivery ? DELIVERY_TEXT : undefined);
  return { ...w, fired };
}
