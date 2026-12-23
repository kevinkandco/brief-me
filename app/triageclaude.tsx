"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Apply } from "./draftdock";
import { PopMenu } from "./popmenu";
import { addRuleAction, giveClaudeAction, keepFlowAction, noticeEditAction, setFlowAction, setRuleAction } from "./actions/workflows";
import { saveDraft } from "./actions";
import { flat, type ChatEvent, type ChatMsg, type FlowDraft, type Plan, type PlanView, type Rule, type Step, type StepResult } from "@/lib/plantypes";
import "./triageclaude.css";

/**
 * Triage with Claude (Paper Pa2C, Dec 23). The item is on the left, the reply Claude wrote is on a raised card beside
 * it, and Claude is in a panel on the right: why it reads that way, and a box to ask or tell it anything. Its work
 * lands in the reply. Kevin sends it from there, and the steps he left ticked happen after it goes.
 */

/** One way to answer: a workflow, one written from scratch, or the yes or no of a decision. Edits stay with each. */
type Ver = { plan: Plan; text: string; wrote: string | null; steps: Step[] };
type Look = { id: string; label: string; done?: boolean };
export type ItemPlan = {
  status: "loading" | "ready" | "error"; error?: string;
  plan: Plan | null; cur: string | null; vers: Record<string, Ver>;
  switching: string | null;
  chat: ChatMsg[]; live: { text: string; looks: Look[]; flow?: FlowDraft; handoff?: string } | null; chatErr: string | null;
  ask: Rule | null; lesson: { line: string; rule: string } | null;
  apply: Apply | null; back: { text: string; wrote: string | null; steps: Step[] } | null;
  ran: StepResult[] | null; running: boolean;
};
const EMPTY: ItemPlan = { status: "loading", plan: null, cur: null, vers: {}, switching: null, chat: [], live: null, chatErr: null, ask: null, lesson: null, apply: null, back: null, ran: null, running: false };
const BLANK: Plan = { fit: "own", flowId: null, flowName: null, lead: "", checks: [], reasons: [], call: null, reply: null, steps: [], stepsNo: [], alts: [], ideas: [], blanks: [] };
const keyOf = (p: Plan) => p.flowId ?? p.fit;
const sideOf = (cur: string | null) => (cur?.endsWith(":yes") ? "yes" as const : cur?.endsWith(":no") ? "no" as const : null);
const versOf = (p: Plan): Record<string, Ver> => p.call
  ? { [`${keyOf(p)}:yes`]: { plan: p, text: p.call.yes, wrote: p.call.yes, steps: p.steps }, [`${keyOf(p)}:no`]: { plan: p, text: p.call.no, wrote: p.call.no, steps: p.stepsNo } }
  : { [keyOf(p)]: { plan: p, text: p.reply ?? "", wrote: p.reply, steps: p.steps } };
const startOf = (p: Plan) => (p.call ? `${keyOf(p)}:${p.call.lean}` : keyOf(p));

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok || j.error) throw new Error(j.error || "Couldn't reach Claude. Try again in a minute.");
  return j;
}

