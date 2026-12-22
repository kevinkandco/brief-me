import { sql, USER_ID, getProfile, activeMode, type BriefSchedule } from "@/lib/db";
import { heartbeat, fmtTime } from "@/lib/away";
import { calendarWhileAway } from "@/lib/calendar";
import { due } from "@/lib/checkback";
import { titleNow } from "@/lib/comesback";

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
 * a calm state (calm / look / now), counts for the Mac app, the latest interrupt, today's check-ins, the next check and brief.
 * Keep it cheap: it's polled.
 */
export async function GET() {
  const db = sql();
  // A block Kevin held from home or Calendar starts here too: the Mac app and phone widget poll this.
  await import("@/lib/blocks").then((m) => m.startDueBlock()).catch(() => null);
  const [ev] = await db<{ id: string; summary: string; reason: string | null; loop_id: string | null; created_at: Date }[]>`
    select id, summary, reason, loop_id, created_at from events
    where user_id = ${USER_ID} and type = 'notified' and created_at > now() - interval '24 hours'
    order by created_at desc limit 1`;
  const [n] = await db<{ n: number; urgent: number }[]>`
    select count(*)::int as n, count(*) filter (where urgency = 'now')::int as urgent
    from loops where user_id = ${USER_ID}
    and ((kind <> 'they_owe' and (status = 'open' or (status = 'snoozed' and snooze_until <= now()))) or ${due()}) and coalesce(context->>'ahead','') = ''`;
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
  // A brief written in the last 3 hours is a "drop": surfaces can offer it front and centre.
  const [drop] = await db<{ id: string; kind: string; created_at: Date; chars: number }[]>`
    select id, kind, created_at, coalesce(length(spoken_text), length(body_md), 0)::int as chars from briefs
    where user_id = ${USER_ID} and created_at > now() - interval '3 hours' order by created_at desc limit 1`.catch(() => []);
  // The one thing that needs Kevin most, in the same order as triage, so a widget can name it instead of counting.
  const [top] = (n?.n ?? 0) > 0 ? await db<{ id: string; title: string; counterparty: string | null; urgency: string; kind: string; status: string; source: string | null; first_seen_at: Date; context: unknown }[]>`
    select id, title, counterparty, urgency, kind, status, source, first_seen_at, context from loops where user_id = ${USER_ID}
    and ((kind <> 'they_owe' and (status = 'open' or (status = 'snoozed' and snooze_until <= now()))) or ${due()}) and coalesce(context->>'ahead','') = ''
    order by case urgency when 'now' then 0 when 'today' then 1 else 2 end, due_at nulls last, first_seen_at limit 1`.catch(() => []) : [];
  // Next meeting with other people in the next 12 hours (the calendar read is cached, so polling stays cheap).
  const now = new Date();
  const cal = await Promise.race([
    calendarWhileAway(new Date(now.getTime() - 60 * 60_000), new Date(now.getTime() + 12 * 3600_000)).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 2500)),
  ]);
  const meet = cal?.events.find((e) => !e.allDay && e.kind === "meeting" && (e.start > now || (e.end && e.end > now && e.start <= now)));
  const needs = n?.n ?? 0;
  const urgent = n?.urgent ?? 0;
  // Today's check-ins (Pacific day), for the heartbeat strip. Live 1-min polls and open-checks aren't check-ins.
  const runs = await db<{ created_at: Date }[]>`
    select created_at from events where user_id = ${USER_ID} and type = 'run'
    and summary !~ '^(Live |voicing:)' and summary <> 'open-check'
    and created_at >= (date_trunc('day', now() at time zone ${TZ}) at time zone ${TZ})
    order by created_at limit 60`.catch(() => []);
  return Response.json({
    needs,
    urgent,
    // Calm state for glanceable surfaces, so they never need to show a count:
    // calm = nothing waiting on Kevin; look = something's worth a look when convenient; now = something urgent.
    state: urgent > 0 ? "now" : needs > 0 ? "look" : "calm",
    runs_today: runs.map((r) => r.created_at),
    interrupt: ev ? { id: ev.id, summary: ev.summary, reason: ev.reason, at: ev.created_at, path: ev.loop_id ? `/needs?open=${ev.loop_id}` : "/" } : null,
    last_check: beat?.last ?? null,
    next_check: beat?.next ?? null,
    check_late: beat?.late ?? false,
    next_brief: brief,
    brief_drop: drop ? { id: drop.id, kind: drop.kind, at: drop.created_at, label: fmtTime(drop.created_at), minutes: Math.max(1, Math.round(drop.chars / 900)) } : null,
    // What a glanceable surface can say in words. Titles only, never counts.
    top: top ? { title: titleNow(top), who: top.counterparty, urgency: top.urgency, path: `/needs?open=${top.id}` } : null,
    next_meeting: meet ? {
      title: meet.title, at: meet.start, end: meet.end, label: fmtTime(meet.start), people: meet.people ?? [],
      now: meet.start <= now, in_min: Math.round((meet.start.getTime() - now.getTime()) / 60_000),
    } : null,
    away,
    mode: profile ? activeMode(profile) : null,
    // Ready-made short strings for tiny surfaces (lock screen), Pacific time.
    labels: {
      next_check: beat ? dayLabel(beat.next) : null,
      last_check: beat?.last ? fmtTime(beat.last) : null,
      next_brief: brief ? dayLabel(brief) : null,
      away_until: away?.until ? fmtTime(away.until) : null,
    },
    // Calm → brief → triage: a fresh brief comes first, then triage if anything waits.
    open: drop ? "/brief" : needs > 0 ? "/triage" : "/",
  }, { headers: { "Cache-Control": "no-store" } });
}
