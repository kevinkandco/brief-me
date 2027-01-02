import { sql, USER_ID } from "./db";
import { activeGoals, goalMatcher, listGoals, mondayOf, patch, type Goal, type GoalStep, type GoalWeek } from "./goals";
import { byWords, fromStepKey, isEvenings, num, cap, stepKey, type GoalRowT, type GoalTagT, type GoalTone, type NoticedT } from "./goalline";

/**
 * How a goal is going this week (the Goals page, home, brief, Focus and Away all read it from here).
 * One number per goal. Orange only after two quiet days on a goal he made a plan for; the two spare days a week never
 * count against him, and missed time never piles up.
 */
const TZ = "America/Los_Angeles", DAY = 86_400_000;
const ymd = (d: Date | number | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
const hm = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ [AP]M/, "");
const sid = () => Math.random().toString(36).slice(2, 8);
const dow = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay();

export const weekNow = (g: Goal): GoalWeek | null => (g.week?.start === mondayOf() ? g.week : null);
const sitsThisWeek = (g: Goal) => { const m = mondayOf(); return new Set(g.sits.map((s) => ymd(s.at)).filter((d) => d >= m)).size; };
export const satToday = (g: Goal) => g.sits.some((s) => ymd(s.at) === ymd(Date.now()));

/** Whole days since he last moved it. Weekends are spare days on a plan of five days or fewer. Only goals with a plan can be quiet. */
export function quietDays(g: Goal, now = Date.now()): number {
  if (!g.plan || g.pausedAt) return 0;
  const moved = [...g.sits.map((s) => s.at), ...(g.week?.steps ?? []).map((s) => s.done_at).filter((x): x is string => !!x), g.plan.at].filter((x): x is string => !!x);
  const last = moved.length ? Math.max(...moved.map((x) => Date.parse(x))) : new Date(g.updatedAt).getTime();
  let n = 0;
  for (let t = last + DAY; ymd(t) < ymd(now); t += DAY) { const d = dow(ymd(t)); if (g.plan.days > 5 || (d !== 0 && d !== 6)) n++; if (n > 30) break; }
  return n;
}
export const isQuiet = (g: Goal) => quietDays(g) >= 2 && sitsThisWeek(g) < (g.plan?.days ?? 5);

/** Square color. hours: this week, when something tracked them. */
export function toneOf(g: Goal, hours = 0): GoalTone {
  if (isQuiet(g)) return "quiet";
  if (isEvenings(g.name)) return "even";
  return sitsThisWeek(g) > 0 || hours > 0 || weekNow(g)?.steps.some((s) => s.done_at) || (!g.plan && (g.state === "ahead" || g.state === "on_track")) ? "moving" : "even";
}
export const tagOf = (g: Goal, hours = 0): GoalTagT => ({ id: g.id, name: g.name, tone: toneOf(g, hours) });

/** Evenings this week (Mon to Fri) with no meeting and no Focus after 6, past ones as they were, coming ones as booked. */
export async function eveningsFree(): Promise<{ free: number; of: number } | null> {
  const { calendarWeek } = await import("./blocks");
  const w = await calendarWeek().catch(() => null);
  if (!w?.connected) return null;
  const late = (t: number) => Number(new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).slice(0, 2)) >= 18;
  const rows = await sql()<{ started_at: Date }[]>`
    select started_at from away_sessions where user_id = ${USER_ID} and mode = 'focus' and started_at > now() - interval '8 days'`.catch(() => []);
  const worked = new Set(rows.filter((r) => late(new Date(r.started_at).getTime())).map((r) => ymd(r.started_at)));
  const days = w.days.slice(0, 5);
  const free = days.filter((d) => !worked.has(d.ymd) && !d.held.some((h) => h.mode === "focus" && late(Date.parse(h.start))) && !d.meetings.some((m) => !m.free && m.people.length && late(m.start))).length;
  return { free, of: 5 };
}

/** Hours this week per goal id, from the same numbers as Look back. */
async function weekHours(): Promise<Map<string, { hours: number; planned: number | null }>> {
  const { getWeek } = await import("./lookback");
  const lb = await getWeek().catch(() => null);
  return new Map((lb?.data.goals ?? []).filter((g) => g.id).map((g) => [g.id!, { hours: g.hours, planned: g.planned }]));
}

