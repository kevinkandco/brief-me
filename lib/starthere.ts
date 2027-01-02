import { sql, USER_ID } from "./db";
import type { Prep } from "./prep";
import type { ClaudeNow } from "./claudeline";
import type { Pick } from "./modes";
import { span } from "./ideatime";
import { isEvenings, type GoalTone } from "./goalline";

/**
 * Start here (Paper "Start here (Dec 14)", Pa1I). Our take on Sunsama's suggested starting points, without the
 * planning screen: home shows 2 or 3 ideas, each one line with how long and why, and one button that takes it. Since
 * Dec 23 (Pa2E) they read as optional: any of them can be moved, resized, swapped or skipped, or all put away. Nothing to fill in. Picks and skips are kept (start_marks, migration 0026) so skipped
 * ones stay away and the check-in can learn from them.
 *
 * Inputs, all things Brief Me already knows:
 *  - prep for a meeting coming up soon
 *  - what Claude finished or asked while you were elsewhere
 *  - where you left off in your last Focus
 *  - the check-in's Where to focus, then today's plan in your task tool (lib/modes focusPicks)
 *  - which goal each one feeds, and whether that goal is behind
 * Needs you items stay in triage. Only Where to focus picks from the check-in come from the loops.
 */

export type StartKind = "prep" | "claude" | "resume" | "goal" | "focus" | "task" | "brief" | "week" | "noted" | "marked";
export type StartAction =
  | { type: "focus"; label: string; untilIso: string; /** A set length from when you tap, in place of untilIso. */ minutes?: number; title: string; key: string; source: string | null; url: string | null }
  | { type: "link"; label: string; href: string }
  | { type: "result"; label: string; loopId: string }
  /** Hold a focus block for what you marked in triage (Paper Pb1U, E). */
  | { type: "block"; label: string; start: string; end: string };
export type StartPoint = {
  key: string; kind: StartKind; title: string;
  /** "+2 more" after the title, never cut off. */
  more?: number;
  minutes: number | null;
  /** One line, a few words: why this one. */
  why: string;
  /** The goal it moves, shown after the minutes in place of why. */
  goal?: { name: string; tone: GoalTone; icon?: string } | null;
  action: StartAction;
  /** What a focus on it would work on, when you can choose the time. Null for things you only open. */
  focus: { title: string; key: string; source: string | null; url: string | null } | null;
  /** For Hand off (task and loop picks only). */
  task: { key: string; title: string; source: string | null; url: string | null; minutes: number | null } | null;
  /** Lower sorts first. */
  score: number;
};
export type StartMark = { key: string; choice: string; until: Date | null };

const TZ = "America/Los_Angeles";
const clock = (d: Date | string | number) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
const first = (s: string | null | undefined) => (s ?? "").split(/(?<=[.!?])\s/)[0]?.trim() || null;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const dayWord = (d: Date) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const that = d.toLocaleDateString("en-CA", { timeZone: TZ });
  if (that === today) return "this morning";
  const yest = new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA", { timeZone: TZ });
  if (that === yest) return "yesterday";
  return d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
};

/** Skips that still hold, and every pick, from start_marks. Missing table (0026 not applied) reads as none. */
export async function startMarks(): Promise<StartMark[]> {
  return sql()<StartMark[]>`
    select key, choice, until from start_marks where user_id = ${USER_ID} and created_at > now() - interval '60 days'
    order by created_at desc`.catch(() => []);
}

/** Hidden: done or wrong for good, later/week until their time. */
export function hiddenKeys(marks: StartMark[]): Set<string> {
  const out = new Set<string>();
  const now = Date.now();
  for (const m of marks) {
    if (m.choice === "done" || m.choice === "wrong") out.add(m.key);
    else if ((m.choice === "later" || m.choice === "week") && m.until && new Date(m.until).getTime() > now) out.add(m.key);
  }
  return out;
}

