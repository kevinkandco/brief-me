import { keptIn } from "./kept";
import { sql, USER_ID, type Profile } from "./db";

/**
 * Heartbeat, away sessions, the away receipt and the trust record.
 * Everything here tolerates the 0005 migration not being applied yet: it returns null instead of failing the page.
 */

const TZ = "America/Los_Angeles";
// Matches the check-in schedule: these minutes past each hour, FIRST_HOUR to LAST_HOUR Pacific.
// Change CHECK_MINUTES when the scheduled check-in's cron changes.
const CHECK_MINUTES = [37], FIRST_HOUR = 8, LAST_HOUR = 21;
const GAP_MIN = CHECK_MINUTES.length > 1 ? 60 / CHECK_MINUTES.length : 60;

function ptParts(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value])
  );
  return { h: +p.hour, m: +p.minute };
}

export const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
/** When a mode ends, in as few words as it takes: "8:00 AM", "Monday 8:00 AM", or the day for a vacation. */
export function untilLabelOf(mode: string, until: Date | string | null): string | null {
  if (!until) return null;
  const d = new Date(until);
  if (mode === "vacation") return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
  return d.getTime() - Date.now() > 20 * 3600_000 ? `${d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ })} ${fmtTime(d)}` : fmtTime(d);
}

/** Last check, next scheduled check, and whether a check is overdue. */
export function heartbeat(p: Profile) {
  const now = new Date();
  const { h, m } = ptParts(now);
  const nowMin = h * 60 + m;
  const slots: number[] = [];
  for (let hr = FIRST_HOUR; hr <= LAST_HOUR; hr++) for (const cm of CHECK_MINUTES) slots.push(hr * 60 + cm);
  const nextSlot = slots.find((s) => s > nowMin);
  const addMin = nextSlot !== undefined ? nextSlot - nowMin : 24 * 60 - nowMin + slots[0];
  const next = new Date(now.getTime() + addMin * 60_000);
  const last = p.last_run_at ? new Date(p.last_run_at) : null;
  const inHours = nowMin >= slots[0] && nowMin <= slots[slots.length - 1] + 20;
  const late = !!last && inHours && now.getTime() - last.getTime() > (GAP_MIN + 30) * 60_000;
  return { last, next, late };
}

type Session = { id: string; mode: string; started_at: Date; planned_until: Date | null; ended_at: Date | null };

export async function startAway(mode: string, until: Date | null, reading = false) {
  try {
    const db = sql();
    await creditRunning();
    await db`update away_sessions set ended_at = now() where user_id = ${USER_ID} and ended_at is null`;
    await db`insert into away_sessions (user_id, mode, planned_until) values (${USER_ID}, ${mode}, ${until})`;
  } catch { /* migration not applied yet */ }
  // Optional music for the mode (only if Spotify is connected and a default is set). A reading block has its own.
  await import("./spotify").then((m) => m.musicStart(mode, reading)).catch(() => null);
}

/** The task you were on gets the time up to now. */
async function creditRunning() {
  const [s] = await sql()<{ working: import("./modes").Working | null; planned_until: Date | null }[]>`
    select working, planned_until from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1`.catch(() => []);
  if (s?.working) await (await import("./tasks")).creditFocus(s.working, s.planned_until).catch(() => null);
}

export async function endAway(expired = false) {
  await creditRunning().catch(() => null);
  try {
    await sql()`update away_sessions set ended_at = least(now(), coalesce(planned_until, now())) where user_id = ${USER_ID} and ended_at is null`;
  } catch { /* migration not applied yet */ }
  // A Focus that went to a goal counts as sitting down to it (lib/goalweek.ts).
  await import("./goalweek").then((m) => m.recordSit()).catch((e) => console.error("recordSit", e));
  // A held block that was running ends with the mode, so its row stops saying "on now".
  await import("./blocks").then((m) => m.endRunningBlocks()).catch(() => null);
  await import("./spotify").then((m) => m.musicStop(expired)).catch(() => null);
}