/** Count hours only when there are enough of them to round. A short daily plan counts days. */
const byHours = (g: Goal, h?: { hours: number; planned: number | null }) => !!h?.planned && h.planned >= (g.plan ? 2 : 1);

/** "9 of 10 hours", "4 of 5 evenings", "2 of 5 days", or "Quiet 2 days". */
function metric(g: Goal, h: { hours: number; planned: number | null } | undefined, ev: { free: number; of: number } | null): string | null {
  const q = quietDays(g);
  if (isQuiet(g)) return `Quiet ${q} days`;
  if (isEvenings(g.name)) return ev ? `${ev.free} of ${ev.of} evenings` : null;
  if (byHours(g, h)) return `${Math.round(h!.hours)} of ${Math.round(h!.planned!)} ${Math.round(h!.planned!) === 1 ? "hour" : "hours"}`;
  if (g.plan) return `${sitsThisWeek(g)} of ${g.plan.days} days`;
  return h?.hours ? `${Math.round(h.hours) || "Under 1"} ${Math.round(h.hours) > 1 ? "hours" : "hour"}` : null;
}

export type Slot = { start: number; end: number };
/** Open time left today, and the next days with room this week. */
export async function openTime(): Promise<{ today: Slot[]; days: { ymd: string; label: string; min: number }[]; booked: Map<string, string> }> {
  const now = Date.now();
  const [{ dayShape }, { calendarWeek }] = await Promise.all([import("./day"), import("./blocks")]);
  const [shape, week] = await Promise.all([dayShape().catch(() => null), calendarWeek().catch(() => null)]);
  const t = ymd(now);
  const todayRow = week?.days.find((d) => d.ymd === t);
  // dayShape is null on a day with no meetings: the rest of the workday is open then.
  const end = Date.parse(`${t}T18:00:00${offset(t)}`);
  const held = (todayRow?.held ?? []).map((h) => [Date.parse(h.start), Date.parse(h.end)]);
  const raw: Slot[] = shape?.windows.map((w) => ({ start: w.start, end: w.end })) ?? (week?.connected && dow(t) % 6 && end - now > 20 * 60_000 ? [{ start: now, end }] : []);
  const today = raw.flatMap((w) => cut(w, held)).map((w) => ({ ...w, start: Math.ceil(Math.max(w.start, now) / 300_000) * 300_000 })).filter((w) => w.end - w.start >= 10 * 60_000);
  const days = (week?.days ?? []).filter((d) => d.ymd > t && dow(d.ymd) % 6 && d.openMin >= 30).map((d) => ({ ymd: d.ymd, label: new Date(`${d.ymd}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }), min: d.openMin }));
  // Steps that already have a block: "at 10:10", or "Tuesday at 9:00".
  const booked = new Map((week?.days ?? []).flatMap((d) => d.held.filter((h) => Date.parse(h.end) > now).flatMap((h) => h.tasks.map((x) => [x.key, `${d.ymd === t ? "" : `${new Date(`${d.ymd}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })} `}at ${hm(Date.parse(h.start))}`] as [string, string]))));
  return { today, days, booked };
}
function cut(w: Slot, held: number[][]): Slot[] {
  let out = [w];
  for (const [s, e] of held) out = out.flatMap((x) => (e <= x.start || s >= x.end ? [x] : [{ start: x.start, end: s }, { start: e, end: x.end }].filter((y) => y.end - y.start >= 10 * 60_000)));
  return out;
}
function offset(day: string) {
  const d = new Date(`${day}T20:00:00Z`);
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(d));
  return `-${String(20 - h).padStart(2, "0")}:00`;
}

/** Minutes still planned this week across goals. Spare days stay spare. */
function leftMin(goals: Goal[], hours: Map<string, { hours: number; planned: number | null }>) {
  const t = ymd(Date.now());
  const daysLeft = 7 - ((dow(t) + 6) % 7) - 1; // after today
  let m = 0;
  for (const g of goals) {
    const h = hours.get(g.id);
    if (byHours(g, h)) m += Math.max(0, h!.planned! - h!.hours) * 60;
    else if (g.plan && !isEvenings(g.name)) m += Math.min(Math.max(0, g.plan.days - sitsThisWeek(g)), daysLeft + (satToday(g) ? 0 : 1)) * g.plan.minutes;
  }
  return Math.round(m);
}
const about = (m: number) => (m < 50 ? `${Math.max(5, Math.round(m / 5) * 5)} minutes` : `${Math.round(m / 60)} ${Math.round(m / 60) === 1 ? "hour" : "hours"}`);