/** What Claude has for each card, for as long as triage is open. */
export function useClaude(curId: string | null) {
  const [all, setAll] = useState<Record<string, ItemPlan>>({});
  const now = useRef(all);
  const read = useRef<(() => string) | null>(null);
  const edited = useRef<Record<string, string>>({});
  const asked = useRef<Set<string>>(new Set());
  const stop = useRef<AbortController | null>(null);
  const lessonT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const set = useCallback((id: string, f: (s: ItemPlan) => Partial<ItemPlan>) => {
    const s = now.current[id] ?? EMPTY;
    now.current = { ...now.current, [id]: { ...s, ...f(s) } };
    setAll(now.current);
  }, []);
  const seen = useRef(curId);
  seen.current = curId;
  // Moving on stops Claude mid-answer. What it already did is kept.
  useEffect(() => () => { stop.current?.abort(); if (lessonT.current) clearTimeout(lessonT.current); }, [curId]);

  /** The words in the box right now. */
  const textNow = (id: string) => (seen.current === id ? read.current?.() : undefined) ?? edited.current[id] ?? now.current[id]?.vers[now.current[id]?.cur ?? ""]?.text ?? "";

  const load = useCallback(async (id: string, o: { ahead?: boolean; draft?: string | null; redo?: boolean } = {}) => {
    if (asked.current.has(id) && !o.redo) return;
    asked.current.add(id);
    set(id, () => ({ status: "loading", error: undefined }));
    try {
      const v = await post<PlanView & { skipped?: boolean }>("/api/triage/plan", { id, ahead: o.ahead, redo: o.redo });
      if (v.skipped) { asked.current.delete(id); return; }
      const p = v.plan;
      if (!p) { set(id, () => ({ status: "ready" })); return; }
      set(id, (s) => {
        const vers = { ...s.vers, ...versOf(p) };
        let cur = startOf(p);
        // He was already writing, or had a draft from before: that one stays in the box, and mine is a tap away.
        const typed = edited.current[id];
        const mine = typed !== undefined && flat(typed) ? typed : p.kept ? o.draft ?? null : null;
        if (mine && p.reply && flat(mine) !== flat(p.reply)) { vers.mine = { plan: p, text: mine, wrote: null, steps: p.steps }; cur = "mine"; }
        return { status: "ready", plan: p, vers, cur, chat: s.chat.length ? s.chat : v.chat, ask: v.ask };
      });
    } catch (e) { set(id, () => ({ status: "error", error: (e as Error).message })); }
  }, [set]);

  /** Put another version in the box. What he typed in the one he's leaving is kept. */
  const show = (id: string, key: string) => {
    const typed = textNow(id);
    set(id, (s) => {
      const vers = { ...s.vers };
      if (s.cur && vers[s.cur]) vers[s.cur] = { ...vers[s.cur], text: typed };
      const v = vers[key];
      return v ? { vers, cur: key, plan: v.plan, switching: null, back: null, lesson: null, apply: { n: (s.apply?.n ?? 0) + 1, text: v.text } } : {};
    });
    delete edited.current[id];
  };
  const pickFlow = async (id: string, to: { flowId: string; name: string } | "scratch", fresh = false) => {
    const key = to === "scratch" ? "own" : to.flowId;
    const s = now.current[id] ?? EMPTY;
    const have = s.vers[key] ? key : s.vers[`${key}:yes`] ? `${key}:${s.vers[`${key}:yes`].plan.call?.lean ?? "yes"}` : null;
    if (have && !fresh) { if (have !== s.cur) show(id, have); return; }
    set(id, () => ({ switching: to === "scratch" ? "Writing it from scratch" : `Rewriting it with ${to.name}`, chatErr: null }));
    try {
      const v = await post<PlanView>("/api/triage/plan", { id, ...(to === "scratch" ? { scratch: true } : { flowId: to.flowId }) });
      if (!v.plan) throw new Error("Claude came back without a reply.");
      const p = v.plan;
      set(id, (x) => ({ vers: { ...x.vers, ...versOf(p) }, ask: v.ask, status: "ready" }));
      show(id, startOf(p));
    } catch (e) { set(id, () => ({ switching: null, chatErr: (e as Error).message })); }
  };

  const setSteps = (id: string, steps: Step[]) => set(id, (s) => {
    const cur = s.cur ?? "own";
    const v = s.vers[cur] ?? { plan: s.plan ?? BLANK, text: "", wrote: null, steps: [] };
    return { cur, plan: s.plan ?? v.plan, vers: { ...s.vers, [cur]: { ...v, steps } } };
  });
  const tick = (id: string, step: string) => {
    const s = now.current[id]; const v = s?.cur ? s.vers[s.cur] : null;
    if (v) setSteps(id, v.steps.map((x) => (x.id === step ? { ...x, on: !x.on } : x)));
  };
  /** Claude rewrote the box from the chat. */
  const setReply = (id: string, text: string, before: Step[]) => {
    const was = textNow(id);
    set(id, (s) => {
      const cur = s.cur ?? "own";
      const v = s.vers[cur] ?? { plan: s.plan ?? BLANK, text: "", wrote: null, steps: [] };
      return { cur, plan: s.plan ?? v.plan, status: "ready", vers: { ...s.vers, [cur]: { ...v, text, wrote: text } }, back: { text: was, wrote: v.wrote, steps: before }, lesson: null, apply: { n: (s.apply?.n ?? 0) + 1, text, mark: true } };
    });
    delete edited.current[id];
  };
  const undoReply = (id: string) => {
    const b = now.current[id]?.back;
    if (!b) return;
    set(id, (s) => ({ back: null, vers: s.cur ? { ...s.vers, [s.cur]: { ...s.vers[s.cur], text: b.text, wrote: b.wrote, steps: b.steps } } : s.vers, apply: { n: (s.apply?.n ?? 0) + 1, text: b.text, undo: true } }));
    delete edited.current[id];
    if (b.text.trim() && !now.current[id]?.plan?.call) void saveDraft(id, b.text).catch(() => null);
  };

  const say = async (id: string, said: string) => {
    const s = now.current[id] ?? EMPTY;
    if (s.live || !said.trim()) return;
    const v = s.cur ? s.vers[s.cur] : null;
    const reply = textNow(id);
    stop.current = new AbortController();
    const { signal } = stop.current;
    set(id, (x) => ({ chat: [...x.chat, { who: "you", text: said }], live: { text: "", looks: [] }, chatErr: null, status: x.status === "error" ? "ready" : x.status }));
    const did: string[] = [];
    let err: string | null = null, ended = false;
    const on = (e: ChatEvent) => {
      if (e.t === "say") set(id, (x) => ({ live: x.live && { ...x.live, text: x.live.text + e.d } }));
      else if (e.t === "look") set(id, (x) => ({ live: x.live && { ...x.live, looks: x.live.looks.some((l) => l.id === e.id) ? x.live.looks.map((l) => (l.id === e.id ? { ...l, done: e.done } : l)) : [...x.live.looks, { id: e.id, label: e.label, done: e.done }] } }));
      else if (e.t === "reply") { setReply(id, e.text, v?.steps ?? []); did.push("Changed the reply"); }
      else if (e.t === "steps") { setSteps(id, e.steps); did.push("Changed what happens when you send"); }
      else if (e.t === "flow") set(id, (x) => ({ live: x.live && { ...x.live, flow: e.flow } }));
      else if (e.t === "handoff") set(id, (x) => ({ live: x.live && { ...x.live, handoff: e.task } }));
      else if (e.t === "err") err = e.error;
      else if (e.t === "end") ended = true;
    };
    try {
      const r = await fetch("/api/triage/ask", { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, said, reply, steps: v?.steps ?? [], side: sideOf(s.cur) }) });
      if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't reach Claude. Try again in a minute.");
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await rd.read();
        buf += dec.decode(value, { stream: !done });
        const lines = buf.split("\n"); buf = lines.pop() ?? "";
        for (const l of lines) if (l.trim()) on(JSON.parse(l) as ChatEvent);
        if (done) break;
      }
      if (!ended && !err) err = "Claude stopped partway. Ask again.";
    } catch (e) { if (!signal.aborted) err = (e as Error).message; }
    set(id, (x) => {
      const l = x.live;
      const msg: ChatMsg | null = l && (l.text.trim() || did.length || l.flow || l.handoff) ? { who: "claude", text: l.text.trim(), ...(did.length ? { did: [...new Set(did)] } : {}), ...(l.flow ? { flow: l.flow } : {}), ...(l.handoff ? { handoff: l.handoff } : {}) } : null;
      return { live: null, chatErr: err, chat: msg ? [...x.chat, msg] : x.chat };
    });
  };
  const patchChat = (id: string, i: number, f: (m: Extract<ChatMsg, { who: "claude" }>) => ChatMsg) => set(id, (s) => ({ chat: s.chat.map((m, n) => (n === i && m.who === "claude" ? f(m) : m)) }));

  /** He typed in the box. After a pause, see if it's an edit he keeps making. */
  const onEdit = (id: string, text: string) => {
    edited.current[id] = text;
    if (lessonT.current) clearTimeout(lessonT.current);
    const s = now.current[id]; const v = s?.cur ? s.vers[s.cur] : null;
    if (!v?.wrote || !v.plan.flowId || s?.lesson || s?.ask || flat(v.wrote) === flat(text)) return;
    const { wrote } = v, flowId = v.plan.flowId;
    lessonT.current = setTimeout(() => {
      noticeEditAction(id, flowId, wrote, text).then((l) => { if (l && seen.current === id) set(id, () => ({ lesson: l })); }).catch(() => null);
    }, 4000);
  };

  /** Called as Send is pressed: what should happen once it has really gone. */
  const onSend = (id: string) => {
    const s = now.current[id]; const v = s?.cur ? s.vers[s.cur] : null;
    const text = textNow(id);
    const steps = (v?.steps ?? []).filter((x) => x.on);
    return {
      back: steps.some((x) => x.kind === "back"),
      after: async (scheduled: boolean): Promise<string | null> => {
        if (!v) return null;
        try {
          const r = await post<{ results: StepResult[] }>("/api/triage/steps", { id, steps, arm: scheduled, sent: { flowId: v.plan.flowId, wrote: v.wrote, text } });
          const bad = r.results.filter((x) => !x.ok);
          return bad.length ? bad.map((x) => x.line).join(" ") : r.results.map((x) => x.line).join(". ") || null;
        } catch (e) { return steps.length ? (e as Error).message : null; }
      },
    };
  };
  /** Nothing to send: do the steps now. */
  const doSteps = async (id: string) => {
    const s = now.current[id]; const v = s?.cur ? s.vers[s.cur] : null;
    if (!v || s?.running) return;
    set(id, () => ({ running: true }));
    try {
      const r = await post<{ results: StepResult[] }>("/api/triage/steps", { id, steps: v.steps.filter((x) => x.on) });
      set(id, () => ({ running: false, ran: r.results }));
    } catch (e) { set(id, () => ({ running: false, chatErr: (e as Error).message })); }
  };
  return { all, of: (id: string): ItemPlan | null => all[id] ?? null, load, show, pickFlow, tick, say, undoReply, onEdit, onSend, doSteps, patchChat, set, read };
}
export type Claude = ReturnType<typeof useClaude>;

