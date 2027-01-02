"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { plainError } from "@/lib/plainerror";
import { activeGoals, editGoal, keepGoal, letGo, listGoals, mondayOf, patch, pauseGoal, suggestGoals, decideGoal, type GoalPlan, type GoalResult, type Rhythm, type Sit } from "@/lib/goals";
import { isPic, movedLine, type GoalTagT, type Ring } from "@/lib/goalline";
import * as gw from "@/lib/goalweek";
import * as gm from "@/lib/goalmatch";
import * as gg from "@/lib/goalgrid";
import * as tl from "@/lib/tasklist";

/** What you can do on the Goals page, and with goals, steps, ideas and themes anywhere else. */
const fresh = () => { for (const p of ["/", "/goals", "/goals/tasks", "/brief", "/settings", "/calendar"]) revalidatePath(p); };
const safe = async <T,>(f: () => Promise<T>) => { try { const r = await f(); fresh(); return { ok: true as const, r }; } catch (e) { console.error("goals", e); return { ok: false as const, error: plainError(e) }; } };
const rid = () => Math.random().toString(36).slice(2, 8);

// ---- New goal: three questions ----
export async function suggestResultsAction(said: string) { return (await import("@/lib/goalai")).suggestResults(said).catch(() => []); }
export async function draftPlanAction(what: string, when: string, results: string[]) { return (await import("@/lib/goalai")).draftPlan(what, when, results); }
export async function draftKeepAction(what: string, often: string, when: string) { return (await import("@/lib/goalai")).draftKeep(what, often, when); }
/** A goal came, went or changed: look again at the tasks nobody settled. Runs after the page has its answer. */
const rematch = (backfill?: string) => after(async () => {
  const m = gm;
  if (backfill) { const g = (await listGoals()).find((x) => x.id === backfill); if (g?.rhythm) await gg.backfill(g).catch((e) => console.error("backfill", (e as Error).message)); }
  await m.lookAgain().catch(() => null);
  await m.matchTasks().catch(() => null);
});
const words = (w: string[]) => [...new Set(w.map((x) => x.trim().toLowerCase().slice(0, 40)).filter((x) => x.length > 1))].slice(0, 8);
const rhythm = (r: Rhythm): Rhythm => ({ times: Math.min(7, Math.max(1, Math.round(r.times))), unit: r.unit, minutes: Math.min(240, Math.max(5, Math.round(r.minutes))), words: words(r.words), at: r.at ?? new Date().toISOString() });
export async function createGoal(f: { keep?: { often: string; rhythm: Rhythm | null } | null; icon?: string | null; what: string; when: string; name?: string | null; by?: string | null; why?: string | null; plan?: GoalPlan | null; results: { text: string; by: string | null }[] }) {
  return safe(async () => {
    const k = f.keep && !(f.name?.trim() && f.plan && f.keep.rhythm) ? await (await import("@/lib/goalai")).draftKeep(f.what || f.name || "", f.keep.often, f.when) : null;
    const d = f.keep || (f.name?.trim() && f.plan) ? null : await (await import("@/lib/goalai")).draftPlan(f.what || f.name || "", f.when, f.results.map((r) => r.text));
    const name = (f.name?.trim() || k?.name || d?.name || "").slice(0, 80);
    if (!name) throw new Error("Say what you want to do first.");
    const by = f.keep ? null : f.by ?? d?.by ?? null;
    await suggestGoals([{ name, by }], "user", true);
    const g = (await listGoals()).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!g) throw new Error("That didn't save. Try again.");
    const plan = f.plan ?? k?.plan ?? d?.plan ?? null, rh = f.keep ? f.keep.rhythm ?? k?.rhythm ?? null : null;
    await patch(g.id, {
      by, icon: isPic(f.icon) ? f.icon : k?.icon ?? null, rhythm: rh ? rhythm(rh) : null, why: f.why?.trim() || k?.why || d?.why || f.what.trim().slice(0, 600) || null, let_go_at: null, paused_at: null,
      plan: plan ? { ...plan, at: new Date().toISOString() } : null,
      results: f.results.filter((r) => r.text.trim()).slice(0, 6).map((r): GoalResult => ({ id: rid(), text: r.text.trim().slice(0, 140), by: r.by?.trim().slice(0, 30) || null, done: false })),
    }, { status: "confirmed" });
    after(async () => { await gw.freshenWeeks(g.id).catch(() => null); });
    rematch(rh ? g.id : undefined);
    return { id: g.id };
  });
}