/** Where you left off: the task you were on when your last Focus ended without finishing it (last 4 days). */
async function lastFocus(): Promise<{ title: string; key: string | null; source: string | null; url: string | null; ended: Date } | null> {
  const [r] = await sql()<{ working: { title?: string; key?: string | null; source?: string | null; url?: string | null; none?: boolean; cleared?: boolean; done?: string[] } | null; ended_at: Date }[]>`
    select working, ended_at from away_sessions where user_id = ${USER_ID} and mode = 'focus' and ended_at is not null
      and ended_at > now() - interval '4 days' and working is not null
    order by ended_at desc limit 1`.catch(() => []);
  const w = r?.working;
  if (!w?.title || w.none || w.cleared) return null;
  if ((w.done ?? []).some((d) => d === w.key || d === w.title)) return null;
  return { title: w.title, key: w.key ?? null, source: w.source ?? null, url: w.url ?? null, ended: new Date(r.ended_at) };
}

type GoalOf = (p: Pick) => { id: string; name: string; behind: boolean; tone: GoalTone; icon?: string } | null;

/** Goal lookup for picks: loop picks by their own goal tag, task picks by channel/objective. */
async function goalLookup(picks: Pick[]): Promise<GoalOf> {
  const { listGoals, goalMatcher, activeGoals } = await import("./goals");
  const goals = await listGoals().catch(() => []);
  if (!activeGoals(goals).length) return () => null;
  const { goalsFor, tagOf } = await import("./goalweek");
  const match = goalMatcher(goals);
  // A task's goal is settled on the task itself (lib/goalmatch.ts).
  const mine = picks.filter((p) => !p.loop_id && p.key.startsWith("task:"));
  const settled = new Map((await goalsFor(mine.map((p) => ({ key: p.key, title: p.title })), goals).catch(() => [])).map((g, i) => [mine[i].key, g]));
  const loopIds = picks.map((p) => p.loop_id).filter((x): x is string => !!x);
  const ctx = loopIds.length ? await sql()<{ id: string; counterparty: string | null; title: string; source: string | null; context: Record<string, unknown> | null }[]>`
    select id, counterparty, title, source, context from loops where user_id = ${USER_ID} and id = any(${loopIds}::uuid[])`.catch(() => []) : [];
  const byId = new Map(ctx.map((c) => [c.id, c]));
  return (p) => {
    const l = p.loop_id ? byId.get(p.loop_id) : null;
    const told = goals.find((x) => x.tasks.includes(p.key));
    const g = told ?? (settled.has(p.key) ? settled.get(p.key) : l ? match(l as never) : match({ title: p.title, context: { task: { title: p.title, project: p.project ?? undefined } } }));
    const full = g ? activeGoals(goals).find((x) => x.id === g.id) : null;
    if (!full || full.not.includes(p.key)) return null;
    return { behind: full.state === "behind" || full.state === "quiet", ...tagOf(full) };
  };
}

export type StartInput = {
  now: number;
  /** Free until (ms) and the next meeting's start, from the day's shape. */
  freeUntil: number | null;
  nextMeeting: { start: number; title: string } | null;
  preps: Prep[];
  claude: ClaudeNow | null;
  picks: Pick[];
  /** An unheard brief, so it can be a starting point instead of its own card. */
  brief: { name: string; at: string; n: number; listen: string | null } | null;
  week: { range: string; headline: string; minutes: number } | null;
  /** End for "Focus till X" (lib/modes smartDefault): 10 min before the next call, at most 90 min. */
  focusUntil: Date;
  /** Notes you made in Focus or Away (lib/notes) whose time has come, newest first. */
  notes?: import("./notes").Noted[];
  /** Marked in triage for the next focus, when no focus is planned (Paper Pb1U, E), and a free stretch that fits them. */
  /** The rest of your list, for Swap for something else. */
  more?: Pick[];
  /** Tasks already in a block today: no need to suggest them again. */
  held?: string[];
  /** The goal today's theme is about: its work gets first pick of open time. */
  themeGoal?: string | null;
  marked?: { n: number; minutes: number; first: { id: string; title: string; source: string | null; url: string | null }; titles: string[]; slot: { start: number; end: number } | null } | null;
};