export type GoalsView = { rows: GoalRowT[]; paused: GoalRowT[]; noticed: NoticedT[]; loose: { id: string; text: string; goalId: string | null; at: string }[]; sub: string; stale: boolean };

/** Everything on the Goals page. */
export async function goalsView(focusUntil: Date): Promise<GoalsView> {
  const goals = await listGoals().catch(() => [] as Goal[]);
  const live = activeGoals(goals);
  const { listIdeas } = await import("./ideas");
  const [hours, ev, open, ideas] = await Promise.all([live.length ? weekHours() : new Map(), live.some((g) => isEvenings(g.name)) ? eveningsFree() : null, live.length ? openTime() : { today: [], days: [], booked: new Map<string, string>() }, listIdeas()]);
  const used: Slot[] = [];
  const row = (g: Goal): GoalRowT => {
    const h = hours.get(g.id), w = weekNow(g), quiet = isQuiet(g);
    let firstOpen = true, nextDay = 0;
    const steps = (w?.steps ?? []).map((s) => {
      if (s.done_at) return { ...s, sub: "Done", slot: null };
      const at = open.booked.get(stepKey(g.id, s.id));
      if (at) { firstOpen = false; return { ...s, sub: `On your calendar ${at}`, slot: null }; }
      const min = quiet && firstOpen ? Math.min(10, s.minutes) : s.minutes;
      let slot: Slot | null = null, sub = `${min} min`;
      if (firstOpen) {
        // A suggested slot per goal, never the same one twice.
        const win = open.today.flatMap((x: Slot) => cut(x, used.map((u) => [u.start, u.end]))).find((x: Slot) => x.end - x.start >= min * 60_000);
        if (win) { slot = { start: win.start, end: win.start + min * 60_000 }; used.push(slot); }
        const where = slot ? (slot.start - Date.now() < 6 * 60_000 ? "You have time now" : `${hm(slot.start)} is open`) : open.days[0] ? `${open.days[0].label} has room` : null;
        sub = [quiet ? "Ten minutes is enough today" : `${min} min`, where].filter(Boolean).join(" · ");
        if (!slot && open.days[0]) nextDay = 1;
      } else if (open.days[nextDay]) sub = `${s.minutes} min · ${open.days[nextDay++].label} has room`;
      firstOpen = false;
      return { ...s, sub, slot: slot ? { start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString() } : null };
    });
    return {
      ...tagOf(g, h?.hours), by: byWords(g.by), thisWeek: w?.outcome ?? null, metric: metric(g, h, ev), steps, plan: g.plan, results: g.results, why: g.why, draft: g.draft,
      ideas: ideas.filter((i) => i.goalId === g.id), quietDays: quietDays(g), focusUntil: focusUntil.toISOString(), pausedAt: g.pausedAt,
      stuck: w?.steps.find((s) => !s.done_at && s.moves >= 3 && !s.asked)?.id ?? null, line: g.stateLine,
    };
  };
  const { themeToday, goalOfTheme } = await import("./themes");
  const themed = goalOfTheme(await themeToday().catch(() => null), live);
  // A themed goal gets first pick of today's open time.
  const first = new Map((themed ? [themed, ...live.filter((g) => g !== themed)] : live).map((g) => [g.id, row(g)]));
  const rows = live.map((g) => first.get(g.id)!);
  const left = leftMin(live, hours);
  const room = open.today.reduce((a, w) => a + (w.end - w.start) / 60_000, 0) + open.days.reduce((a, d) => a + d.min, 0);
  const sub = !live.length ? "What you want to get to this year, and the next small step."
    : !left ? "Nothing left to fit in this week."
    : `About ${about(left)} left this week${room >= left * 1.5 ? ", and your calendar has room." : room >= left ? ", and it just fits your calendar." : ". Your calendar is full, so small steps are enough."}`;
  return {
    rows, sub, stale: live.some(needsWeek),
    paused: goals.filter((g) => g.status === "confirmed" && g.pausedAt && !g.letGoAt).map(row),
    noticed: goals.filter((g) => g.status === "suggested").map((g) => ({ id: g.id, name: g.name, evidence: g.evidence ?? "It keeps coming up in your work." })),
    loose: ideas.filter((i) => !i.goalId || !goals.some((g) => g.id === i.goalId && g.status === "confirmed" && !g.letGoAt)),
  };
}