// ---- One goal ----
export async function saveGoalField(id: string, f: { name?: string; by?: string | null; why?: string | null; plan?: GoalPlan | null; results?: GoalResult[]; draft?: string | null; icon?: string | null; rhythm?: Rhythm | null }) {
  return safe(async () => {
    const was = f.name !== undefined || f.rhythm !== undefined ? (await listGoals()).find((x) => x.id === id) : null;
    if (f.name?.trim() && was) await gm.renameOnTasks(was.name, f.name);
    if (f.name !== undefined || f.by !== undefined) await editGoal(id, { name: f.name, by: f.by });
    let draft: { url: string; label: string } | null | undefined;
    if (f.draft !== undefined) {
      const u = f.draft?.trim() ? new URL(/^https?:\/\//i.test(f.draft.trim()) ? f.draft.trim() : `https://${f.draft.trim()}`) : null;
      draft = u ? { url: u.toString(), label: LABEL.find(([re]) => re.test(u.hostname))?.[1] ?? u.hostname.replace(/^www\./, "") } : null;
    }
    const rh = f.rhythm ? rhythm(f.rhythm) : f.rhythm;
    await patch(id, {
      ...(f.icon !== undefined ? { icon: isPic(f.icon) ? f.icon : null } : {}), ...(rh !== undefined ? { rhythm: rh } : {}), ...(rh && !was?.rhythm ? { by: null } : {}),
      ...(f.why !== undefined ? { why: f.why?.trim().slice(0, 600) || null } : {}), ...(draft !== undefined ? { draft } : {}),
      ...(f.plan !== undefined ? { plan: f.plan ? { ...f.plan, text: f.plan.text.trim().slice(0, 400), at: f.plan.at ?? new Date().toISOString() } : null } : {}),
      ...(f.results ? { results: f.results.filter((r) => r.text.trim()).slice(0, 8).map((r) => ({ id: r.id || rid(), text: r.text.trim().slice(0, 140), by: r.by?.trim() || null, done: !!r.done })) } : {}),
    });
    // New calendar words: count the last 12 weeks again with them.
    if (rh && rh.words.join() !== (was?.rhythm?.words ?? []).join()) { const g = (await listGoals()).find((x) => x.id === id); if (g) await gg.backfill(g).catch(() => null); }
  });
}
const LABEL: [RegExp, string][] = [[/docs\.google/i, "Google Docs"], [/notion/i, "Notion"], [/dropbox/i, "Dropbox"], [/figma/i, "Figma"], [/github/i, "GitHub"]];
export async function saveWeek(id: string, outcome: string) { return safe(() => gw.setWeek(id, { outcome }, "you")); }
export async function stepDoneAction(id: string, step: string, done: boolean) { return safe(() => gw.stepDone(id, step, done)); }
export async function addStepAction(id: string, title: string) { return safe(() => gw.addStep(id, title)); }
export async function dropStepAction(id: string, step: string) { return safe(() => gw.dropStep(id, step)); }
export async function pauseGoalAction(id: string, on: boolean) { return safe(async () => { await pauseGoal(id, on); rematch(); }); }
export async function letGoAction(id: string, undo = false) { return safe(async () => { await (undo ? keepGoal(id) : letGo(id)); rematch(); }); }
/** Write this week's outcome when the page finds goals without one. Called once after the page shows. */
export async function freshenWeeksAction(): Promise<number> { const n = await gw.freshenWeeks().catch(() => 0); if (n) fresh(); return n; }

// ---- I noticed ----
export async function noticedAction(id: string, yes: boolean) {
  return safe(async () => { await decideGoal(id, yes ? "confirm" : "dismiss"); if (yes) { after(async () => { await gw.freshenWeeks(id).catch(() => null); }); rematch(); } });
}
export async function unnoticeAction(id: string) { return safe(() => patch(id, {}, { status: "suggested" as never })); }

// ---- What's in the way ----
export async function smallerAction(id: string, step: string): Promise<{ title: string; minutes: number } | null> {
  const g = (await listGoals()).find((x) => x.id === id), s = g?.week?.steps.find((x) => x.id === step);
  if (!g || !s) return null;
  await gw.stepAsked(id, step).catch(() => null);
  return (await import("@/lib/goalai")).smallerStep(g.name, s.title);
}
export async function useSmaller(id: string, step: string, t: { title: string; minutes: number }) { return safe(() => gw.stepReplace(id, step, t.title.slice(0, 140), t.minutes)); }
export async function giveStep(id: string, step: string) {
  const g = (await listGoals()).find((x) => x.id === id), s = g?.week?.steps.find((x) => x.id === step);
  if (!g || !s) return { ok: false as const, error: "That step is gone." };
  const r = await (await import("@/lib/awaygive")).give({ text: `Get me started on this: ${s.title}. It's for my goal "${g.name}"${g.why ? ` (${g.why})` : ""}. Do a rough first version I can react to.${g.draft ? ` My draft so far: ${g.draft.url}` : ""}` }).catch((e) => ({ ok: false as const, error: plainError(e) }));
  if (r.ok) { const { setLoopGoal } = await import("@/lib/goals"); const { sql } = await import("@/lib/db"); const [d] = await sql()<{ loop_id: string }[]>`select loop_id from dispatches where id = ${r.id}`.catch(() => []); if (d) await setLoopGoal(d.loop_id, id, false).catch(() => null); }
  fresh();
  return r;
}

// ---- Which goal the work is for ----
export async function setWorkGoalAction(w: { key: string | null; title: string }, goalId: string | null) {
  return safe(async () => {
    await gw.setWorkGoal(w, goalId);
    const { getWorking, patchWorking } = await import("@/lib/modes");
    const now = await getWorking();
    if (now && (now.key ?? now.title) === (w.key ?? w.title)) await patchWorking({ goal: goalId });
  });
}

// ---- Which goal a task moves (lib/goalmatch.ts) ----
type Was = import("@/lib/goalmatch").GoalWas;
/** His pick for a task, or for its whole area. */
export async function tieTask(key: string, goalId: string | null, all = false): Promise<{ ok: true; line: string; was: Was } | { ok: false; error: string }> {
  if (!key.startsWith("task:")) return { ok: false, error: "That isn't a task." };
  const r = await safe(async () => gm.setTaskGoal(key.slice(5), goalId, all));
  if (!r.ok || !r.r) return { ok: false, error: r.ok ? "That task is gone." : r.error };
  tl.pushSoon();
  const { n, name, was } = r.r, what = all && was.area ? (n > 1 ? `All ${n} ${was.area} tasks` : `Everything in ${was.area}`) : "";
  return { ok: true, was, line: name ? (what ? `${what} moved to ${name}` : `Tied to ${name}`) : what ? `${what} ${n > 1 ? "aren't" : "isn't"} for a goal` : "Not for a goal" };
}
export async function untieTask(was: Was) { const r = await safe(async () => gm.undoTaskGoal(was)); tl.pushSoon(); return r; }
export async function goalPicks(): Promise<GoalTagT[]> { return (await gw.goalTags()).map(({ id, name, tone, icon }) => ({ id, name, tone, icon })); }
/** Look at tasks nobody placed yet. Returns how many were. */
export async function matchNow(): Promise<number> { const n = await gm.matchTasks().catch(() => 0); if (n) fresh(); return n; }
/** A task just added: what it's tied to, for the line that says so. */
export async function matchedTo(key: string): Promise<{ tag: GoalTagT | null } | null> {
  if (!activeGoals(await listGoals().catch(() => [])).length) return null;
  await matchNow();
  return { tag: (await gw.tagsFor([{ key, title: "" }]))[0] ?? null };
}
export async function movedBy(key: string) { return key.startsWith("task:") ? gw.whatMoved(key.slice(5)).catch(() => null) : null; }

// ---- What counted ----
export async function dropSitAction(id: string, sit: string) { return safe(async () => { const g = (await listGoals()).find((x) => x.id === id); return g ? gg.dropSit(g, sit) : null; }); }
export async function putSitAction(id: string, sit: Sit) { return safe(async () => { const g = (await listGoals()).find((x) => x.id === id); if (g) await gg.putSit(g, sit); }); }
/** He did it that day, and nothing told me. */
export async function markDayAction(id: string, ymd: string): Promise<{ ok: true; r: { sit: Sit; ring: Ring; line: string } | null } | { ok: false; error: string }> {
  return safe(async () => {
    const g = (await listGoals()).find((x) => x.id === id);
    if (!g || !/^\d{4}-\d{2}-\d{2}$/.test(ymd) || ymd > new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })) return null;
    const sit = await gg.markDay(g, ymd);
    const ring = await gw.ringNow({ ...g, sits: [...g.sits, sit] });
    return { sit, ring, line: movedLine(ring) };
  });
}
/** A week off: nothing is counted against it. */
export async function weekOffAction(id: string, on: boolean) {
  return safe(async () => { const g = (await listGoals()).find((x) => x.id === id), m = mondayOf(); if (g) await patch(id, { away: on ? [...new Set([...g.away, m])].slice(-60) : g.away.filter((x) => x !== m) }); });
}

