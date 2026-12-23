"use server";

import { revalidatePath } from "next/cache";
import { plainError } from "@/lib/plainerror";
import { addFlow, addRule, draftFlow, editFlow, forgetRule, noticeEdit, noticeFlows, setFlowState, setRule } from "@/lib/workflows";
import { loadPlan } from "@/lib/plan";
import { handToClaude } from "@/lib/steps";
import type { Flow, FlowDraft } from "@/lib/plantypes";

type R<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const safe = async <T extends object>(f: () => Promise<T | void>): Promise<R<T>> => {
  try { const r = await f(); revalidatePath("/workflows"); return { ok: true, ...(r ?? {}) } as R<T>; } catch (e) { return { ok: false, error: plainError(e) }; }
};

export const keepFlowAction = async (d: FlowDraft) => safe(async () => ({ id: await addFlow(d) }));
export const editFlowAction = async (id: string, d: FlowDraft) => safe(() => editFlow(id, d));
export const setFlowAction = async (id: string, state: Flow["state"]) => safe(() => setFlowState(id, state));
/** Words into a workflow, or a change to one. Nothing is saved until he says so. */
export const draftFlowAction = async (said: string, from?: FlowDraft | null) => safe(async () => ({ flow: await draftFlow(said, from) }));
export const setRuleAction = async (id: string, state: "on" | "no") => safe(() => setRule(id, state));
export const addRuleAction = async (flowId: string | null, rule: string, evidence: string, state: "on" | "no" = "on") => safe(async () => { await addRule({ flowId, rule, evidence, state }); });
export const forgetRuleAction = async (id: string) => safe(() => forgetRule(id));
export const noticeNowAction = async () => safe(() => noticeFlows({ force: true }));

/** While he edits: is this a change he keeps making? Quiet unless there's a pattern. */
export async function noticeEditAction(loopId: string, flowId: string, wrote: string, now: string) {
  try { return await noticeEdit(flowId, (await loadPlan(loopId))?.person ?? null, wrote.slice(0, 8000), now.slice(0, 8000)); } catch { return null; }
}
export async function giveClaudeAction(loopId: string, title: string, detail: string) {
  try { return await handToClaude(title.slice(0, 200), detail.slice(0, 3000) || null, loopId); } catch (e) { return { ok: false, error: plainError(e) }; }
}