/** Goals as tags for other screens (Focus menu, idea picker), with this week's outcome. */
export async function goalTags(): Promise<(GoalTagT & { thisWeek: string | null })[]> {
  return activeGoals(await listGoals().catch(() => [] as Goal[])).map((g) => ({ ...tagOf(g), thisWeek: weekNow(g)?.outcome ?? null }));
}

// ---- This week's outcome and steps ------------------------------------------------------------------

const needsWeek = (g: Goal) => !weekNow(g) && !isEvenings(g.name) && !(g.weekTry && Date.parse(g.weekTry) > Date.now() - 6 * 3600_000);

/** A new week: one outcome and the first small steps for every goal that has none yet. Runs after the page is sent. */
export async function freshenWeeks(only?: string): Promise<number> {
  const goals = activeGoals(await listGoals().catch(() => [] as Goal[])).filter((g) => (only ? g.id === only : needsWeek(g)));
  if (!goals.length) return 0;
  const { draftWeek } = await import("./goalai");
  const { listIdeas } = await import("./ideas");
  const db = sql();
  const loops = await db<{ title: string; status: string; counterparty: string | null; source: string | null; context: Record<string, unknown> | null }[]>`
    select title, status, counterparty, source, context from loops where user_id = ${USER_ID} and (status = 'open' or closed_at > now() - interval '14 days') order by last_seen_at desc limit 300`.catch(() => []);
  const all = await listGoals(), match = goalMatcher(all);
  let n = 0;
  await Promise.all(goals.map(async (g) => {
    await patch(g.id, { week_try: new Date().toISOString() }).catch(() => null);
    const mine = loops.filter((l) => match(l as never)?.id === g.id);
    const d = await draftWeek(g, { last: g.week?.outcome ?? null, open: mine.filter((l) => l.status === "open").map((l) => l.title), done: [...mine.filter((l) => l.status === "closed").map((l) => l.title), ...(g.week?.steps ?? []).filter((s) => s.done_at).map((s) => s.title)], ideas: (await listIdeas(g.id)).map((i) => i.text) });
    // Never overwrite a week he (or another run) set while this was thinking.
    const now = (await listGoals()).find((x) => x.id === g.id);
    if (!now || weekNow(now)) return;
    const carried = (g.week?.steps ?? []).filter((s) => !s.done_at).slice(0, 2);
    if (!d && !carried.length) return;
    await patch(g.id, { week: { start: mondayOf(), by: "me", outcome: d?.outcome ?? g.week?.outcome ?? null, steps: d?.steps.length ? d.steps.map((s) => ({ id: sid(), ...s, done_at: null, moves: 0 })) : carried } });
    n++;
  }));
  return n;
}

const byId = async (id: string) => (await listGoals()).find((g) => g.id === id) ?? null;
const thisWeek = (g: Goal): GoalWeek => weekNow(g) ?? { start: mondayOf(), outcome: null, steps: [], by: "you" };

