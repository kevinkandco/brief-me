"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { plainError } from "@/lib/plainerror";
import { editGoal, keepGoal, letGo, listGoals, patch, pauseGoal, suggestGoals, decideGoal, type GoalPlan, type GoalResult } from "@/lib/goals";
import * as gw from "@/lib/goalweek";

/** What you can do on the Goals page, and with goals, steps, ideas and themes anywhere else. */
const fresh = () => { for (const p of ["/", "/goals", "/brief", "/settings", "/calendar"]) revalidatePath(p); };
const safe = async <T,>(f: () => Promise<T>) => { try { const r = await f(); fresh(); return { ok: true as const, r }; } catch (e) { console.error("goals", e); return { ok: false as const, error: plainError(e) }; } };
const rid = () => Math.random().toString(36).slice(2, 8);

// ---- New goal: three questions ----
export async function suggestResultsAction(said: string) { return (await import("@/lib/goalai")).suggestResults(said).catch(() => []); }
export async function draftPlanAction(what: string, when: string, results: string[]) { return (await import("@/lib/goalai")).draftPlan(what, when, results); }
export async function createGoal(f: { what: string; when: string; name?: string | null; by?: string | null; why?: string | null; plan?: GoalPlan | null; results: { text: string; by: string | null }[] }) {
  return safe(async () => {
    const d = f.name?.trim() && f.plan ? null : await (await import("@/lib/goalai")).draftPlan(f.what || f.name || "", f.when, f.results.map((r) => r.text));
    const name = (f.name?.trim() || d?.name || "").slice(0, 80);
    if (!name) throw new Error("Say what you want to do first.");
    const by = f.by ?? d?.by ?? null;
    await suggestGoals([{ name, by }], "user", true);
    const g = (await listGoals()).find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!g) throw new Error("That didn't save. Try again.");
    const plan = f.plan ?? d?.plan ?? null;
    await patch(g.id, {
      by, why: f.why?.trim() || d?.why || f.what.trim().slice(0, 600) || null, let_go_at: null, paused_at: null,
      plan: plan ? { ...plan, at: new Date().toISOString() } : null,
      results: f.results.filter((r) => r.text.trim()).slice(0, 6).map((r): GoalResult => ({ id: rid(), text: r.text.trim().slice(0, 140), by: r.by?.trim().slice(0, 30) || null, done: false })),
    }, { status: "confirmed" });
    after(async () => { await gw.freshenWeeks(g.id).catch(() => null); });
    return { id: g.id };
  });
}

// ---- One goal ----
export async function saveGoalField(id: string, f: { name?: string; by?: string | null; why?: string | null; plan?: GoalPlan | null; results?: GoalResult[]; draft?: string | null }) {
  return safe(async () => {
    if (f.name !== undefined || f.by !== undefined) await editGoal(id, { name: f.name, by: f.by });
    let draft: { url: string; label: string } | null | undefined;
    if (f.draft !== undefined) {
      const u = f.draft?.trim() ? new URL(/^https?:\/\//i.test(f.draft.trim()) ? f.draft.trim() : `https://${f.draft.trim()}`) : null;
      draft = u ? { url: u.toString(), label: LABEL.find(([re]) => re.test(u.hostname))?.[1] ?? u.hostname.replace(/^www\./, "") } : null;
    }
    await patch(id, {
      ...(f.why !== undefined ? { why: f.why?.trim().slice(0, 600) || null } : {}), ...(draft !== undefined ? { draft } : {}),
      ...(f.plan !== undefined ? { plan: f.plan ? { ...f.plan, text: f.plan.text.trim().slice(0, 400), at: f.plan.at ?? new Date().toISOString() } : null } : {}),
      ...(f.results ? { results: f.results.filter((r) => r.text.trim()).slice(0, 8).map((r) => ({ id: r.id || rid(), text: r.text.trim().slice(0, 140), by: r.by?.trim() || null, done: !!r.done })) } : {}),
    });
  });
}
const LABEL: [RegExp, string][] = [[/docs\.google/i, "Google Docs"], [/notion/i, "Notion"], [/dropbox/i, "Dropbox"], [/figma/i, "Figma"], [/github/i, "GitHub"]];
export async function saveWeek(id: string, outcome: string) { return safe(() => gw.setWeek(id, { outcome }, "you")); }
export async function stepDoneAction(id: string, step: string, done: boolean) { return safe(() => gw.stepDone(id, step, done)); }
export async function addStepAction(id: string, title: string) { return safe(() => gw.addStep(id, title)); }
export async function dropStepAction(id: string, step: string) { return safe(() => gw.dropStep(id, step)); }
export async function pauseGoalAction(id: string, on: boolean) { return safe(() => pauseGoal(id, on)); }
export async function letGoAction(id: string, undo = false) { return safe(() => (undo ? keepGoal(id) : letGo(id))); }
/** Write this week's outcome when the page finds goals without one. Called once after the page shows. */
export async function freshenWeeksAction(): Promise<number> { const n = await gw.freshenWeeks().catch(() => 0); if (n) fresh(); return n; }

// ---- I noticed ----
export async function noticedAction(id: string, yes: boolean) {
  return safe(async () => { await decideGoal(id, yes ? "confirm" : "dismiss"); if (yes) after(async () => { await gw.freshenWeeks(id).catch(() => null); }); });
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

// ---- Ideas ----
export async function keepIdeaAction(text: string, goalId?: string | null, via = "ask box") { return (await import("@/lib/ideas")).keepIdea(text, via, goalId).then((r) => { fresh(); return r; }).catch((e) => ({ ok: false as const, error: plainError(e) })); }
export async function setIdeaGoalAction(id: string, goalId: string | null) { return safe(async () => (await import("@/lib/ideas")).setIdeaGoal(id, goalId)); }
export async function setIdeaStateAction(id: string, state: "kept" | "used" | "dropped") { return safe(async () => (await import("@/lib/ideas")).setIdeaState(id, state)); }
export async function ideaGoals(text: string): Promise<{ goals: { id: string; name: string; tone: string }[]; guess: string | null }> {
  const { guessGoal } = await import("@/lib/ideas");
  const g = guessGoal(text, await listGoals().catch(() => []));
  return { goals: (await gw.goalTags()).map(({ id, name, tone }) => ({ id, name, tone })), guess: g?.id ?? null };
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
