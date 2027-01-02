import { sql, USER_ID } from "./db";
import { knowledgeReady, suggest, syncLesson, type Known } from "./knowledge";

/**
 * Long-term goals the user maps their work to (Paper "Goals you work toward (Dec 10)", Pa16).
 *
 * Goals live in the knowledge table as kind 'goal' (migration 0021), so they share one-tap confirming,
 * "never re-suggest what you dismissed", and the lesson every judge already reads. Brief Me proposes them
 * from whatever the user's connectors show (meeting notes, task-tool objectives and channels, goal tools,
 * docs, where the hours go) and the user says yes, edits, or says no. Nothing to maintain.
 *
 * Fields beyond the knowledge row live in signals:
 *   by      when it's due, as the user would say it ("Feb 28", "end of Jan", "ongoing")
 *   push    how hard to push: push (gets the best open windows), guard (keep it from slipping, don't grow it),
 *           light (only show what's due). Mirrored into priority: push=always, guard=normal, light=keep_out.
 *   moving  what counts as moving ("Investor calls held, a term sheet")
 *   ties    what Brief Me ties to it: tools, channels, docs, people (shown on What I know)
 *   learned the user's corrections, in plain words ("Brian at Miir counts here")
 *   why, results, plan, week, draft, sits, paused_at  the Goals page (Jan 1 2027): see GoalMore below
 *   state   ahead | on_track | behind | quiet, with state_line, from the check-in
 * aliases hold lowercase people, emails, topics and channels that always count toward the goal.
 */

export type Push = "push" | "guard" | "light";
export type GoalState = "ahead" | "on_track" | "behind" | "quiet";
/** One way he'll know it worked. Counted by Brief Me when it can, ticked by him when it can't. */
export type GoalResult = { id: string; text: string; by: string | null; done: boolean };
/** The when and the if: when he works on it, and what happens when something takes that time. */
export type GoalPlan = { text: string; minutes: number; days: number; when: string | null; gets: string | null; from: string; at?: string };
/** A small step this week. moves counts how often it was put off; asked means "What's in the way?" was shown. */
export type GoalStep = { id: string; title: string; minutes: number; done_at: string | null; moves: number; asked?: boolean };
export type GoalWeek = { start: string; outcome: string | null; steps: GoalStep[]; by: "you" | "me" };
/**
 * Everything that counted toward it: a Focus, a finished task, something on the calendar, or a day he marked himself.
 * at is when it ended. The newest SITS are kept; sat counts the Focus ones over all time.
 */
export type SitFrom = "focus" | "task" | "calendar" | "you";
export type Sit = { id: string; at: string; min: number; what?: string; from?: SitFrom };
export const SITS = 200;
/** A goal to keep up: how often is enough, and the calendar words that count toward it. No end date and no weekly outcome. */
export type Rhythm = { times: number; unit: "times" | "days" | "nights"; minutes: number; words: string[]; at?: string };
export type GoalMore = {
  why: string | null; results: GoalResult[]; plan: GoalPlan | null; week: GoalWeek | null; draft: { url: string; label: string } | null;
  sits: Sit[]; sat: number; pausedAt: string | null; tasks: string[]; not: string[]; weekTry: string | null;
  /** The picture on its ring and its tasks (lib/goalline PICS). Null = picked from its name. */
  icon: string | null; rhythm: Rhythm | null;
  /** Mondays of weeks that are off: nothing is counted against them. */
  away: string[];
  /** Things on the calendar he said didn't count. */
  skips: string[];
  /** How far back the calendar has been counted. */
  countedFrom: string | null;
};
export type Goal = GoalMore & {
  id: string; name: string; status: "suggested" | "confirmed" | "dismissed"; evidence: string | null; source: string;
  by: string | null; push: Push; moving: string | null; ties: string[]; learned: string[]; aliases: string[];
  state: GoalState | null; stateLine: string | null; letGoAt: string | null; updatedAt: Date;
};

const PRI: Record<Push, "always" | "normal" | "keep_out"> = { push: "always", guard: "normal", light: "keep_out" };
const PUSH_OF: Record<string, Push> = { always: "push", normal: "guard", keep_out: "light" };
const norm = (s: string) => s.trim().toLowerCase();