// ---------- on the reply card ----------

/** The green strip on top of the reply: which workflow wrote it, and the way to change it (W). */
export function FlowStrip({ s, open, onOpen, c, id }: { s: ItemPlan | null; open: boolean; onOpen: (v: boolean) => void; c: Claude; id: string }) {
  const p = s?.plan ?? null;
  const v = s?.cur ? s.vers[s.cur] : null;
  const side = sideOf(s?.cur ?? null);
  if (s?.switching) return <div className="tc-strip" role="status"><span className="tc-flow busy">{s.switching}…</span></div>;
  if (!p || !v) return <div className="tc-strip"><span className={`tc-flow${s?.status === "loading" ? " busy" : ""}`}>{s?.status === "loading" ? "Working out how to answer…" : "Your reply"}</span></div>;
  const name = s?.cur === "mine" ? "Your draft" : p.call ? "Both answers written" : p.flowName ? `${p.flowNew ? "New · " : ""}${p.flowName}` : "Written for this one";
  const pick = Object.entries(s!.vers).filter(([k]) => k !== "mine" && !k.endsWith(":no"));
  return (
    <div className="tc-strip">
      <button type="button" className="tc-flow" aria-haspopup="menu" aria-expanded={open} title="Change workflow · W" onClick={() => onOpen(!open)}>{name} <i>▾</i></button>
      {p.call && side ? (
        <span className="tc-side" role="group" aria-label="Which answer">
          {(["yes", "no"] as const).map((x) => <button key={x} type="button" aria-pressed={side === x} onClick={() => { if (side !== x) c.show(id, `${keyOf(p)}:${x}`); }}>{x === "yes" ? p.call!.yesLabel : p.call!.noLabel}</button>)}
        </span>
      ) : null}
      {open ? (
        <PopMenu className="tc-menu" label="Workflows" onClose={() => onOpen(false)}>
          {s!.vers.mine ? <button role="menuitem" onClick={() => { onOpen(false); if (s!.cur !== "mine") c.show(id, "mine"); }}><span><b>Your draft</b><small>What was in the box before</small></span>{s!.cur === "mine" ? <em>✓</em> : null}</button> : null}
          {pick.map(([k, x]) => (
            <button key={k} role="menuitem" onClick={() => { onOpen(false); if (s!.cur?.split(":")[0] !== k.split(":")[0]) c.show(id, x.plan.call ? `${keyOf(x.plan)}:${x.plan.call.lean}` : k); }}>
              <span><b>{x.plan.flowName ?? "Written for this one"}</b><small>{x.plan.reasons[0]?.text ?? x.plan.lead}</small></span>{s!.cur?.split(":")[0] === k.split(":")[0] ? <em>✓</em> : null}
            </button>
          ))}
          {p.alts.filter((a) => !pick.some(([k]) => k.split(":")[0] === a.id)).map((a) => (
            <button key={a.id} role="menuitem" onClick={() => { onOpen(false); void c.pickFlow(id, { flowId: a.id, name: a.name }); }}><span><b>{a.name}</b><small>{a.why}</small></span></button>
          ))}
          <hr />
          {s!.vers.own ? null : <button role="menuitem" onClick={() => { onOpen(false); void c.pickFlow(id, "scratch"); }}><span>Write it from scratch</span></button>}
          <a role="menuitem" href="/workflows">See all workflows</a>
          <p className="tri-pop-note">↑↓ to look, ↵ rewrites the reply. Your edits are kept if you switch back.</p>
        </PopMenu>
      ) : null}
    </div>
  );
}