// ---- Ideas ----
export async function keepIdeaAction(text: string, goalId?: string | null, via = "ask box") { return (await import("@/lib/ideas")).keepIdea(text, via, goalId).then((r) => { fresh(); return r; }).catch((e) => ({ ok: false as const, error: plainError(e) })); }
export async function setIdeaGoalAction(id: string, goalId: string | null) { return safe(async () => (await import("@/lib/ideas")).setIdeaGoal(id, goalId)); }
export async function setIdeaStateAction(id: string, state: "kept" | "used" | "dropped") { return safe(async () => (await import("@/lib/ideas")).setIdeaState(id, state)); }
export async function ideaGoals(text: string): Promise<{ goals: GoalTagT[]; guess: string | null }> {
  const { guessGoal } = await import("@/lib/ideas");
  const g = guessGoal(text, await listGoals().catch(() => []));
  return { goals: (await gw.goalTags()).map(({ id, name, tone, icon }) => ({ id, name, tone, icon })), guess: g?.id ?? null };
}

// ---- Theme days ----
export async function setThemeAction(day: string, name: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false as const, error: "Which day?" }; const r = await (await import("@/lib/themes")).setTheme(day, name); fresh(); return r; }
export async function themeIdeaAction(i: { ymd: string; goal: string; goalId: string }, yes: boolean) { const r = await (await import("@/lib/themes")).answerThemeIdea(i, yes); fresh(); return r; }

/** What's in the way: the smaller version and another time, worked out while the four choices already show. */
export async function unblockAction(id: string, step: string) {
  const g = (await listGoals()).find((x) => x.id === id), s = g?.week?.steps.find((x) => x.id === step);
  if (!g || !s) return { smaller: null, other: null };
  const [smaller, other] = await Promise.all([smallerAction(id, step).catch(() => null), gw.otherTime(g, s.minutes).catch(() => null)]);
  return { smaller, other };
}
/** Another time for a step: a Focus block for it, and it stops counting as put off. */
export async function moveStepAction(id: string, step: string, at: { start: string; end: string }) {
  const g = (await listGoals()).find((x) => x.id === id), s = g?.week?.steps.find((x) => x.id === step);
  if (!g || !s) return { ok: false as const, error: "That step is gone." };
  const { blockTime } = await import("./blocks");
  const { stepKey } = await import("@/lib/goalline");
  const key = stepKey(id, step);
  const r = await blockTime({ mode: "focus", start: at.start, end: at.end, title: s.title, task_key: key, tasks: [{ key, title: s.title, url: null, minutes: s.minutes, source: null }] });
  if (r.ok) await gw.stepReset(id, step).catch(() => null);
  fresh();
  return r;
}
