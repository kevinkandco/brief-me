/** Shapes the triage panel and the server share (Paper Pa2C). No server code here: the browser loads this file. */

export type StepKind = "hold" | "event" | "release" | "back" | "task" | "claude";
export type Slot = { start: string; end: string };
/** Something that happens outside the reply, once, when Kevin presses Send (or Do it). */
export type Step = {
  id: string; kind: StepKind; label: string; on: boolean;
  slots?: Slot[]; title?: string; day?: string; detail?: string;
  /** Why it's off, or what's left to know about it. */
  note?: string | null;
};
export type StepResult = { id: string; ok: boolean; line: string };

export type FlowStep = { text: string; tool: string };
export type Flow = {
  id: string; name: string; when: string; how: string; steps: FlowStep[];
  state: "on" | "suggested" | "off"; source: "starter" | "noticed" | "you"; evidence: string | null;
  used: number; changed: number; created: string;
};
export type FlowDraft = { name: string; when: string; how: string; steps: FlowStep[] };
export type Rule = { id: string; workflowId: string | null; person: string | null; personName: string | null; rule: string; evidence: string | null; state: "on" | "asked" | "no" };

export type Reason = { head: string; text: string };
export type Plan = {
  /** workflow: one fits. own: written for this one. call: Kevin's decision, both answers written. none: no reply needed. */
  fit: "workflow" | "own" | "call" | "none";
  flowId: string | null; flowName: string | null;
  /** Noticed, and not kept yet. */
  flowNew?: boolean;
  lead: string;
  checks: string[];
  reasons: Reason[];
  call: { yes: string; no: string; yesLabel: string; noLabel: string; forYes: string[]; forNo: string[]; lean: "yes" | "no"; leanWhy: string } | null;
  reply: string | null;
  steps: Step[];
  /** What Send also does when the answer is no. */
  stepsNo: Step[];
  alts: { id: string; name: string; why: string }[];
  ideas: string[];
  blanks: { blank: string; why: string }[];
  /** There was already a draft here, so it was left alone. */
  kept?: boolean;
};

export type ChatMsg =
  | { who: "you"; text: string }
  | { who: "claude"; text: string; did?: string[]; flow?: FlowDraft & { id?: string; done?: "kept" | "once" }; handoff?: string };

export type PlanView = { plan: Plan | null; chat: ChatMsg[]; ask: Rule | null };

/** One line of the chat stream. */
export type ChatEvent =
  | { t: "say"; d: string }
  | { t: "look"; id: string; label: string; done?: boolean }
  | { t: "reply"; text: string }
  | { t: "steps"; steps: Step[] }
  | { t: "flow"; flow: FlowDraft }
  | { t: "handoff"; task: string }
  | { t: "end" }
  | { t: "err"; error: string };

/** Two texts that differ only in spacing are the same reply. */
export const flat = (s: string | null | undefined) => (s ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