/** What else happens, above Send. A tick off means it doesn't. */
export function StepList({ s, onTick, title = "When you send" }: { s: ItemPlan | null; onTick: (id: string) => void; title?: string }) {
  const steps = s?.cur ? s.vers[s.cur]?.steps ?? [] : [];
  if (!steps.length) return null;
  return (
    <div className="tc-steps" role="group" aria-label={title}>
      <div className="tc-h">{title}</div>
      {steps.map((x) => (
        <label key={x.id}><input type="checkbox" checked={x.on} onChange={() => onTick(x.id)} /><span>{x.label}{x.slots && x.slots.length > 1 ? <small>{x.slots.map((t) => new Date(t.start).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })).join(" · ")}</small> : null}{x.note ? <small className="warn">{x.note}</small> : null}</span></label>
      ))}
    </div>
  );
}

// ---------- the panel ----------

const Star = () => <span className="tc-star" aria-hidden="true">✳</span>;

function FlowCard({ f, onKeep, onChange, onOnce }: { f: FlowDraft & { done?: "kept" | "once" }; onKeep: () => Promise<string | null>; onChange: () => void; onOnce: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="tc-card">
      <div className="tc-h g">New workflow</div>
      <b>{f.name}</b>
      <p><em>When</em> {f.when}</p>
      <ol>{f.steps.map((s, i) => <li key={i}><span>{s.text}</span>{s.tool ? <small>{s.tool}</small> : null}</li>)}</ol>
      {f.done ? <p className="tc-ok">{f.done === "kept" ? "Kept. I'll use it for the next one too." : "Used this once."}</p> : (
        <div className="tc-btns">
          <button type="button" className="primary" disabled={busy} onClick={async () => { setBusy(true); setErr(await onKeep()); setBusy(false); }}>{busy ? "Saving…" : "Keep it"}</button>
          <button type="button" onClick={onChange}>Change it</button>
          <button type="button" onClick={onOnce}>Just once</button>
        </div>
      )}
      {err ? <p className="tc-err">{err}</p> : null}
    </div>
  );
}
function HandCard({ task, id }: { task: string; id: string }) {
  const [st, setSt] = useState<"idle" | "busy" | "done" | string>("idle");
  const [title, ...rest] = task.split("\n");
  return (
    <div className="tc-card">
      <div className="tc-h g">Hand to Claude</div>
      <b>{title}</b>
      {st === "done" ? <p className="tc-ok">Claude has it. The result comes back in your brief.</p> : (
        <div className="tc-btns"><button type="button" className="primary" disabled={st === "busy"} onClick={async () => { setSt("busy"); const r = await giveClaudeAction(id, title, rest.join("\n")); setSt(r.ok ? "done" : r.error ?? "It didn't start."); }}>{st === "busy" ? "Starting…" : "Start it"}</button></div>
      )}
      {!/^(idle|busy|done)$/.test(st) ? <p className="tc-err">{st}</p> : null}
    </div>
  );
}
function Lesson({ line, rule, onYes, onNo }: { line: string; rule: string; onYes: () => void; onNo: () => void }) {
  return (
    <div className="tc-card tc-lesson">
      <div className="tc-h g">From your edits</div>
      <p>{line}</p><p><b>{rule}</b></p>
      <div className="tc-btns"><button type="button" className="primary" onClick={onYes}>Always do that</button><button type="button" onClick={onNo}>Just this one</button></div>
    </div>
  );
}
const Said = ({ text }: { text: string }) => <>{text.split(/\n{2,}/).map((p, i) => <p key={i}>{p.split(/(\*\*[^*]+\*\*)/).map((x, n) => (/^\*\*.+\*\*$/.test(x) ? <b key={n}>{x.slice(2, -2)}</b> : x))}</p>)}</>;