/** The 2 or 3 starting points for right now, best first, and what you could swap in instead. */
export async function startPoints(inp: StartInput): Promise<{ points: StartPoint[]; pool: StartPoint[] }> {
  const { now } = inp;
  const marks = await startMarks();
  const hidden = hiddenKeys(marks);
  const out: StartPoint[] = [];
  const free = inp.freeUntil ? Math.round((inp.freeUntil - now) / 60_000) : null;
  const focusLabel = `Focus till ${clock(inp.focusUntil)}`;
  const canFocus = inp.focusUntil.getTime() - now >= 15 * 60_000;
  const focusAct = (p: { title: string; key: string; source: string | null; url: string | null }): StartAction =>
    ({ type: "focus", label: focusLabel, untilIso: inp.focusUntil.toISOString(), title: p.title, key: p.key, source: p.source, url: p.url });

  // Marked in triage, and no focus planned: offer one (Paper Pb1U, E). A stretch that starts now is just a focus.
  if (inp.marked) {
    const mk = inp.marked;
    const slot = mk.slot;
    const soon = !slot || slot.start - now < 10 * 60_000;
    const action: StartAction | null = soon
      ? (canFocus ? focusAct({ title: mk.first.title, key: `loop:${mk.first.id}`, source: mk.first.source, url: mk.first.url }) : null)
      : { type: "block", label: `Block ${span(slot.start, slot.end)}`, start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString() };
    const more = mk.n - 1;
    if (action) out.push({
      key: `marked:${mk.first.id}:${mk.n}`, kind: "marked", title: mk.first.title, more, minutes: mk.minutes,
      why: `You marked ${more ? "these" : "it"} in triage`, action, task: null, score: 1.5,
      focus: { title: mk.first.title, key: `loop:${mk.first.id}`, source: mk.first.source, url: mk.first.url },
    });
  }

  // Prep for a meeting soon. Close to the meeting it comes first.
  const prep = inp.preps.find((p) => !p.nothing_new && new Date(p.start_at).getTime() > now && new Date(p.start_at).getTime() - now < 90 * 60_000);
  if (prep) {
    const lead = (new Date(prep.start_at).getTime() - now) / 60_000;
    out.push({
      key: `prep:${prep.id}`, kind: "prep", title: prep.title, minutes: 5, why: `Before ${clock(prep.start_at)}`,
      action: { type: "link", label: "Read prep", href: `/?prep=${prep.id}` }, focus: null, task: null, score: lead < 20 ? 0 : 3,
    });
  }

  // Claude: a question first, then a draft someone is waiting on, then anything else that's ready.
  for (const c of inp.claude?.needs ?? []) {
    if (!c.loop_id || c.kind === "failed") continue;
    const waiting = c.kind === "ready" && /waiting/i.test(c.line);
    out.push({
      key: `claude:${c.loop_id}`, kind: "claude", title: c.title, minutes: null, focus: null,
      why: c.kind === "question" ? "Claude has a question" : waiting ? "Claude finished it · Someone's waiting" : "Claude finished it",
      action: { type: "result", label: c.kind === "question" ? "Answer" : "Read it", loopId: c.loop_id }, task: null,
      score: c.kind === "question" ? 1 : waiting ? 1.5 : 4,
    });
    if (out.filter((x) => x.kind === "claude").length >= 2) break;
  }

  // Something you noted in Focus or Away whose time has come (Paper Pb1K F): it comes back here, not in your task tool.
  if (inp.notes?.length) {
    const { notedEyebrow, notedReason } = await import("./notes");
    for (const n of inp.notes.slice(0, 2)) {
      const key = `loop:${n.id}`;
      const timed = !!n.when;
      out.push({
        key, kind: "noted", title: n.title, minutes: null, why: [notedEyebrow(n, now), notedReason(n)].filter(Boolean).join(" · "),
        focus: { title: n.title, key, source: n.filed, url: null },
        action: canFocus ? focusAct({ title: n.title, key, source: n.filed, url: null }) : { type: "link", label: "Open it", href: `/triage?item=${n.id}` },
        task: { key, title: n.title, source: n.filed, url: null, minutes: null },
        score: timed ? 0.8 : 1.6,
      });
    }
  }

  // The next step on a goal, when its minutes fit before your next call. One at a time, and never one that's already blocked today.
  const held = new Set(inp.held ?? []);
  const steps = (await import("./goalweek").then((m) => m.nextSteps()).catch(() => []))
    .filter((s) => !held.has(s.key) && !hidden.has(s.key) && (free === null ? canFocus : s.minutes <= free))
    .filter((s) => !isEvenings(s.goal.name))
    .sort((a, b) => Number(b.goal.id === inp.themeGoal) - Number(a.goal.id === inp.themeGoal) || Number(b.quiet) - Number(a.quiet));
  const stuck = steps.find((s) => s.step.moves >= 3 && !s.step.asked);
  const next = stuck ?? steps[0];
  if (next) {
    const { tagOf } = await import("./goalweek");
    const t = { title: next.step.title, key: next.key, source: null, url: null };
    out.push({
      key: next.key, kind: "goal", title: next.step.title, minutes: next.minutes, why: next.goal.name, goal: { name: next.goal.name, tone: tagOf(next.goal).tone, icon: tagOf(next.goal).icon },
      focus: t, task: null, score: next.goal.id === inp.themeGoal ? 1.2 : 1.7,
      // Put off three times: ask once what's in the way, in place of offering it again.
      action: stuck ? { type: "link", label: "What's in the way?", href: `/goals?stuck=${next.goal.id}` } : { type: "focus", label: "Focus", untilIso: inp.focusUntil.toISOString(), minutes: next.minutes, ...t },
    });
  }

  // Where you left off.
  let last = await lastFocus();
  // A goal step you finished is done, not something to pick up.
  const lk = (await import("./goalline")).fromStepKey(last?.key);
  if (lk) {
    const g = (await (await import("./goals")).listGoals().catch(() => [])).find((x) => x.id === lk.goalId);
    if (!g?.week?.steps.some((x) => x.id === lk.stepId && !x.done_at)) last = null;
  }
  const seenTitles = new Set<string>();
  if (last) {
    const key = last.key ?? `own:${last.title}`;
    seenTitles.add(last.title.toLowerCase());
    out.push({
      key: `resume:${key}`, kind: "resume", title: last.title, minutes: null, why: `Picks up ${dayWord(last.ended)}`,
      focus: { title: last.title, key, source: last.source, url: last.url },
      action: canFocus ? focusAct({ title: last.title, key, source: last.source, url: last.url }) : { type: "link", label: "Open it", href: last.url ?? "/" },
      task: last.key?.startsWith("task:") ? { key: last.key, title: last.title, source: last.source, url: last.url, minutes: null } : null,
      score: 2,
    });
  }

  // The check-in's Where to focus, then today's plan. A behind goal moves a pick up.
  const known = new Set(inp.picks.map((p) => p.key));
  const all = [...inp.picks, ...(inp.more ?? []).filter((p) => !known.has(p.key))].filter((p) => !held.has(p.key));
  const goalOf = await goalLookup(all);
  const pool: StartPoint[] = [];
  all.forEach((p, i) => {
    if (seenTitles.has(p.title.toLowerCase())) return;
    const g = goalOf(p);
    const isLoop = !!p.loop_id;
    const fitsNow = !p.minutes || free === null || p.minutes <= free;
    const themed = !!g && g.id === inp.themeGoal;
    const why = g && !isLoop ? g.name
      : isLoop ? first(p.why) ?? "Where to focus"
      : [p.rolled && p.rolled >= 3 ? `Put off ${p.rolled} days` : "From your plan", p.project].filter(Boolean).join(" · ");
    const reply = isLoop && /^(gmail|slack)$/i.test(p.source ?? "");
    const action: StartAction = reply || !canFocus || !fitsNow
      ? (isLoop ? { type: "link", label: "Open it", href: `/triage?item=${p.loop_id}` } : p.url ? { type: "link", label: "Open it", href: p.url } : focusAct(p))
      : focusAct(p);
    (known.has(p.key) ? out : pool).push({
      key: p.key, kind: g?.behind ? "goal" : isLoop ? "focus" : "task", title: p.title, minutes: p.minutes ?? null, why, goal: g && (!isLoop || g.behind) ? { name: g.name, tone: g.tone, icon: g.icon } : null,
      focus: { title: p.title, key: p.key, source: p.source, url: p.url },
      action, task: { key: p.key, title: p.title, source: p.source, url: p.url, minutes: p.minutes ?? null },
      score: (themed ? 2.1 : g?.behind ? 2.2 : isLoop ? 2.5 + (p.rank ?? i) * 0.3 : 5 + i * 0.2) + (fitsNow ? 0 : 1.5),
    });
  });

  // A brief you haven't heard, and the weekly look-back, only when there's little else.
  if (inp.brief) out.push({ key: `brief:${inp.brief.at}`, kind: "brief", title: inp.brief.n ? `${inp.brief.n} ${inp.brief.n === 1 ? "thing needs" : "things need"} you` : "Nothing urgent came in", minutes: null, why: `${inp.brief.name} · ${clock(inp.brief.at)}`, action: { type: "link", label: inp.brief.listen ? "Listen" : "Read it", href: "/brief" }, focus: null, task: null, score: inp.brief.n ? 1.8 : 6 });
  if (inp.week) out.push({ key: `week:${inp.week.range}`, kind: "week", title: inp.week.headline, minutes: inp.week.minutes, why: `Your week, looking back · ${inp.week.range}`, action: { type: "link", label: "Look back", href: "/week" }, focus: null, task: null, score: 5.5 });

  const seen = new Set<string>();
  const keep = (list: StartPoint[]) => list
    .filter((p) => !hidden.has(p.key) && !(p.key.startsWith("resume:") && hidden.has(p.key.slice(7))))
    .filter((p) => { const t = p.title.toLowerCase(); if (seen.has(t)) return false; seen.add(t); return true; });
  const best = keep(out).sort((a, b) => a.score - b.score);
  return { points: best.slice(0, 3), pool: [...best.slice(3), ...keep(pool)].slice(0, 12) };
}

