import { createHash } from "crypto";
import { sql, USER_ID } from "./db";
import { ptAt, ptParts } from "./week";
import { activeGoals, goalMatcher, goalsReady, listGoals, type Goal } from "./goals";
import { isSlipping } from "./focus";
import { macClaudeTime } from "./timespent";
import { scorecard, type Plan, type PlanTask } from "./firewall";
import { calendarWhileAway, type Away } from "./calendar";
import { voiceText, type Mark } from "./audio";

/**
 * Your week, looking back (Paper "Your week, looking back (Dec 10)", Pa14).
 *
 * Kevin, Dec 10: no "weekly wrap", no ritual, no button to end the week. People are always somewhat online,
 * so Brief Me just notices the week winding down (the last call is over and you've gone quiet on the last
 * workday, or it's the weekend) and has the look-back ready. If you keep working, it waits. A week you were
 * away for folds into the next brief instead.
 *
 * Everything is computed from data Brief Me already has, with no model call:
 *  - time against goals: task-tool timers (plan snapshots: minutes spent/planned per task, tied to a goal by
 *    its channel, project or objective) and hands-on Claude Code time on the Mac, by project;
 *  - got done / slipped: loops closed this week and plan tasks done; open items going quiet or rolling over;
 *  - what I kept out: the scorecard (pings held, interrupts and whether they were right, misses);
 *  - still waiting on others, what Claude did, and next week's shape from the calendar.
 * The check-in can sharpen the headline and the hours per goal with save_lookback (it sees more sources).
 * Audio is voiced only when someone presses Listen.
 */

const TZ = "America/Los_Angeles";
const DAY = 86_400_000;

export type Tone = "ahead" | "behind" | "even" | "untied";
export type GoalTime = { id: string | null; name: string; hours: number; planned: number | null; tone: Tone; line: string | null };
export type DoneRow = { id: string | null; title: string; source: string | null; goal: string | null; url: string | null };
export type SlipRow = { id: string | null; title: string; why: string; source: string | null; url: string | null };
export type WaitRow = { id: string; name: string | null; subject: string; quiet: number; source: string | null; url: string | null; nudge: boolean };
export type NextDay = { ymd: string; label: string; meetings: number; hours: number; first: string | null };
export type WeekData = {
  week_start: string;
  range: string;
  live: boolean;
  goals: GoalTime[];
  total_hours: number;
  done: DoneRow[];
  done_total: number;
  slipped: SlipRow[];
  kept: { hours_back: number; pings: number; interrupts: number; right: number; misses: { title: string }[]; days: { day: string; minutes: number; ping: boolean; miss: boolean }[] };
  waiting: WaitRow[];
  claude: string[];
  next: { days: NextDay[]; suggest: { ymd: string; start: string; end: string; label: string; goal: string | null } | null };
  headline: string;
  summary: string;
  quiet_since: string | null;
};
export type Lookback = { id: string | null; week_start: string; data: WeekData; headline: string; spoken_text: string; chapters: Mark[]; seen_at: Date | null; created_at: Date | null; has_audio: boolean };

const ymdOf = (d: Date | number) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
const clock = (d: Date | number) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
const short = (d: Date | number) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
const weekdayOf = (d: Date | number) => new Date(d).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });
const r1 = (n: number) => Math.round(n * 10) / 10;
const rangeOf = (start: Date) => {
  const fri = new Date(start.getTime() + 4 * DAY + 12 * 3600_000), a = short(start), b = short(fri);
  return a.split(" ")[0] === b.split(" ")[0] ? `${a} – ${b.split(" ")[1]}` : `${a} – ${b}`;
};
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** Monday 00:00 Pacific of the week `now` falls in. */
export function weekStart(now = new Date()): Date {
  const { dow } = ptParts(now);
  return ptAt(now, (dow + 6) % 7, 0);
}
/** Monday 00:00 Pacific for a YYYY-MM-DD (any day of that week). */
export function weekOf(ymd: string): Date {
  return weekStart(new Date(`${ymd}T19:00:00Z`)); // noon-ish Pacific, safely inside the day
}

let ready: boolean | null = null;
/** True once migration 0022 (lookbacks) is applied. The page computes the week live without it. */
export async function lookbacksReady(): Promise<boolean> {
  if (ready) return true;
  const [r] = await sql()<{ ok: boolean }[]>`select to_regclass('public.lookbacks') is not null as ok`.catch(() => [{ ok: false }]);
  ready = !!r?.ok;
  return ready;
}

// ---------- computing a week ----------