/** His words for the week, or the check-in's suggestion (by "me", which never replaces his). */
export async function setWeek(goalId: string, f: { outcome?: string | null; steps?: { title: string; minutes?: number | null }[] }, by: "you" | "me") {
  const g = await byId(goalId);
  if (!g) return false;
  const w = thisWeek(g);
  if (by === "me" && weekNow(g) && (w.by === "you" || w.steps.length || w.outcome)) return false;
  const steps = f.steps ? f.steps.filter((s) => s.title.trim()).slice(0, 4).map((s): GoalStep => w.steps.find((o) => o.title === s.title.trim()) ?? { id: sid(), title: s.title.trim().slice(0, 140), minutes: Math.max(5, Math.min(240, s.minutes ?? g.plan?.minutes ?? 20)), done_at: null, moves: 0 }) : w.steps;
  await patch(goalId, { week: { ...w, by, outcome: f.outcome !== undefined ? f.outcome?.trim().replace(/\.$/, "").slice(0, 120) || null : w.outcome, steps } });
  return true;
}
async function editStep(goalId: string, stepId: string, f: (s: GoalStep) => GoalStep | null): Promise<GoalStep | null> {
  const g = await byId(goalId);
  const w = g?.week;
  const was = w?.steps.find((s) => s.id === stepId);
  if (!g || !w || !was) return null;
  await patch(goalId, { week: { ...w, steps: w.steps.map((s) => (s.id === stepId ? f(s) : s)).filter((s): s is GoalStep => !!s) } });
  return was;
}
/** Done and undone, from anywhere a step shows. When the last step is done, the next one is worked out after. */
export async function stepDone(goalId: string, stepId: string, done = true) { return editStep(goalId, stepId, (s) => ({ ...s, done_at: done ? new Date().toISOString() : null })); }
/** It was put off. After three, Brief Me asks once what's in the way. */
export async function stepMoved(goalId: string, stepId: string) { return editStep(goalId, stepId, (s) => ({ ...s, moves: s.moves + 1 })); }
export async function stepAsked(goalId: string, stepId: string) { return editStep(goalId, stepId, (s) => ({ ...s, asked: true })); }
export async function stepReplace(goalId: string, stepId: string, title: string, minutes: number) { return editStep(goalId, stepId, (s) => ({ ...s, id: sid(), title, minutes, moves: 0, asked: false })); }
/** It has a new time, so the count of times it moved starts over. */
export async function stepReset(goalId: string, stepId: string) { return editStep(goalId, stepId, (s) => ({ ...s, moves: 0, asked: false })); }
export async function addStep(goalId: string, title: string, minutes?: number | null) {
  const g = await byId(goalId);
  if (!g || !title.trim()) return null;
  const w = thisWeek(g), s: GoalStep = { id: sid(), title: title.trim().slice(0, 140), minutes: minutes ?? g.plan?.minutes ?? 20, done_at: null, moves: 0 };
  await patch(goalId, { week: { ...w, steps: [...w.steps, s] } });
  return s;
}
export async function dropStep(goalId: string, stepId: string) { return editStep(goalId, stepId, () => null); }
/** A step by its key ("goal:<id>:<step>"), with its goal. */
export async function stepByKey(key: string | null | undefined): Promise<{ goal: Goal; step: GoalStep } | null> {
  const k = fromStepKey(key);
  const g = k ? await byId(k.goalId) : null;
  const step = g?.week?.steps.find((s) => s.id === k!.stepId);
  return g && step ? { goal: g, step } : null;
}

// ---- Which goal a piece of work is for ---------------------------------------------------------------