/** "55 min free until Tim" for the header, or null. */
export function freeLine(now: number, freeUntil: number | null, next: { start: number; title: string } | null): string | null {
  if (!freeUntil || freeUntil - now < 10 * 60_000) return null;
  const m = Math.round((freeUntil - now) / 60_000);
  const len = m >= 90 ? `${Math.round(m / 30) / 2} hours` : `${m} min`;
  // "Adult Swim · Southwest Pool" → "Adult Swim": the place only makes the line run long.
  const who = next && Math.abs(next.start - freeUntil) < 5 * 60_000 ? clip(next.title.split(" · ")[0].replace(/^(coffee|lunch|call|sync|meeting)\s+with\s+/i, ""), 28) : clock(freeUntil);
  return `${len} free until ${who}`;
}

// ---- What you did with a starting point ----------------------------------------------------------------

const TZD = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: TZ });
  return new Date(`${d}T${String(hour).padStart(2, "0")}:00:00-08:00`);
};
/** Next Monday 8 AM Pacific. */
const nextMonday = () => {
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Date().toLocaleDateString("en-US", { weekday: "short", timeZone: TZ }));
  return TZD(((8 - dow) % 7) || 7, 8);
};

export async function markStart(p: { key: string; title: string; kind: string; choice: "picked" | "later" | "done" | "week" | "wrong"; note?: string | null; laterUntil?: string | null }) {
  const until = p.choice === "later" ? (p.laterUntil && new Date(p.laterUntil).getTime() > Date.now() ? new Date(p.laterUntil) : new Date(Date.now() + 3 * 3600_000))
    : p.choice === "week" ? nextMonday() : null;
  await sql()`insert into start_marks (user_id, key, title, kind, choice, note, until)
              values (${USER_ID}, ${p.key}, ${p.title.slice(0, 300)}, ${p.kind}, ${p.choice}, ${p.note?.slice(0, 300) || null}, ${until})`.catch(() => null);
  // Already did it: check it off where it lives (task tool via the check-in, or close the item).
  if (p.choice === "done") {
    const raw = p.key.startsWith("resume:") ? p.key.slice(7) : p.key;
    if (/^(task|loop|goal):/.test(raw)) {
      const { markDone } = await import("./taskdone");
      await markDone(raw, p.title).catch(() => null);
    }
  }
  // A goal step put off counts as moved; after three, Brief Me asks once what's in the way.
  if (p.choice === "later" || p.choice === "week") {
    const { fromStepKey } = await import("./goalline");
    const s = fromStepKey(p.key.replace(/^resume:/, ""));
    if (s) await (await import("./goalweek")).stepMoved(s.goalId, s.stepId).catch(() => null);
  }
  // A wrong pick with words becomes a lesson every judge reads, so the check-in stops suggesting things like it.
  if (p.choice === "wrong" && p.note?.trim()) {
    const { addLesson } = await import("./triage");
    await addLesson(`Start here: "${clip(p.title, 80)}" was a wrong place to start. ${p.note.trim()}`, "other", "user").catch(() => null);
  }
}