type Snap = { day: string; source: string; plan: Plan };

/** The last snapshot per task tool per day in the week. */
async function weekPlans(from: Date, to: Date): Promise<Snap[]> {
  const snaps = await sql()<Snap[]>`
    select distinct on (source, day) to_char(day, 'YYYY-MM-DD') as day, source, plan from plan_snapshots
    where user_id = ${USER_ID} and day >= ${ymdOf(from)}::date and day < ${ymdOf(to)}::date
    order by source, day, created_at desc`.catch(() => []);
  // Tasks Brief Me keeps itself (lib/tasks.ts), on the day they were planned for or finished.
  const own = await sql()<{ day: string; id: string; title: string; done: boolean; minutes: number | null; spent: number; area: string | null; goal: string | null; url: string | null; origin: string | null }[]>`
    select to_char(coalesce((done_at at time zone 'America/Los_Angeles')::date, day), 'YYYY-MM-DD') as day, id, title, status = 'done' as done, minutes, spent, area, goal, url, origin from tasks
    where user_id = ${USER_ID} and status in ('open', 'done') and coalesce((done_at at time zone 'America/Los_Angeles')::date, day) >= ${ymdOf(from)}::date
      and coalesce((done_at at time zone 'America/Los_Angeles')::date, day) < ${ymdOf(to)}::date`.catch(() => []);
  const ids = new Set(own.map((t) => t.id));
  const days = [...new Set(own.map((t) => t.day))];
  return [
    ...snaps.map((s) => ({ ...s, plan: { ...s.plan, tasks: (s.plan?.tasks ?? []).filter((t) => !ids.has(t.id ?? t.title)) } })),
    ...days.map((day) => ({ day, source: "briefme", plan: { tasks: own.filter((t) => t.day === day).map((t) => ({ id: t.id, title: t.title, done: t.done, minutes_planned: t.minutes, minutes_spent: t.spent, project: t.area, objective: t.goal, url: t.url })) } as Plan })),
  ];
}

const taskLike = (t: PlanTask) => ({ title: t.title, context: { project: t.project ?? undefined, task: { title: t.title, project: t.project ?? undefined, objective: t.objective ?? undefined } } });

/** Lowercase words that mark a goal: its name's longer words and aliases. Loose fallback for task titles. */
function looseMatch(goals: Goal[]) {
  const live = activeGoals(goals);
  const words = live.map((g) => ({ g, w: [...g.name.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 4 && !["round", "users", "steady", "build", "launch"].includes(x)), ...g.aliases.filter((a) => a.length > 3 && !a.includes("@"))] }));
  return (text: string): Goal | null => {
    const t = text.toLowerCase();
    for (const { g, w } of words) if (w.some((x) => t.includes(x))) return g;
    return null;
  };
}