async function windowCounts(from: Date, to: Date) {
  const db = sql();
  const [r] = await db<{ watched: number; interrupts: number; handled: number }[]>`
    -- "Watched" means new messages that arrived, not everything a sweep re-read.
    -- Live messages are counted once in seen_messages; sweeps say "N new" in their summary.
    select greatest(
             (select count(*) from seen_messages s where s.user_id = ${USER_ID} and s.created_at between ${from} and ${to}),
             coalesce(sum((substring(summary from '([0-9]+) new'))::int) filter (where type = 'run' and summary !~ '^Live '), 0)
           )::int as watched,
           count(*) filter (where type = 'notified')::int as interrupts,
           count(*) filter (where type = 'handled')::int as handled
    from events where user_id = ${USER_ID} and created_at between ${from} and ${to}`;
  const notified = await db<{ summary: string; created_at: Date }[]>`
    select summary, created_at from events where user_id = ${USER_ID} and type = 'notified' and created_at between ${from} and ${to} order by created_at limit 3`;
  // What was kept out of the brief, in the check-in's own words ("Kept 2 automated notices out (...)").
  const kept = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type = 'handled' and summary ~* '^Kept ' and created_at between ${from} and ${to} order by created_at`;
  // Items that came in or moved while away. Kevin's own closes don't count as "came in".
  const moved = await db<{ id: string; title: string; kind: string; urgency: string; status: string; fresh: boolean; source: string | null; why: string | null; at: Date; change_at: string | null; messaged: boolean }[]>`
    select id, title, kind, urgency, status, first_seen_at >= ${from} as fresh, source, why, coalesce(last_seen_at, first_seen_at) as at,
           context->>'change_at' as change_at,
           exists (select 1 from seen_messages m where m.user_id = ${USER_ID} and m.loop_id = loops.id and m.created_at between ${from} and ${to}) as messaged
    from loops
    where user_id = ${USER_ID} and coalesce(last_seen_at, first_seen_at) between ${from} and ${to} and status <> 'dropped'
    order by first_seen_at desc limit 100`;
  // Same count as the brief and the audio (lib/kept.ts). The old digit sum read "6:38 AM" as 44 emails.
  const keptN = kept.reduce((a, k) => a + keptIn(k.summary), 0);
  // What really came in: a new item, a new message on one you had, or a noted change. A check-in re-reading an old
  // item also moves last_seen_at, and that isn't news.
  const inWindow = (iso: string | null) => { const at = iso ? new Date(iso).getTime() : NaN; return at >= from.getTime() && at <= to.getTime(); };
  const came = moved.filter((m) => m.fresh || m.messaged || inWindow(m.change_at));
  // Held for you: open, yours, and not Claude simply reporting that it's working.
  const held = came.filter((m) => m.status === "open" && m.kind !== "they_owe" && !(m.kind === "fyi" && (m.source === "claude" || m.source === "codex")));
  const needs = moved.filter((m) => m.fresh && m.status === "open" && m.kind !== "fyi" && m.kind !== "they_owe");
  return {
    ...r, held: held.length, cameIds: came.map((m) => m.id), notified,
    kept: kept.map((k) => k.summary), keptN,
    needs, fyis: moved.filter((m) => m.fresh && m.kind === "fyi"),
    waits: moved.filter((m) => m.fresh && m.kind === "they_owe"),
    updated: moved.filter((m) => !m.fresh),
  };
}

/** While away: the live session and what's been watched so far. After: the receipt for the last session, if it ended in the last 8 hours. */
export async function awayState() {
  try {
    const db = sql();
    const [s] = await db<Session[]>`select * from away_sessions where user_id = ${USER_ID} order by started_at desc limit 1`;
    if (!s) return null;
    const now = new Date();
    const plannedOver = s.planned_until && new Date(s.planned_until) < now;
    const end = s.ended_at ? new Date(s.ended_at) : plannedOver ? new Date(s.planned_until!) : null;
    if (!end) return { live: true as const, session: s, ...(await windowCounts(new Date(s.started_at), now)) };
    if (now.getTime() - end.getTime() > 8 * 3600_000) return null;
    return { live: false as const, session: s, end, ...(await windowCounts(new Date(s.started_at), end)) };
  } catch {
    return null;
  }
}

/** Whether a catch-up would tell you anything: something held, a reply you were waiting on, or work that finished. */
export const catchUpWorth = (r: { held: number; interrupts: number; cameIds: string[] }) => r.held > 0 || r.interrupts > 0 || r.cameIds.length > 0;

/** Hours offline in 30 days, interrupt accuracy and reported misses. */
export async function trustRecord() {
  try {
    const db = sql();
    const [o] = await db<{ hours: number }[]>`
      select coalesce(sum(extract(epoch from (coalesce(ended_at, least(now(), coalesce(planned_until, now()))) - started_at))) / 3600, 0)::float as hours
      from away_sessions where user_id = ${USER_ID} and started_at > now() - interval '30 days'`;
    const [g] = await db<{ right: number; wrong: number; missed: number }[]>`
      select count(*) filter (where grade = 'right' and type in ('notified','would_interrupt'))::int as right,
             count(*) filter (where grade = 'wrong' and type in ('notified','would_interrupt'))::int as wrong,
             count(*) filter (where type = 'missed' and created_at > now() - interval '30 days')::int as missed
      from events where user_id = ${USER_ID}`;
    const graded = g.right + g.wrong;
    return { hours: Math.round(o.hours), accuracy: graded ? g.right / graded : null, missed: g.missed };
  } catch {
    return null;
  }
}