/** This week's Monday in Pacific time, "2027-01-04". */
export function mondayOf(now = new Date()): string {
  const ymd = now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export type Sig = { by?: string | null; push?: Push; moving?: string | null; ties?: string[]; learned?: string[]; state?: GoalState | null; state_line?: string | null; let_go_at?: string | null;
  why?: string | null; results?: GoalResult[]; plan?: GoalPlan | null; week?: GoalWeek | null; draft?: { url: string; label: string } | null;
  sits?: Sit[]; sat?: number; paused_at?: string | null; tasks?: string[]; not?: string[]; week_try?: string | null;
  icon?: string | null; rhythm?: Rhythm | null; away?: string[]; skips?: string[]; counted_from?: string | null };

function toGoal(k: Known & { signals?: Sig }): Goal {
  const s = (k.signals ?? {}) as Sig;
  return {
    id: k.id, name: k.name, status: k.status, evidence: k.evidence, source: k.source,
    by: s.by ?? null, push: s.push ?? PUSH_OF[k.priority] ?? "guard", moving: s.moving ?? k.note ?? null,
    ties: Array.isArray(s.ties) ? s.ties : [], learned: Array.isArray(s.learned) ? s.learned : [], aliases: k.aliases ?? [],
    state: s.state ?? null, stateLine: s.state_line ?? null, letGoAt: s.let_go_at ?? null, updatedAt: k.updated_at,
    why: s.why ?? null, results: Array.isArray(s.results) ? s.results : [], plan: s.plan ?? null, week: s.week ?? null, draft: s.draft ?? null,
    sits: Array.isArray(s.sits) ? s.sits : [], sat: s.sat ?? (s.sits?.length ?? 0), pausedAt: s.paused_at ?? null,
    tasks: Array.isArray(s.tasks) ? s.tasks : [], not: Array.isArray(s.not) ? s.not : [], weekTry: s.week_try ?? null,
    icon: s.icon ?? null, rhythm: s.rhythm ?? null, away: Array.isArray(s.away) ? s.away : [], skips: Array.isArray(s.skips) ? s.skips : [], countedFrom: s.counted_from ?? null,
  };
}

/** True once the knowledge table takes kind 'goal' (migration 0021). Pages stay up without it. */
let ready: boolean | null = null;
export async function goalsReady(): Promise<boolean> {
  if (ready) return true;
  if (!(await knowledgeReady())) return false;
  const [r] = await sql()<{ ok: boolean }[]>`
    select coalesce(bool_or(pg_get_constraintdef(oid) like '%goal%'), false) as ok from pg_constraint
    where conrelid = 'public.knowledge'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%'`.catch(() => [{ ok: false }]);
  ready = !!r?.ok;
  return ready;
}

/** Suggested and confirmed goals (and ones let go, for the faint "let go" line). Dismissed ones never come back. */
export async function listGoals(): Promise<Goal[]> {
  if (!(await goalsReady())) return [];
  const rows = await sql()<(Known & { signals: Sig })[]>`
    select * from knowledge where user_id = ${USER_ID} and kind = 'goal' and status <> 'dismissed'
    order by status = 'confirmed' desc, priority = 'always' desc, score desc, created_at`;
  return rows.map(toGoal);
}

/** The ones that count: confirmed, not let go, not paused. */
export const activeGoals = (g: Goal[]) => g.filter((x) => x.status === "confirmed" && !x.letGoAt && !x.pausedAt);

export type GoalIn = { name: string; by?: string | null; push?: Push; evidence?: string | null; moving?: string | null; ties?: string[]; aliases?: string[]; score?: number };

/** Propose goals (confirm=false) or save ones the user stated in their own words (confirm=true). */
export async function suggestGoals(list: GoalIn[], source: string, confirm = false) {
  if (!(await goalsReady())) throw new Error("Brief Me needs one database update first (migration 0021_goals.sql).");
  return suggest(list.map((g) => ({
    kind: "goal" as const, name: g.name.trim().slice(0, 80), aliases: (g.aliases ?? []).map(norm), note: g.moving ?? null,
    priority: PRI[g.push ?? "guard"], evidence: g.evidence ?? null, score: g.score ?? 5,
    signals: { by: g.by ?? null, push: g.push ?? "guard", moving: g.moving ?? null, ties: g.ties ?? [] },
  })), source, confirm);
}

/** Merge fields into a goal's signals and keep priority in step with push. */
export async function patch(id: string, s: Partial<Sig>, extra: { name?: string; status?: "confirmed" | "dismissed" } = {}) {
  const db = sql();
  const pri = s.push ? PRI[s.push] : null;
  await db`
    update knowledge set signals = signals || ${db.json(s as never)}::jsonb,
      priority = coalesce(${pri}, priority), name = coalesce(${extra.name ?? null}, name),
      note = case when ${s.moving !== undefined} then ${s.moving ?? null} else note end,
      status = coalesce(${extra.status ?? null}, status),
      decided_at = case when ${!!extra.status} then now() else decided_at end, updated_at = now()
    where id = ${id} and user_id = ${USER_ID} and kind = 'goal'`;
  await syncLesson().catch((e) => console.error("syncLesson", e));
}

export async function decideGoal(id: string, choice: "confirm" | "dismiss", edit: { name?: string; by?: string | null } = {}) {
  await patch(id, edit.by !== undefined ? { by: edit.by || null } : {}, { status: choice === "confirm" ? "confirmed" : "dismissed", name: edit.name?.trim() || undefined });
}

export async function editGoal(id: string, f: { name?: string; by?: string | null; push?: Push; moving?: string | null }) {
  const s: Partial<Sig> = {};
  if (f.by !== undefined) s.by = f.by || null;
  if (f.push) s.push = f.push;
  if (f.moving !== undefined) s.moving = f.moving || null;
  await patch(id, s, { name: f.name?.trim() || undefined, status: "confirmed" });
}

/** Let a goal go: it stops counting, its tasks stay where they are. Undo with keepGoal. */
export async function letGo(id: string) { await patch(id, { let_go_at: new Date().toISOString() }); }
export async function keepGoal(id: string) { await patch(id, { let_go_at: null }); }

/** Pause: it stops counting until he brings it back. */
export async function pauseGoal(id: string, on = true) { await patch(id, { paused_at: on ? new Date().toISOString() : null }); }

/** The check-in's read on each goal: ahead, on track, behind or gone quiet, with one line why. */
export async function setGoalStates(list: { name: string; state: GoalState; line: string }[]) {
  const goals = await listGoals();
  let n = 0;
  for (const s of list) {
    const g = goals.find((x) => norm(x.name) === norm(s.name));
    if (!g) continue;
    await patch(g.id, { state: s.state, state_line: s.line.slice(0, 160) });
    n++;
  }
  return n;
}

// ---------- tying work to goals ----------

export type LoopGoal = { id: string; name: string; sure: boolean; by?: string };
type SetGoal = { id: string | null; name?: string | null; sure?: boolean; by?: string };
type LoopLike = { counterparty?: string | null; title?: string; source?: string | null; context?: { goal?: SetGoal | null; topic?: string; project?: string; task?: { title?: string; project?: string; objective?: string } } | null };

/**
 * Which goal an item feeds. A goal set on the item (by the user, or the check-in) wins; otherwise a
 * person, email, domain, topic, project or task channel the goal always counts. Unsure guesses say so.
 */
export function goalMatcher(goals: Goal[]) {
  const live = activeGoals(goals);
  const by = new Map<string, Goal>();
  for (const g of live) for (const a of [norm(g.name), ...g.aliases]) if (a && !by.has(a)) by.set(a, g);
  return (it: LoopLike): LoopGoal | null => {
    const set = it.context?.goal;
    if (set && !set.id) return null; // told: this feeds no goal
    if (set?.id) {
      const g = live.find((x) => x.id === set.id);
      return g ? { id: g.id, name: g.name, sure: set.sure !== false, by: set.by } : null;
    }
    const raw = it.counterparty ?? "";
    const mail = norm(raw.match(/<([^>]+)>/)?.[1] ?? (raw.includes("@") ? raw : ""));
    const keys = [
      mail, mail ? `@${mail.split("@")[1]}` : "", mail.split("@")[1] ?? "",
      norm(raw.replace(/\s*<[^>]+>/, "").replace(/"/g, "").replace(/^(claude|codex): /i, "")),
      norm(it.context?.topic ?? ""), norm(it.context?.project ?? ""), norm(it.context?.task?.project ?? ""), norm(it.context?.task?.objective ?? ""),
    ].filter(Boolean);
    for (const k of keys) { const g = by.get(k); if (g) return { id: g.id, name: g.name, sure: true }; }
    return null;
  };
}

/**
 * The user fixed which goal an item feeds (or said it feeds none). Always: the person (or topic) behind it
 * counts toward that goal from now on, and the goal shows it under "Learned from you".
 */
export async function setLoopGoal(loopId: string, goalId: string | null, always: boolean) {
  const db = sql();
  const [l] = await db<{ counterparty: string | null; title: string; context: { topic?: string } | null }[]>`
    select counterparty, title, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!l) return { ok: false };
  const goals = await listGoals();
  const g = goalId ? goals.find((x) => x.id === goalId) : null;
  const val = g ? { id: g.id, name: g.name, sure: true, by: "you" } : { id: null, name: null, sure: true, by: "you" };
  await db`update loops set context = coalesce(context, '{}'::jsonb) || jsonb_build_object('goal', ${db.json(val as never)}::jsonb) where id = ${loopId} and user_id = ${USER_ID}`;
  if (always && g) {
    const raw = l.counterparty ?? "";
    const email = raw.match(/<([^>]+)>/)?.[1] ?? (raw.includes("@") ? raw.trim() : null);
    const who = raw.replace(/\s*<[^>]+>/, "").replace(/"/g, "").replace(/^(Claude|Codex): /, "").trim();
    const key = email ? norm(email) : who ? norm(who) : l.context?.topic ? norm(l.context.topic) : null;
    if (key) {
      const label = who || email || l.context?.topic || "";
      // One person or topic counts toward one goal: take it off any other goal first.
      await db`update knowledge set aliases = array_remove(aliases, ${key}) where user_id = ${USER_ID} and kind = 'goal' and id <> ${g.id} and ${key} = any(aliases)`;
      await db`
        update knowledge set aliases = (select array(select distinct unnest(aliases || ${[key]}::text[]))),
          signals = jsonb_set(signals, '{learned}', (coalesce(signals->'learned', '[]'::jsonb) || to_jsonb(${`${label} counts here`}::text))),
          updated_at = now()
        where id = ${g.id} and user_id = ${USER_ID}`;
      await syncLesson().catch((e) => console.error("syncLesson", e));
    }
  }
  return { ok: true, goal: g?.name ?? null };
}

/** The tag the check-in puts on items it ranks or reads: which goal each feeds, and whether it's sure. */
export async function tieLoops(list: { loop_id: string; goal: string | null; sure?: boolean }[]) {
  const db = sql();
  const goals = activeGoals(await listGoals());
  let n = 0;
  for (const t of list) {
    const g = t.goal ? goals.find((x) => norm(x.name) === norm(t.goal!)) : null;
    if (t.goal && !g) continue;
    // Never overwrite the user's own fix.
    await db`update loops set context = coalesce(context, '{}'::jsonb) || jsonb_build_object('goal', ${db.json((g ? { id: g.id, name: g.name, sure: t.sure !== false, by: "checkin" } : { id: null, name: null, sure: t.sure !== false, by: "checkin" }) as never)}::jsonb)
             where id = ${t.loop_id} and user_id = ${USER_ID} and coalesce(context->'goal'->>'by', '') <> 'you'`;
    n++;
  }
  return n;
}

// ---------- what every judge reads ----------

const PUSH_TEXT: Record<Push, string> = { push: "PUSH (give it the best open windows; rank its work first, most of all when it's behind)", guard: "GUARD (keep it from slipping, don't grow it)", light: "KEEP LIGHT (only what's due)" };

/** Goals for the lesson block and get_state: rank focus picks by them, and say which goal each item feeds. */
export function goalsText(goals: Goal[]): string {
  const live = activeGoals(goals);
  if (!live.length) return "";
  const week = (g: Goal) => (g.rhythm ? `. Something to keep up: ${g.rhythm.times} ${g.rhythm.unit} a week, no end date, so never call it behind` : g.week?.outcome && g.week.start === mondayOf() ? `. This week: ${g.week.outcome}` : "");
  return `GOALS (what I'm working toward, confirmed by me; rank where to focus by them, and work tied to no goal drops unless someone is waiting)\n${live.map((g) =>
    `- ${g.name}${g.by ? ` (by ${g.by})` : ""}: ${PUSH_TEXT[g.push]}${g.state ? `; now ${g.state.replace("_", " ")}${g.stateLine ? `: ${g.stateLine}` : ""}` : ""}${g.moving ? `. Moving means: ${g.moving}` : ""}${week(g)}${g.aliases.length ? `. Always counts: ${g.aliases.slice(0, 8).join(", ")}` : ""}`
  ).join("\n")}`;
}