export async function computeWeek(start: Date, now = new Date()): Promise<WeekData> {
  const end = new Date(Math.min(start.getTime() + 7 * DAY, now.getTime()));
  const weekEnd = new Date(start.getTime() + 7 * DAY);
  const live = now.getTime() < weekEnd.getTime();
  const db = sql();
  const goals = await listGoals().catch(() => [] as Goal[]);
  const match = goalMatcher(goals);
  const loose = looseMatch(goals);
  const goalOf = (it: Parameters<typeof match>[0], text = "") => { const m = match(it); if (m) return m.name; return text ? loose(text)?.name ?? null : null; };

  // --- time against goals: task timers + Claude Code on the Mac (the larger of the two per goal, so the same
  // hours aren't counted twice when you time a task you did in Claude Code).
  const snaps = await weekPlans(start, weekEnd);
  // Tasks settled as no goal, or still a guess: a shared word doesn't count them.
  const loosely = new Set((await db<{ id: string }[]>`select id from tasks where user_id = ${USER_ID} and (goal_by = 'guess' or (goal_by is not null and goal is null))`.catch(() => [])).map((r) => r.id));
  const timer = new Map<string, number>(), planned = new Map<string, number>(), mac = new Map<string, number>();
  let timerUntied = 0, macUntied = 0;
  const seenDone = new Map<string, DoneRow>();
  const lastTasks = new Map<string, { t: PlanTask; source: string; day: string }>();
  for (const s of snaps) {
    for (const t of s.plan?.tasks ?? []) {
      const g = t.id && loosely.has(t.id) ? null : goalOf(taskLike(t), `${t.title} ${t.project ?? ""}`);
      const spent = (t.minutes_spent ?? 0) / 60, plan = (t.minutes_planned ?? 0) / 60;
      if (g) { timer.set(g, (timer.get(g) ?? 0) + spent); planned.set(g, (planned.get(g) ?? 0) + plan); } else timerUntied += spent;
      const key = (t.id ?? t.title).toLowerCase();
      if (t.done) seenDone.set(key, { id: null, title: t.title, source: s.source, goal: g, url: t.url ?? null });
      lastTasks.set(key, { t, source: s.source, day: s.day });
    }
  }
  for (const m of await macClaudeTime(start).catch(() => [])) {
    const g = goalOf({ title: m.project, context: { project: m.project } }, m.project);
    if (g) mac.set(g, (mac.get(g) ?? 0) + m.hours); else macUntied += m.hours;
  }
  const live_ = activeGoals(goals);
  const rows: GoalTime[] = live_.map((g) => {
    const sat = g.sits.filter((x) => Date.parse(x.at) >= start.getTime() && Date.parse(x.at) < weekEnd.getTime()).reduce((n, x) => n + x.min, 0) / 60; // Focus and calendar time that counted
    const hours = r1(Math.max(timer.get(g.name) ?? 0, mac.get(g.name) ?? 0, sat));
    const p = planned.get(g.name);
    return { id: g.id, name: g.name, hours, planned: p ? r1(p) : null, tone: "even" as Tone, line: g.stateLine };
  });
  // Tone: the check-in's state wins; else hours against plan. Only ONE goal is orange: the push goal furthest behind.
  for (const r of rows) {
    const g = live_.find((x) => x.id === r.id)!;
    if (g.state === "ahead") r.tone = "ahead";
    else if (g.state === "behind" || g.state === "quiet") r.tone = "behind";
    else if (r.planned && r.hours < r.planned * 0.7) { if (!g.plan && !g.rhythm) r.tone = "behind"; } // a goal with a plan only turns orange when it goes quiet
    else if (r.planned && r.hours > r.planned * 1.1) r.tone = "ahead";
    else if (!r.planned && r.hours >= 10) r.tone = "ahead";
  }
  const behind = rows.filter((r) => r.tone === "behind").sort((a, b) => {
    const pa = live_.find((x) => x.id === a.id)?.push === "push" ? 0 : 1, pb = live_.find((x) => x.id === b.id)?.push === "push" ? 0 : 1;
    return pa - pb || (a.hours - (a.planned ?? 0)) - (b.hours - (b.planned ?? 0));
  });
  for (const r of behind.slice(1)) r.tone = "even";
  for (const r of rows) if (!r.line) {
    r.line = r.tone === "behind" ? (r.planned ? `${r.hours}h of ${r.planned} planned` : r.hours ? `Only ${r.hours}h this week` : "No time this week")
      : r.tone === "ahead" ? (r.planned ? `${r.hours}h, ${r1(r.hours - r.planned)}h over plan` : `${r.hours}h, the most of any goal`)
      : r.planned ? `${r.hours}h of ${r.planned} planned` : `${r.hours}h`;
  }
  rows.sort((a, b) => b.hours - a.hours);
  const untied = r1(timerUntied + macUntied);
  if (untied > 0) rows.push({ id: null, name: "Not tied to a goal", hours: untied, planned: null, tone: "untied", line: null });
  const total = r1(rows.reduce((a, r) => a + r.hours, 0));

  // --- got done: items you closed this week (not Claude's) + plan tasks checked off.
  const closed = await db<{ id: string; title: string; source: string | null; source_url: string | null; counterparty: string | null; context: Record<string, unknown> | null }[]>`
    select id, title, source, source_url, counterparty, context from loops
    where user_id = ${USER_ID} and status = 'closed' and kind in ('you_owe','prep') and closed_at >= ${start} and closed_at < ${end}
      and coalesce(source,'') not in ('claude','codex') and coalesce(closed_reason,'') not ilike '%auto%'
    order by closed_at desc limit 80`.catch(() => []);
  for (const l of closed) {
    const key = l.title.toLowerCase();
    if (!seenDone.has(key)) seenDone.set(key, { id: l.id, title: l.title, source: l.source, goal: goalOf(l as never, l.title), url: l.source_url });
  }
  const doneAll = [...seenDone.values()];
  doneAll.sort((a, b) => (b.goal ? 1 : 0) - (a.goal ? 1 : 0));

  // --- slipped: open items going quiet or flagged slipping, and plan tasks that kept rolling over.
  const open = await db<{ id: string; title: string; source: string | null; source_url: string | null; context: Record<string, unknown> | null; first_seen_at: Date }[]>`
    select id, title, source, source_url, context, first_seen_at from loops
    where user_id = ${USER_ID} and status in ('open','snoozed') and kind in ('you_owe','prep')
      and (coalesce(context->>'ahead','') <> '' or context ? 'slipping')
    order by last_seen_at desc limit 30`.catch(() => []);
  const slipped: SlipRow[] = [];
  for (const l of open) {
    if (!isSlipping(l.context as never)) continue;
    const s = l.context?.slipping;
    const why = typeof s === "string" ? s : typeof s === "object" && s && "why" in s ? String((s as { why: unknown }).why) : typeof l.context?.ahead === "string" ? String(l.context.ahead) : `Open since ${short(l.first_seen_at)}`;
    slipped.push({ id: l.id, title: l.title, why, source: l.source, url: l.source_url });
  }
  for (const { t, source } of lastTasks.values()) {
    if (t.done || (t.rolled_over_days ?? 0) < 3 || slipped.some((x) => x.title.toLowerCase() === t.title.toLowerCase())) continue;
    slipped.push({ id: null, title: t.title, why: `Rolled over ${t.rolled_over_days} days`, source, url: t.url ?? null });
  }

  // --- what I kept out.
  const sc = await scorecard(7).catch(() => null);
  const misses = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type = 'missed' and created_at >= ${start} and created_at < ${end} order by created_at limit 5`.catch(() => []);
  const kept = {
    hours_back: sc ? Math.round(sc.time_back.minutes / 60) : 0, pings: sc?.time_back.pings ?? 0,
    interrupts: sc?.interrupts ?? 0, right: sc?.interrupts_right ?? 0,
    misses: misses.map((m) => ({ title: m.summary.replace(/^Kept out but you wanted it:\s*/i, "") })),
    days: (sc?.time_back.by_day ?? []).filter((d) => d.day >= ymdOf(start) && d.day < ymdOf(weekEnd)),
  };

  // --- still waiting on others (people, not agents), quiet the longest first.
  const waits = await db<{ id: string; title: string; counterparty: string | null; source: string | null; source_url: string | null; last_seen_at: Date }[]>`
    select id, title, counterparty, source, source_url, last_seen_at from loops
    where user_id = ${USER_ID} and status in ('open','waiting') and kind = 'they_owe' and coalesce(source,'') not in ('claude','codex')
    order by last_seen_at asc limit 6`.catch(() => []);
  const waiting: WaitRow[] = waits.map((w) => ({
    id: w.id, name: w.counterparty ? w.counterparty.replace(/\s*<[^>]+>/, "").replace(/"/g, "").split(/\s+/)[0] : null, subject: w.title,
    quiet: Math.floor((now.getTime() - new Date(w.last_seen_at).getTime()) / DAY), source: w.source, url: w.source_url, nudge: !!w.counterparty,
  }));

  // --- what Claude did: three plain lines.
  const [c] = await db<{ shipped: number; started: number; stale: number; agents: number }[]>`
    select count(*) filter (where status = 'closed' and closed_at >= ${start} and closed_at < ${end})::int as shipped,
           count(*) filter (where first_seen_at >= ${start} and first_seen_at < ${end})::int as started,
           count(*) filter (where status in ('open','waiting') and last_seen_at < ${new Date(now.getTime() - 3 * DAY)})::int as stale,
           (select count(*)::int from dispatches d where d.user_id = ${USER_ID} and d.status in ('done','accepted','edited') and coalesce(d.finished_at, d.created_at) >= ${start}) as agents
    from loops where user_id = ${USER_ID} and source in ('claude','codex')`.catch(() => [{ shipped: 0, started: 0, stale: 0, agents: 0 }]);
  const claude: string[] = [];
  if (c.shipped) claude.push(`Finished ${c.shipped} ${c.shipped === 1 ? "thing" : "things"} you started with Claude${c.agents ? `, ${c.agents} of them handed off from here` : ""}.`);
  if (c.started) claude.push(`You started ${c.started} Claude ${c.started === 1 ? "session" : "sessions"} this week.`);
  if (c.stale) claude.push(`${c.stale} ${c.stale === 1 ? "session has" : "sessions have"} gone quiet for 3+ days. Close or pick ${c.stale === 1 ? "it" : "them"} up Monday.`);

  // --- next week's shape: meeting load per weekday and one window for the goal that's behind.
  const nextMon = new Date(weekEnd.getTime());
  const cal = await calendarWhileAway(nextMon, new Date(nextMon.getTime() + 5 * DAY)).catch(() => ({ events: [] as Away[], source: "none" as const }));
  const days: NextDay[] = [];
  let suggest: WeekData["next"]["suggest"] = null;
  const focusGoal = rows.find((r) => r.tone === "behind") ?? null;
  for (let i = 0; i < 5; i++) {
    const d0 = new Date(nextMon.getTime() + i * DAY + 12 * 3600_000);
    const ymd = ymdOf(d0);
    const evs = cal.events.filter((e) => !e.allDay && e.kind !== "ooo" && ymdOf(e.start) === ymd);
    const hours = r1(evs.reduce((a, e) => a + ((e.end?.getTime() ?? e.start.getTime() + 1800_000) - e.start.getTime()) / 3600_000, 0));
    days.push({ ymd, label: `${weekdayOf(d0)} ${short(d0).split(" ")[1]}`, meetings: evs.length, hours, first: evs[0] ? clock(evs[0].start) : null });
  }
  if (focusGoal && cal.source === "google") {
    // The morning with the most open time between 9 and 12, two hours if it fits.
    let best: { ymd: string; s: number; e: number } | null = null;
    for (const d of days) {
      const nine = nextMon.getTime() + days.indexOf(d) * DAY + 9 * 3600_000;
      const noon = nine + 3 * 3600_000;
      const busy = cal.events.filter((e) => !e.allDay && e.start.getTime() < noon && (e.end?.getTime() ?? e.start.getTime() + 1800_000) > nine)
        .map((e) => [Math.max(e.start.getTime(), nine), Math.min(e.end?.getTime() ?? e.start.getTime() + 1800_000, noon)] as [number, number]).sort((a, b) => a[0] - b[0]);
      let cur = nine;
      for (const [s, e] of [...busy, [noon, noon] as [number, number]]) {
        if (s - cur >= 90 * 60_000 && (!best || s - cur > best.e - best.s)) best = { ymd: d.ymd, s: cur, e: Math.min(s, cur + 2 * 3600_000) };
        cur = Math.max(cur, e);
      }
    }
    if (best) suggest = { ymd: best.ymd, start: new Date(best.s).toISOString(), end: new Date(best.e).toISOString(), goal: focusGoal.name, label: `${weekdayOf(best.s)} ${clock(best.s)}–${clock(best.e)} is open. Hold it for ${focusGoal.name.replace(/\s*\(.*\)$/, "")}?` };
  }

  // --- the words: one headline, two sentences.
  const ahead = rows.find((r) => r.tone === "ahead");
  const nm = (r: GoalTime) => r.name.replace(/\s*\(.*\)$/, "");
  const headline = ahead && focusGoal ? `${nm(ahead)} is ahead. ${nm(focusGoal)} is falling behind.`
    : focusGoal ? `${nm(focusGoal)} is falling behind.`
    : ahead ? `${nm(ahead)} is ahead, and nothing fell behind.`
    : doneAll.length ? `${doneAll.length} ${doneAll.length === 1 ? "thing" : "things"} done${slipped.length ? `, ${slipped.length} slipped` : ""}.` : "A quiet week.";
  const s1 = total ? `${total} hours went into your work${rows[0] && rows[0].id ? `, most of it on ${nm(rows[0])}` : ""}.` : "";
  const s2 = focusGoal && suggest ? `${suggest.label.split(".")[0]}, which would help ${nm(focusGoal)}.` : slipped.length ? `${slipped.length} ${slipped.length === 1 ? "thing" : "things"} slipped; move them or let them go.` : kept.pings ? `I held ${kept.pings} pings so you didn't have to look.` : "";
  const summary = [s1, s2].filter(Boolean).join(" ");

  // When you went quiet: your last action or Claude Code activity this week.
  const [q] = await db<{ at: Date | null }[]>`
    select greatest(
      (select max(created_at) from actions where user_id = ${USER_ID} and via <> 'auto' and created_at < ${end}),
      (select max(last_seen_at) from loops where user_id = ${USER_ID} and dedupe_key ~ '^(claude|codex)-local:' and last_seen_at < ${end})) as at`.catch(() => [{ at: null }]);

  return {
    week_start: ymdOf(start), range: rangeOf(start),
    live, goals: rows, total_hours: total, done: doneAll.slice(0, 12), done_total: doneAll.length, slipped: slipped.slice(0, 6), kept, waiting, claude,
    next: { days, suggest }, headline, summary, quiet_since: q?.at ? new Date(q.at).toISOString() : null,
  };
}