export function ClaudePanel({ id, title, s, c, hasReply, marks, plans, onClose, onRetry, boxRef, foot }: {
  id: string; title: string; s: ItemPlan | null; c: Claude;
  /** There's a reply box on screen, so its steps wait for Send. */
  hasReply: boolean;
  /** The email box can show which lines are new. */
  marks: boolean;
  /** This kind of item gets worked out by itself. The rest start when he asks. */
  plans: boolean;
  onClose: () => void; onRetry: () => void; boxRef: RefObject<HTMLTextAreaElement | null>; foot?: ReactNode;
}) {
  const [text, setText] = useState("");
  const [up, setUp] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const p = s?.plan ?? null;
  const steps = s?.cur ? s.vers[s.cur]?.steps ?? [] : [];
  const loading = plans && (!s || s.status === "loading");
  const n = (s?.chat.length ?? 0) + (s?.live?.text.length ?? 0) + (s?.live?.looks.length ?? 0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; if (!s?.live) return; }
    end.current?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
  useEffect(() => { const b = boxRef.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 140)}px`; } }, [text, boxRef]);
  const say = (t: string) => { if (!t.trim() || s?.live) return; setText(""); setUp(true); void c.say(id, t.trim()); };
  const lead = loading ? (hasReply ? "Reading it all before I say how I'd answer." : "Reading the thread, your past emails and your calendar.")
    : s?.status === "error" ? s.error ?? "I couldn't look into this one."
    : p?.lead ? p.lead : "Ask me about this one, or tell me what you want done.";
  const lastDid = s ? s.chat.map((m) => m.who === "claude" && m.did?.includes("Changed the reply")).lastIndexOf(true) : -1;
  return (
    <aside className={`tc-panel${up ? " up" : ""}`} aria-label={`Claude on ${title}`}>
      <style dangerouslySetInnerHTML={{ __html: "::highlight(claude-new){background-color:rgb(63 168 154 / 24%)}" }} />
      <div className="tc-top">
        <button type="button" className="tc-grab" aria-expanded={up} onClick={() => setUp(!up)}><Star /><span>{lead}</span><i aria-hidden>{up ? "▾" : "▴"}</i></button>
        <span className="tc-h">Claude</span>
        <button type="button" className="tc-x" aria-label="Hide Claude" title="Hide" onClick={onClose}>✕</button>
      </div>
      <div className="tc-in">
        <div className="tc-lead" aria-busy={loading}><Star /><p>{lead}{s?.status === "error" ? <> <button type="button" className="link" onClick={onRetry}>Try again</button></> : null}</p></div>
        {loading ? <div className="tc-wait" aria-hidden="true"><i /><i /><i /></div> : null}
        {s?.cur === "mine" ? <p className="tc-kept">There was already something in the box, so I left it. <button type="button" className="link" onClick={() => c.show(id, startOf(p!))}>Use mine</button></p> : null}
        {p?.checks.length ? <ul className="tc-checks">{p.checks.map((x) => <li key={x}>{x}</li>)}</ul> : null}
        {p?.call ? (
          <div className="tc-why"><div className="tc-h">What I weighed</div>
            {p.call.forYes.length ? <p><b>For {p.call.yesLabel.toLowerCase()}.</b> {p.call.forYes.join(" ")}</p> : null}
            {p.call.forNo.length ? <p><b>For {p.call.noLabel.toLowerCase()}.</b> {p.call.forNo.join(" ")}</p> : null}
            <p><b>I lean {p.call[p.call.lean === "yes" ? "yesLabel" : "noLabel"].toLowerCase()}.</b> {p.call.leanWhy}</p></div>
        ) : p?.reasons.length && s?.cur !== "mine" ? (
          <div className="tc-why"><div className="tc-h">{p.fit === "none" ? "Why" : "Why it reads this way"}</div>{p.reasons.map((r) => <p key={r.head}><b>{r.head.replace(/\.$/, "")}.</b> {r.text}</p>)}</div>
        ) : null}
        {p?.blanks.length && s?.cur !== "mine" ? <div className="tc-why"><div className="tc-h">Left for you</div>{p.blanks.map((b) => <p key={b.blank}><b>{b.blank}</b> {b.why}</p>)}</div> : null}
        {p?.flowNew && p.flowId && s?.cur !== "mine" ? (
          <div className="tc-card"><div className="tc-h g">New workflow</div><p>I noticed you answer these the same way, so I used <b>{p.flowName}</b>.</p>
            <div className="tc-btns"><button type="button" className="primary" onClick={() => { void setFlowAction(p.flowId!, "on"); c.set(id, (x) => ({ plan: { ...p, flowNew: false }, vers: Object.fromEntries(Object.entries(x.vers).map(([k, v]) => [k, v.plan === p ? { ...v, plan: { ...p, flowNew: false } } : v])) })); }}>Keep it</button>
              <button type="button" onClick={() => { void setFlowAction(p.flowId!, "off"); void c.pickFlow(id, "scratch"); }}>Not this one</button></div></div>
        ) : null}
        {!hasReply && steps.length ? (
          <div className="tc-card">
            {s?.ran ? s.ran.map((r) => <p key={r.id} className={r.ok ? "tc-ok" : "tc-err"}>{r.line}</p>) : (
              <><StepList s={s} onTick={(x) => c.tick(id, x)} title="What I'd do" /><div className="tc-btns"><button type="button" className="primary" disabled={s?.running || !steps.some((x) => x.on)} onClick={() => void c.doSteps(id)}>{s?.running ? "Doing it…" : steps.filter((x) => x.on).length > 1 ? "Do these" : "Do it"}</button></div></>
            )}
          </div>
        ) : null}
        {s?.lesson ? <Lesson {...s.lesson} onYes={() => { void addRuleAction(p?.flowId ?? null, s.lesson!.rule, s.lesson!.line); c.set(id, () => ({ lesson: null })); }} onNo={() => { void addRuleAction(p?.flowId ?? null, s.lesson!.rule, s.lesson!.line, "no"); c.set(id, () => ({ lesson: null })); }} />
          : s?.ask ? <Lesson line={s.ask.evidence ?? "You keep making the same change."} rule={s.ask.rule} onYes={() => { void setRuleAction(s.ask!.id, "on"); c.set(id, () => ({ ask: null })); }} onNo={() => { void setRuleAction(s.ask!.id, "no"); c.set(id, () => ({ ask: null })); }} /> : null}
        <div className="tc-chat" role="log" aria-label="Conversation with Claude">
          {s?.chat.map((m, i) => m.who === "you" ? <div key={i} className="tc-you">{m.text}</div> : (
            <div key={i} className="tc-me">
              {m.text ? <Said text={m.text} /> : null}
              {m.did?.length ? <p className="tc-did">{m.did.join(". ")}.{i === lastDid && s.back ? <>{marks ? " The new lines are marked." : ""} <button type="button" className="link" onClick={() => c.undoReply(id)}>Undo</button></> : null}</p> : null}
              {m.flow ? <FlowCard f={m.flow} onChange={() => { setText("Change the workflow: "); boxRef.current?.focus(); }}
                onKeep={async () => { const r = await keepFlowAction(m.flow!); if (!r.ok) return r.error; c.patchChat(id, i, (x) => ({ ...x, flow: { ...x.flow!, done: "kept" } })); void c.pickFlow(id, { flowId: r.id, name: m.flow!.name }, true); return null; }}
                onOnce={() => { c.patchChat(id, i, (x) => ({ ...x, flow: { ...x.flow!, done: "once" } })); say("Write this one that way, just once. Don't save the workflow."); }} /> : null}
              {m.handoff ? <HandCard task={m.handoff} id={id} /> : null}
            </div>
          ))}
          {s?.live ? (
            <div className="tc-me" aria-live="polite">
              {s.live.looks.map((l) => <p key={l.id} className={`tc-look${l.done ? " done" : ""}`}>{l.label}</p>)}
              {s.live.text ? <Said text={s.live.text} /> : s.live.looks.some((l) => !l.done) ? null : <div className="tc-wait" aria-label="Thinking"><i /><i /><i /></div>}
            </div>
          ) : null}
          {s?.chatErr ? <p className="tc-err" role="alert">{s.chatErr}</p> : null}
          <div ref={end} />
        </div>
      </div>
      <div className="tc-foot">
        {p?.ideas.length && !s?.chat.length && !text ? <div className="tc-ideas">{p.ideas.map((x) => <button key={x} type="button" onClick={() => say(x)}>{x}</button>)}</div> : null}
        <form className="tc-box" onSubmit={(e) => { e.preventDefault(); say(text); }}>
          <textarea ref={boxRef} rows={1} value={text} placeholder="Ask or tell Claude…" aria-label="Ask or tell Claude" onFocus={() => setUp(true)} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.nativeEvent.isComposing) return; if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); say(text); } if (e.key === "Escape") { e.currentTarget.blur(); setUp(false); } }} />
          <button type="submit" aria-label="Send to Claude" disabled={!text.trim() || !!s?.live}>↑</button>
        </form>
        {foot}
      </div>
    </aside>
  );
}