export type WorkLike = { key?: string | null; title: string; project?: string | null; goal?: string | null };
/** Goal per piece of work: what he picked, then a step's own goal, then the item's tag, then its project or channel. */
export async function goalsFor(list: WorkLike[], goals?: Goal[]): Promise<(Goal | null)[]> {
  const all = goals ?? (await listGoals().catch(() => [] as Goal[]));
  const live = activeGoals(all);
  if (!live.length) return list.map(() => null);
  const match = goalMatcher(all);
  const loopIds = list.map((w) => (w.key?.startsWith("loop:") ? w.key.slice(5) : "")).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const loops = loopIds.length ? await sql()<{ id: string; counterparty: string | null; title: string; source: string | null; context: Record<string, unknown> | null }[]>`
    select id, counterparty, title, source, context from loops where user_id = ${USER_ID} and id = any(${loopIds}::uuid[])`.catch(() => []) : [];
  const tasks = new Map<string, { project?: string; objective?: string }>();
  if (list.some((w) => w.key?.startsWith("task:") && !w.project)) {
    const { todaysPlans } = await import("./firewall");
    for (const p of await todaysPlans().catch(() => [])) for (const t of p.plan.tasks ?? []) tasks.set(`task:${t.id ?? t.title}`, { project: t.project ?? undefined, objective: t.objective ?? undefined });
  }
  // The goal he set on the task itself (its panel in Brief Me).
  const taskIds = list.map((w) => (w.key?.startsWith("task:") ? w.key.slice(5) : "")).filter(Boolean);
  const own = new Map<string, string>(taskIds.length ? (await sql()<{ id: string; goal: string }[]>`
    select id, goal from tasks where user_id = ${USER_ID} and goal is not null and id = any(${taskIds})`.catch(() => [])).map((r) => [`task:${r.id}`, r.goal.trim().toLowerCase()]) : []);
  return list.map((w) => {
    if (w.goal !== undefined) return w.goal ? live.find((g) => g.id === w.goal) ?? null : null;
    const k = fromStepKey(w.key);
    if (k) return live.find((g) => g.id === k.goalId) ?? null;
    const tk = w.key || w.title;
    const told = live.find((g) => g.tasks.includes(tk));
    if (told) return told;
    const set = own.get(w.key ?? "");
    const mine = set ? live.find((g) => g.name.trim().toLowerCase() === set) : null;
    if (mine) return mine;
    const l = loops.find((x) => w.key === `loop:${x.id}`);
    const t = tasks.get(w.key ?? "");
    const m = l ? match(l as never) : match({ title: w.title, context: { task: { title: w.title, project: w.project ?? t?.project, objective: t?.objective } } });
    const g = m ? live.find((x) => x.id === m.id) ?? null : null;
    return g && !g.not.includes(tk) ? g : null;
  });
}
/** He fixed a wrong match ("Not for a goal" = null). Remembered for that piece of work; an item keeps it on itself. */
export async function setWorkGoal(w: { key?: string | null; title: string }, goalId: string | null) {
  if (fromStepKey(w.key)) return;
  if (w.key?.startsWith("loop:")) { const { setLoopGoal } = await import("./goals"); await setLoopGoal(w.key.slice(5), goalId, false).catch(() => null); return; }
  const k = w.key || w.title;
  for (const g of await listGoals()) {
    const on = g.id === goalId;
    const tasks = on ? [...new Set([...g.tasks, k])].slice(-60) : g.tasks.filter((x) => x !== k);
    const not = on ? g.not.filter((x) => x !== k) : goalId === null ? [...new Set([...g.not, k])].slice(-60) : g.not;
    if (tasks.length !== g.tasks.length || not.length !== g.not.length) await patch(g.id, { tasks, not });
  }
}

// ---- Sitting down to it --------------------------------------------------------------------------------