/** The spoken version, in five parts, with chapter marks as character offsets. */
export function spokenWeek(d: WeekData): { text: string; marks: Mark[] } {
  const parts: [string, string, string][] = [];
  parts.push(["week", "Your week", `Your week, ${d.range}. ${d.headline} ${d.summary}`]);
  const g = d.goals.filter((x) => x.id);
  if (g.length) parts.push(["goals", "Time against your goals", g.filter((x) => x.hours || x.tone === "behind").map((x) => `${x.name}: ${x.line ?? `${x.hours} hours`}.`).join(" ") + (d.goals.find((x) => !x.id) ? ` About ${d.goals.find((x) => !x.id)!.hours} hours weren't tied to a goal.` : "")]);
  const doneLine = d.done_total ? `You got ${d.done_total} ${d.done_total === 1 ? "thing" : "things"} done, including ${d.done.slice(0, 3).map((x) => x.title).join("; ")}.` : "Nothing got checked off this week.";
  const slipLine = d.slipped.length ? ` ${d.slipped.length} slipped: ${d.slipped.slice(0, 3).map((x) => `${x.title}: ${x.why}`).join("; ")}. Move them to next week or let them go.` : " Nothing slipped.";
  parts.push(["done", "Got done, and what slipped", doneLine + slipLine]);
  parts.push(["kept", "What I kept out", `${d.kept.pings ? `I gave you back about ${d.kept.hours_back} hours by holding ${d.kept.pings} pings. ` : ""}${d.kept.interrupts ? `I interrupted you ${d.kept.interrupts} ${d.kept.interrupts === 1 ? "time" : "times"}, and ${d.kept.right} ${d.kept.right === 1 ? "was" : "were"} worth it.` : "I didn't interrupt you once."}${d.kept.misses.length ? ` I missed ${d.kept.misses.length}: ${d.kept.misses.map((m) => m.title).join("; ")}.` : ""}${d.waiting.length ? ` Still waiting on ${d.waiting.length} ${d.waiting.length === 1 ? "person" : "people"}; I'll draft nudges for Monday.` : ""}`]);
  const busiest = [...d.next.days].sort((a, b) => b.hours - a.hours)[0];
  parts.push(["next", "Next week", `${busiest && busiest.hours ? `${busiest.label} is your busiest day, with ${busiest.meetings} meetings.` : "Next week looks open."}${d.next.suggest ? ` ${d.next.suggest.label}` : ""} That's the week. Nothing needs you now.`]);
  let text = "";
  const marks: Mark[] = [];
  for (const [key, title, body] of parts) { marks.push({ key, title, start: text.length ? text.length + 1 : 0 }); text = text ? `${text} ${body}` : body; }
  return { text, marks };
}

// ---------- noticing the week winding down (no schedule, no button) ----------

/**
 * Is the week winding down now? Friday (or the last workday on the calendar) once the last call is over and
 * you've been quiet for an hour; any time on the weekend. If you keep working, it waits. A week you were
 * on vacation for is skipped (it folds into the next brief).
 */
export async function windingDown(now = new Date()): Promise<{ due: boolean; why: string }> {
  const { dow, h } = ptParts(now);
  if (dow >= 1 && dow <= 4) return { due: false, why: "midweek" };
  const start = weekStart(now);
  const db = sql();
  const [vac] = await db<{ days: number }[]>`
    select coalesce(sum(extract(epoch from (least(coalesce(ended_at, planned_until, now()), ${new Date(start.getTime() + 5 * DAY)}) - greatest(started_at, ${start})))) / 86400, 0)::float as days
    from away_sessions where user_id = ${USER_ID} and mode = 'vacation' and coalesce(ended_at, planned_until, now()) > ${start} and started_at < ${new Date(start.getTime() + 5 * DAY)}`.catch(() => [{ days: 0 }]);
  if ((vac?.days ?? 0) >= 3) return { due: false, why: "away most of the week" };
  if (dow === 6 || dow === 0) return { due: true, why: "weekend" };
  if (h < 14) return { due: false, why: "too early on the last workday" };
  // Last call of the day over at least 45 minutes ago.
  const cal = await calendarWhileAway(now, ptAt(now, -1, 0)).catch(() => ({ events: [] as Away[] }));
  if (cal.events.some((e) => !e.allDay && e.kind === "meeting")) return { due: false, why: "a call is still coming" };
  const [last] = await db<{ at: Date | null }[]>`
    select greatest(
      (select max(created_at) from actions where user_id = ${USER_ID} and via <> 'auto'),
      (select max(last_seen_at) from loops where user_id = ${USER_ID} and dedupe_key ~ '^(claude|codex)-local:' and coalesce(context->>'auto','') <> '1')) as at`.catch(() => [{ at: null }]);
  const quietMin = last?.at ? (now.getTime() - new Date(last.at).getTime()) / 60_000 : 999;
  if (quietMin < 60) return { due: false, why: "still working" };
  return { due: true, why: `quiet ${Math.round(quietMin)} min after the last call` };
}

type Row = { id: string; week_start: string; data: WeekData; headline: string | null; spoken_text: string | null; chapters: Mark[] | null; seen_at: Date | null; created_at: Date; has_audio: boolean };
const toLookback = (r: Row): Lookback => ({ id: r.id, week_start: r.week_start, data: r.data, headline: r.headline ?? r.data.headline, spoken_text: r.spoken_text ?? "", chapters: r.chapters ?? [], seen_at: r.seen_at, created_at: r.created_at, has_audio: r.has_audio });
const COLS = (db: ReturnType<typeof sql>) => db`id, to_char(week_start, 'YYYY-MM-DD') as week_start, data, headline, spoken_text, chapters, seen_at, created_at, audio_mp3 is not null as has_audio`;

async function write(start: Date, d: WeekData) {
  const db = sql();
  const { text, marks } = spokenWeek(d);
  const [r] = await db<Row[]>`
    insert into lookbacks (user_id, week_start, data, headline, spoken_text, chapters)
    values (${USER_ID}, ${ymdOf(start)}::date, ${db.json(d as never)}, ${d.headline}, ${text}, ${db.json(marks as never)})
    on conflict (user_id, week_start) do update set data = excluded.data, headline = excluded.headline, spoken_text = excluded.spoken_text, chapters = excluded.chapters, updated_at = now()
    returning ${COLS(db)}`;
  return toLookback(r);
}

/** Build this week's look-back once the week winds down. Cheap to call often: midweek it returns at once. */
export async function ensureLookback(now = new Date()): Promise<Lookback | null> {
  const { dow } = ptParts(now);
  if (dow >= 1 && dow <= 4) return null;
  if (!(await lookbacksReady())) return null;
  const start = weekStart(now);
  const [have] = await sql()<Row[]>`select ${COLS(sql())} from lookbacks where user_id = ${USER_ID} and week_start = ${ymdOf(start)}::date`;
  if (have) return toLookback(have);
  const w = await windingDown(now);
  if (!w.due) return null;
  const d = await computeWeek(start, now);
  if (!d.done_total && !d.total_hours) return null; // nothing happened: nothing to look back on
  const lb = await write(start, { ...d, live: false });
  await sql()`insert into events (user_id, type, summary) values (${USER_ID}, 'run', ${`Look-back: ${d.headline} (${w.why})`})`.catch(() => null);
  return lb;
}

/** A stored week, or (for the current week, or before migration 0022) the week computed live. */
export async function getWeek(ymd?: string | null, now = new Date()): Promise<Lookback> {
  const start = ymd ? weekOf(ymd) : weekStart(now);
  if (await lookbacksReady()) {
    const [r] = await sql()<Row[]>`select ${COLS(sql())} from lookbacks where user_id = ${USER_ID} and week_start = ${ymdOf(start)}::date`;
    if (r) return toLookback(r);
  }
  const d = await computeWeek(start, now);
  const { text, marks } = spokenWeek(d);
  return { id: null, week_start: d.week_start, data: d, headline: d.headline, spoken_text: text, chapters: marks, seen_at: null, created_at: null, has_audio: false };
}

/** The last stored look-back, for the home card. */
export async function latestLookback(): Promise<Lookback | null> {
  if (!(await lookbacksReady())) return null;
  const [r] = await sql()<Row[]>`select ${COLS(sql())} from lookbacks where user_id = ${USER_ID} order by week_start desc limit 1`;
  return r ? toLookback(r) : null;
}

export async function markLookbackSeen(id: string) {
  await sql()`update lookbacks set seen_at = coalesce(seen_at, now()) where id = ${id} and user_id = ${USER_ID}`.catch(() => null);
}

/** Month zoom: hours per goal for the last five weeks (stored weeks; the current week live). */
export async function monthView(now = new Date()): Promise<{ weeks: { ymd: string; label: string }[]; goals: { id: string | null; name: string; tone: Tone; hours: (number | null)[]; planned: (number | null)[] }[] }> {
  const cur = weekStart(now);
  const starts = Array.from({ length: 5 }, (_, i) => new Date(cur.getTime() - (4 - i) * 7 * DAY));
  const stored = (await lookbacksReady())
    ? await sql()<{ week_start: string; data: WeekData }[]>`select to_char(week_start, 'YYYY-MM-DD') as week_start, data from lookbacks where user_id = ${USER_ID} and week_start >= ${ymdOf(starts[0])}::date`
    : [];
  const byWeek = new Map(stored.map((s) => [s.week_start, s.data]));
  const datas: (WeekData | null)[] = [];
  for (const s of starts) {
    const k = ymdOf(s);
    datas.push(byWeek.get(k) ?? (s.getTime() === cur.getTime() ? await computeWeek(s, now).catch(() => null) : null));
  }
  const goals = activeGoals(await listGoals().catch(() => []));
  const latest = datas[datas.length - 1];
  return {
    weeks: starts.map((s) => ({ ymd: ymdOf(s), label: short(s) })),
    goals: [...goals.map((g) => ({ id: g.id, name: g.name })), { id: null, name: "Not tied to a goal" }].map((g) => ({
      ...g,
      tone: (latest?.goals.find((x) => x.name === g.name)?.tone ?? (g.id ? "even" : "untied")) as Tone,
      hours: datas.map((d) => (d ? d.goals.find((x) => x.name === g.name)?.hours ?? 0 : null)),
      planned: datas.map((d) => (d ? d.goals.find((x) => x.name === g.name)?.planned ?? null : null)),
    })),
  };
}

/** The check-in sees more than the app (every connector): it can sharpen the words and the hours per goal. */
export async function saveLookback(input: { headline?: string | null; summary?: string | null; goals?: { name: string; hours: number; planned?: number | null; line?: string | null }[] }, now = new Date()) {
  if (!(await lookbacksReady())) return { ok: false, error: "Migration 0022 (lookbacks) isn't applied yet." };
  const start = weekStart(now);
  const base = (await getWeek(ymdOf(start), now)).data;
  const d: WeekData = { ...base, headline: input.headline?.trim() || base.headline, summary: input.summary?.trim() || base.summary };
  if (input.goals?.length) {
    d.goals = d.goals.map((g) => {
      const x = input.goals!.find((y) => y.name.toLowerCase() === g.name.toLowerCase());
      if (!x) return g;
      const hours = r1(x.hours), plan = x.planned ?? g.planned;
      return { ...g, hours, planned: plan, line: x.line ?? (plan ? `${hours}h of ${plan} planned` : `${hours}h`) };
    });
    d.total_hours = r1(d.goals.reduce((a, r) => a + r.hours, 0));
  }
  const lb = await write(start, d);
  return { ok: true, id: lb.id, week_start: lb.week_start, headline: lb.headline };
}

/** Voice a look-back on first Listen (and again if its words changed). */
export async function ensureLookbackAudio(id: string): Promise<boolean> {
  if (!process.env.ELEVENLABS_API_KEY) return false;
  const db = sql();
  const [cur] = await db<{ text: string | null; chapters: Mark[] | null; h: string | null; has: boolean }[]>`
    select spoken_text as text, chapters, audio_text_md5 as h, audio_mp3 is not null as has from lookbacks where id = ${id} and user_id = ${USER_ID}`;
  if (!cur?.text) return false;
  const hash = md5(cur.text);
  if (cur.has && cur.h === hash) return true;
  const [claimed] = await db<{ n: number }[]>`
    insert into events (user_id, type, summary) select ${USER_ID}, 'run', ${`voicing-week:${id}:${hash}`}
    where not exists (select 1 from events where type = 'run' and summary = ${`voicing-week:${id}:${hash}`} and created_at > now() - interval '4 minutes')
    returning 1 as n`;
  if (claimed) {
    try {
      const { audio, timed } = await voiceText(cur.text, cur.chapters?.length ? cur.chapters : null);
      await db`update lookbacks set audio_mp3 = ${audio}, audio_text_md5 = ${hash}, chapters = ${db.json((timed ?? cur.chapters ?? []) as never)} where id = ${id}`;
      return true;
    } catch (e) {
      console.error("week voice", e);
      return cur.has;
    }
  }
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const [x] = await db<{ h: string | null }[]>`select audio_text_md5 as h from lookbacks where id = ${id}`;
    if (x?.h === hash) return true;
  }
  return cur.has;
}

export const listenMinutes = (text: string) => Math.max(1, Math.round(text.split(/\s+/).length / 150));
