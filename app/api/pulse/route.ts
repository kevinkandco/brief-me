import { sql, USER_ID, getProfile, activeMode, type BriefSchedule } from "@/lib/db";
import { heartbeat, fmtTime } from "@/lib/away";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";

/** Next scheduled brief in Pacific time, from Settings. Calendar-adaptive schedules have no fixed time, so null. */
function nextBrief(s: BriefSchedule | null | undefined): Date | null {
  const sched = s ?? { mode: "set", morning: "06:45", evening: null, weekends: false };
  if (sched.mode !== "set") return null;
  const times = [sched.morning, sched.evening].filter(Boolean).map((t) => t!.split(":").map(Number));
  if (!times.length) return null;
  const now = new Date();
  const ptNow = new Date(now.toLocaleString("en-US", { timeZone: TZ }));
  const offset = now.getTime() - ptNow.getTime();
  for (let d = 0; d < 8; d++) {
    for (const [h, m] of times.sort((a, b) => a[0] * 60 + a[1] - (b[0] * 60 + b[1]))) {
      const c = new Date(ptNow);
      c.setDate(c.getDate() + d); c.setHours(h, m, 0, 0);
      const day = c.getDay();
      if (!sched.weekends && (day === 0 || day === 6)) continue;
      const real = new Date(c.getTime() + offset);
      if (real > now) return real;
    }
  }
  return null;
}

const dayLabel = (d: Date) => {
  const fmt = (x: Date) => x.toLocaleDateString("en-US", { timeZone: TZ });
  const now = new Date();
  if (fmt(d) === fmt(now)) return fmtTime(d);
  if (fmt(d) === fmt(new Date(now.getTime() + 86400_000))) return `tmrw ${fmtTime(d)}`;
  return `${d.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })} ${fmtTime(d)}`;
};

/**
 * Tiny status feed for the Mac menu bar app and the iPhone lock screen widget:
 * how many things need Kevin, how many are urgent, the latest interrupt, the next check and brief.
 * Keep it cheap: it's polled.
 */
export async function GET() {
  const db = sql();
  const [ev] = await db<{ id: string; summary: string; reason: string | null; loop_id: string | null; created_at: Date }[]>`
    select id, summary, reason, loop_id, created_at from events
    where user_id = ${USER_ID} and type = 'notified' and created_at > now() - interval '24 hours'
    order by created_at desc limit 1`;
  const [n] = await db<{ n: number; urgent: number }[]>`
    select count(*)::int as n, count(*) filter (where urgency = 'now')::int as urgent
    from loops where user_id = ${USER_ID} and kind <> 'they_owe'
    and (status = 'open' or (status = 'snoozed' and snooze_until <= now())) and coalesce(context->>'ahead','') = ''`;
  const profile = await getProfile().catch(() => null);
  const beat = profile ? heartbeat(profile) : null;
  const brief = profile ? nextBrief(profile.brief_schedule) : null;
  let away: { mode: string; until: Date | null } | null = null;
  try {
    const [s] = await db<{ mode: string; planned_until: Date | null }[]>`
      select mode, planned_until from away_sessions where user_id = ${USER_ID} and ended_at is null
      and (planned_until is null or planned_until > now()) order by started_at desc limit 1`;
    if (s) away = { mode: s.mode, until: s.planned_until };
  } catch { /* 0005 not applied */ }
  const needs = n?.n ?? 0;
  return Response.json({
    needs,
    urgent: n?.urgent ?? 0,
    interrupt: ev ? { id: ev.id, summary: ev.summary, reason: ev.reason, at: ev.created_at, path: ev.loop_id ? `/?item=${ev.loop_id}` : "/" } : null,
    last_check: beat?.last ?? null,
    next_check: beat?.next ?? null,
    check_late: beat?.late ?? false,
    next_brief: brief,
    away,
    mode: profile ? activeMode(profile) : null,
    // Ready-made short strings for tiny surfaces (lock screen), Pacific time.
    labels: {
      next_check: beat ? dayLabel(beat.next) : null,
      last_check: beat?.last ? fmtTime(beat.last) : null,
      next_brief: brief ? dayLabel(brief) : null,
      away_until: away?.until ? fmtTime(away.until) : null,
    },
    open: needs > 0 ? "/triage" : "/brief",
  }, { headers: { "Cache-Control": "no-store" } });
}