/** A Focus ended. If it went to a goal, that counts as a sit. Once per session, five minutes or more. */
export async function recordSit(sessionId?: string): Promise<void> {
  const db = sql();
  const [s] = await db<{ id: string; started_at: Date; ended_at: Date | null; working: (WorkLike & { lastGoal?: WorkLike; done?: string[]; cleared?: boolean }) | null }[]>`
    select id, started_at, ended_at, working from away_sessions where user_id = ${USER_ID} and mode = 'focus' and ended_at is not null
      ${sessionId ? db`and id = ${sessionId}` : db``} order by ended_at desc limit 1`.catch(() => []);
  if (!s?.working || !s.ended_at) return;
  const min = Math.round((new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 60_000);
  if (min < 5) return;
  const g = await sessionGoal(s.working);
  if (!g || g.sits.some((x) => x.id === s.id)) return;
  await patch(g.id, { sits: [...g.sits, { id: s.id, at: new Date(s.ended_at).toISOString(), min }].slice(-80), sat: g.sat + 1 });
}
export async function sessionGoal(w: WorkLike & { lastGoal?: WorkLike; done?: string[] }): Promise<Goal | null> {
  const tries: WorkLike[] = [...(w.title ? [w] : []), ...(w.lastGoal ? [w.lastGoal] : []), ...(w.done ?? []).slice().reverse().map((d) => ({ key: d, title: d }))];
  if (w.title && w.goal === null) return null;
  return (await goalsFor(tries)).find((g) => g) ?? null;
}

/** The next small step for goals he has a plan for, when today still has room for it. */
export async function nextSteps(): Promise<{ goal: Goal; step: GoalStep; minutes: number; quiet: boolean; key: string }[]> {
  const goals = activeGoals(await listGoals().catch(() => [] as Goal[]));
  return goals.filter((g) => g.plan && !satToday(g) && sitsThisWeek(g) < g.plan.days).flatMap((g) => {
    const step = weekNow(g)?.steps.find((s) => !s.done_at);
    if (!step) return [];
    const quiet = isQuiet(g);
    return [{ goal: g, step, quiet, minutes: quiet ? Math.min(10, step.minutes) : step.minutes, key: stepKey(g.id, step.id) }];
  });
}

/** What changed on a goal since the last brief, one line each: quiet, this week's outcome reached, or Claude brought something back. */
export async function goalNews(): Promise<{ id: string; name: string; tone: GoalTone; line: string; act: { kind: "block"; start: string; end: string; title: string; key: string; label: string } | { kind: "link"; href: string; label: string } }[]> {
  const goals = activeGoals(await listGoals().catch(() => [] as Goal[]));
  if (!goals.length) return [];
  const since = new Date(Date.now() - 18 * 3600_000);
  const back = await sql()<{ loop_id: string; title: string; counterparty: string | null; source: string | null; context: Record<string, unknown> | null }[]>`
    select l.id as loop_id, l.title, l.counterparty, l.source, l.context from dispatches d join loops l on l.id = d.loop_id
    where d.user_id = ${USER_ID} and d.status = 'done' and d.finished_at > ${since} order by d.finished_at desc limit 10`.catch(() => []);
  const match = goalMatcher(await listGoals());
  const quiet = goals.filter(isQuiet);
  const open = quiet.length ? await openTime() : null;
  const out: Awaited<ReturnType<typeof goalNews>> = [];
  const used: number[][] = [];
  for (const g of goals) {
    const hit = back.find((b) => match(b as never)?.id === g.id);
    const w = weekNow(g), step = w?.steps.find((s) => !s.done_at);
    const base = { id: g.id, name: g.name, tone: toneOf(g) };
    if (hit) { out.push({ ...base, line: `Claude finished \u201c${hit.title}\u201d.`, act: { kind: "link", href: `/needs?open=${hit.loop_id}`, label: "Read it" } }); continue; }
    if (isQuiet(g)) {
      const min = Math.min(10, step?.minutes ?? 10);
      const win = open?.today.flatMap((x) => cut(x, used)).find((x) => x.end - x.start >= min * 60_000);
      const line = `Quiet for ${num(quietDays(g))} days. Ten minutes is enough today.`;
      if (win && step) { used.push([win.start, win.start + min * 60_000]); out.push({ ...base, line, act: { kind: "block", start: new Date(win.start).toISOString(), end: new Date(win.start + min * 60_000).toISOString(), title: step.title, key: stepKey(g.id, step.id), label: `Block ${hm(win.start)}` } }); }
      else out.push({ ...base, line, act: { kind: "link", href: `/goals?open=${g.id}`, label: "Open" } });
      continue;
    }
    if (w?.steps.length && w.steps.every((s) => s.done_at) && w.steps.some((s) => Date.parse(s.done_at!) > since.getTime())) out.push({ ...base, line: `${cap(w.outcome ?? "This week's steps")}: done for this week.`, act: { kind: "link", href: `/goals?open=${g.id}`, label: "Open" } });
  }
  return out.slice(0, 4);
}

/** "Wrong time" on What's in the way: the next open gap on a coming day, at the time of day he tends to sit down to it. */
export async function otherTime(g: Goal, minutes: number): Promise<{ start: string; end: string; line: string } | null> {
  const { calendarWeek } = await import("./blocks");
  const hours = g.sits.map((s) => Number(new Date(Date.parse(s.at) - s.min * 60_000).toLocaleTimeString("en-US", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).slice(0, 2)));
  const am = hours.filter((h) => h < 12).length, known = hours.length >= 4 && Math.abs(am * 2 - hours.length) >= hours.length / 3;
  const morning = known ? am * 2 > hours.length : true;
  const now = Date.now();
  for (const at of [undefined, ymd(now + 7 * DAY)]) {
    const w = await calendarWeek(new Date(), at).catch(() => null);
    if (!w?.connected) return null;
    for (const d of w.days) {
      if (d.ymd <= ymd(now) || !(dow(d.ymd) % 6)) continue;
      const base = (h: string) => Date.parse(`${d.ymd}T${h}:00${offset(d.ymd)}`);
      const busy = [...d.meetings.filter((m) => !m.free).map((m) => [m.start, m.end]), ...d.held.map((h) => [Date.parse(h.start), Date.parse(h.end)])];
      const gap = cut(morning ? { start: base("09:00"), end: base("12:00") } : { start: base("13:00"), end: base("18:00") }, busy).find((x) => x.end - x.start >= minutes * 60_000);
      if (!gap) continue;
      const day = new Date(gap.start).toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
      return { start: new Date(gap.start).toISOString(), end: new Date(gap.start + minutes * 60_000).toISOString(), line: `${known ? `You do more of this in the ${morning ? "morning" : "afternoon"}. ` : ""}${day} at ${hm(gap.start)} is open.` };
    }
  }
  return null;
}

/** The square and name for each piece of work, or null when it isn't for a goal. */
export async function tagsFor(list: WorkLike[], goals?: Goal[]): Promise<(GoalTagT | null)[]> {
  return list.length ? (await goalsFor(list, goals).catch(() => list.map(() => null))).map((g) => (g ? tagOf(g) : null)) : [];
}

/** What the Focus done screen says: how long, which goal it moved, and what comes next. Null when it wasn't for a goal. */
export async function focusDone(sessionId: string): Promise<{
  goal: GoalTagT; min: number; sat: number; now: { key: string | null; title: string; done: boolean; step: { goalId: string; stepId: string } | null } | null;
  next: { key: string; title: string; minutes: number } | null; keep: number;
} | null> {
  const [s] = await sql()<{ started_at: Date; ended_at: Date | null; working: (WorkLike & { lastGoal?: WorkLike; done?: string[] }) | null }[]>`
    select started_at, ended_at, working from away_sessions where user_id = ${USER_ID} and id::text = ${sessionId} and mode = 'focus'`.catch(() => []);
  if (!s?.working || !s.ended_at) return null;
  const min = Math.round((new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 60_000);
  if (min < 5) return null;
  const g = await sessionGoal(s.working);
  if (!g) return null;
  const steps = weekNow(g)?.steps ?? [];
  // What you were on when it ended, or the goal's step you checked off during it.
  const doneStep = (s.working.done ?? []).slice().reverse().map((k) => fromStepKey(k)).find((k) => k?.goalId === g.id) ?? null;
  const on = s.working.title ? { key: s.working.key ?? null, title: s.working.title } : s.working.lastGoal ? { key: s.working.lastGoal.key ?? null, title: s.working.lastGoal.title } : null;
  const ref = fromStepKey(on?.key) ?? (on ? null : doneStep);
  const step = ref ? steps.find((x) => x.id === ref.stepId) ?? null : null;
  const now = step && ref ? { key: stepKey(g.id, step.id), title: step.title, done: !!step.done_at, step: ref }
    : on ? { ...on, done: (s.working.done ?? []).some((d) => d === on.key || d === on.title), step: null } : null;
  const nx = steps.find((x) => !x.done_at && x.id !== step?.id) ?? null;
  return { goal: tagOf(g), min, sat: g.sat, now, keep: g.plan?.minutes ?? 20, next: nx ? { key: stepKey(g.id, nx.id), title: nx.title, minutes: nx.minutes } : null };
}

/** The Focus that just ended, when it went to a goal. Long enough on a small step counts it as done; the screen offers "Not finished?". */
export async function justFocused(): Promise<string | null> {
  const [s] = await sql()<{ id: string }[]>`
    select id from away_sessions where user_id = ${USER_ID} and mode = 'focus' and ended_at > now() - interval '5 minutes' order by ended_at desc limit 1`.catch(() => []);
  const d = s ? await focusDone(s.id) : null;
  if (!s || !d) return null;
  if (d.now?.step && !d.now.done) {
    const g = (await listGoals()).find((x) => x.id === d.goal.id);
    const st = g?.week?.steps.find((x) => x.id === d.now!.step!.stepId);
    // A quiet goal is offered as ten minutes, whatever the step says.
    if (st && d.min >= Math.min(st.minutes, 10) - 1 && d.min >= st.minutes * 0.5) await stepDone(d.goal.id, st.id).catch(() => null);
  }
  return s.id;
}
