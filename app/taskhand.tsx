"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { HandoffPanel } from "./handoff";
import { DelegatePanel } from "./delegate";
import { ItemPanel, PanelFacts, PanelSection } from "./itempanel";
import { Markdown } from "./mdview";
import { agentResult, reviewAgentWork, settleTaskLoopAction, taskLoopAction, taskResultAction } from "./actions";
import type { AgentResult } from "@/lib/result";
import type { TaskHand } from "@/lib/taskhand";
import "./taskhand.css";

/**
 * Hand off a task from the user's task tool (Paper "Hand off a task (Dec 11)", Pa1A).
 * One component for every place a task shows (Focus, the Block it list, the block panel): it gives the task its
 * quiet item, then opens the same panels brief rows use. Nothing runs or sends until the user taps Start or Send.
 */

export type TaskLike = { key?: string | null; id?: string | null; title: string; source: string | null; url: string | null; minutes?: number | null };
export type HandKind = "claude" | "person";

const tool = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "your task tool");
const idOf = (t: TaskLike) => t.id ?? (t.key?.startsWith("task:") ? t.key.slice(5) : null);

/** The panel for one task. `context` is a line about where it was handed off from, e.g. "In your 10:20 focus block". */
export function TaskHandoff({ task, kind, onClose, onStarted }: { task: TaskLike; kind: HandKind; context?: string; onClose: () => void; onStarted?: (msg: string) => void }) {
  const router = useRouter();
  const [loopId, setLoopId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    let live = true;
    taskLoopAction({ key: task.key ?? null, id: idOf(task), title: task.title, source: task.source, url: task.url, minutes: task.minutes ?? null })
      .then((r) => { if (!live) return; if (r.ok) setLoopId(r.loopId); else setErr(r.error); })
      .catch(() => live && setErr("Couldn't open this task"));
    return () => { live = false; };
  }, [task.key, task.id, task.title, task.source, task.url, task.minutes]);
  const close = () => {
    if (loopId) void settleTaskLoopAction(loopId).then(() => router.refresh());
    onClose();
  };
  if (!mounted) return null;
  const label = kind === "claude" ? "Hand to Claude" : "Hand to a person";
  const panel = !loopId ? (
    <ItemPanel onClose={close} eyebrow={label} title={err ? "Couldn't get this ready" : task.title} label={label}>
      <p className="ip-note">{err ?? `Reading the task${task.source ? ` from ${tool(task.source)}` : ""}…`}</p>
    </ItemPanel>
  ) : kind === "claude" ? (
    <HandoffPanel loopId={loopId} onClose={close} onStarted={(m) => { onStarted?.(m.replace("Claude Code", "Claude").replace("in your next brief", "under this task")); router.refresh(); }} />
  ) : (
    <DelegatePanel loopId={loopId} onClose={close} onSent={(to) => { onStarted?.(`Sent to ${to}. It shows under the task and on Waiting.`); router.refresh(); }} />
  );
  return createPortal(panel, document.body);
}

/** "Hand off" with its two choices. In Focus it's a quiet link; on list rows a ··· button. A and P pick from the keyboard while it's open. */
export function HandOffMenu({ task, variant = "link", extra, context, onStarted }: {
  task: TaskLike; variant?: "link" | "dots"; extra?: React.ReactNode; context?: string; onStarted?: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<HandKind | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") setOpen(false);
      else if (e.key === "a" || e.key === "A") { e.preventDefault(); e.stopPropagation(); setKind("claude"); setOpen(false); }
      else if (e.key === "p" || e.key === "P") { e.preventDefault(); e.stopPropagation(); setKind("person"); setOpen(false); }
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("keydown", key, true); };
  }, [open]);
  return (
    <span className={`th-menu th-${variant}`} ref={ref} onClick={(e) => e.stopPropagation()}>
      {variant === "link"
        ? <button type="button" className="fp-link" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}><span className="fp-u">Hand off</span></button>
        : <button type="button" className="th-dots" aria-label={`More for ${task.title}`} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>···</button>}
      {open ? (
        <span className="th-pop" role="menu">
          <button type="button" role="menuitem" onClick={() => { setKind("claude"); setOpen(false); }}><span><i aria-hidden>✦</i> {variant === "link" ? "To Claude" : "Hand to Claude…"}</span><kbd>A</kbd></button>
          <button type="button" role="menuitem" onClick={() => { setKind("person"); setOpen(false); }}><span>{variant === "link" ? "To a person" : "Hand to a person…"}</span><kbd>P</kbd></button>
          {extra}
        </span>
      ) : null}
      {kind ? <TaskHandoff task={task} kind={kind} context={context} onClose={() => setKind(null)} onStarted={onStarted} /> : null}
    </span>
  );
}

/** One line under a task that says where its hand-off stands. Tapping it opens the result, the plan, or the person's thread. */
export function TaskHandLine({ hand, task, variant = "line" }: { hand: TaskHand; task: TaskLike; variant?: "line" | "row" }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const claude = hand.kind === "claude";
  const result = claude && (hand.tone === "ready" || hand.tone === "done" || hand.tone === "failed");
  const body = variant === "row" ? (
    <>
      <span className="th-mark" aria-hidden>{claude ? "✦" : "→"}</span>
      <span className="th-txt"><b>{claude && hand.tone === "ready" ? "Claude drafted this · ready to read" : hand.line.split(" · ")[0]}</b>
        <small>{claude && hand.tone === "ready" ? (hand.result_title ?? hand.line.split(" · ").slice(1).join(" · ")) : hand.line.split(" · ").slice(1).join(" · ") || `From ${tool(task.source)}`}</small></span>
      <span className="th-go" aria-hidden>›</span>
    </>
  ) : <span>{claude ? <i aria-hidden>✦ </i> : null}{hand.line}{hand.tone === "ready" || hand.tone === "failed" ? " ›" : ""}</span>;
  return (
    <>
      <button type="button" className={`th-line v-${variant} k-${hand.kind} t-${hand.tone}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>{body}</button>
      {open && mounted ? (result
        ? createPortal(<TaskResultPanel loopId={hand.loop_id} task={task} onClose={() => setOpen(false)} />, document.body)
        : claude ? createPortal(<HandoffPanel loopId={hand.loop_id} onClose={() => setOpen(false)} onStarted={() => undefined} />, document.body)
          : createPortal(<DelegatePanel loopId={hand.loop_id} onClose={() => setOpen(false)} />, document.body)) : null}
    </>
  );
}

type Made = Awaited<ReturnType<typeof taskResultAction>>;

/** What Claude made for a task, read in the panel. Looks good keeps it; nothing here marks the task done. */
export function TaskResultPanel({ loopId, task, onClose }: { loopId: string; task: TaskLike; onClose: () => void }) {
  const router = useRouter();
  const [d, setD] = useState<Made | undefined>(undefined);
  const [doc, setDoc] = useState<AgentResult | null | undefined>(undefined);
  const [busy, start] = useTransition();
  useEffect(() => {
    let on = true;
    taskResultAction(loopId).then((x) => {
      if (!on) return;
      setD(x);
      if (x?.status !== "failed" && x?.id) agentResult(x.id).then((r) => on && setDoc(r)).catch(() => on && setDoc(null));
      else setDoc(null);
    }).catch(() => on && setD(null));
    return () => { on = false; };
  }, [loopId]);
  const verdict = (v: "accepted" | "edited" | "rejected") => d && start(async () => { await reviewAgentWork(d.id, v); router.refresh(); onClose(); });
  const t = tool(task.source);
  const attached = d?.plan?.attached === "done" ? `Saved to the task in ${t} ✓` : d?.plan?.task ? `Saving it to the task in ${t}…` : null;
  const at = d?.finished_at ? new Date(d.finished_at).toLocaleString("en-US", { hour: "numeric", minute: "2-digit" }) : null;
  if (d === undefined) {
    return <ItemPanel onClose={onClose} eyebrow="Claude did this" title={task.title} label={task.title}><p className="ip-note" aria-busy="true">Opening it…</p></ItemPanel>;
  }
  if (!d) {
    return <ItemPanel onClose={onClose} eyebrow="Claude" title={task.title} label={task.title}><p className="ip-note">There&apos;s nothing back from Claude on this task yet.</p></ItemPanel>;
  }
  const failed = d.status === "failed";
  const kept = d.status === "accepted" || d.status === "edited";
  return (
    <ItemPanel
      onClose={onClose}
      label={task.title}
      eyebrow={[failed ? "Claude couldn't finish" : "Claude did this", at].filter(Boolean).join(" · ")}
      title={doc?.title ?? d.result_title ?? d.plan?.title ?? task.title}
      lede={<>On: {task.title}{attached && !failed ? <> · <span className="th-saved">{attached}</span></> : null}</>}
      openHref={d.result_url ?? task.url}
      openLabel={d.result_url ? "Open the original" : `Open in ${t}`}
      footer={failed || kept ? null : (
        <>
          <button type="button" className="primary" disabled={busy} onClick={() => verdict("accepted")}>Looks good</button>
          <button type="button" disabled={busy} onClick={() => verdict("edited")}>I changed it</button>
          <button type="button" className="ghost" disabled={busy} onClick={() => verdict("rejected")}>Throw it out</button>
        </>
      )}
    >
      {failed ? <PanelFacts rows={[["Why", d.error ?? "It didn't say.", true]]} /> : <PanelFacts rows={[["Your part", d.user_part, true]]} />}
      {failed ? null : doc === undefined ? <PanelSection label="What it wrote" rule><p className="ip-note" aria-busy="true">Opening it…</p></PanelSection>
        : doc?.md ? <PanelSection label="What it wrote" rule><article className="ip-doc"><Markdown md={doc.md} /></article></PanelSection>
          : <PanelSection label="What it wrote" rule><p className="ip-note">{d.result ?? "No copy yet. The next check-in reads it and puts it here."}</p></PanelSection>}
      {d.plan?.steps?.length ? (
        <PanelSection label="What it did" rule>
          <ul className="agent-steps">{d.plan.steps.map((s, i) => <li key={i} className={d.steps_done == null || i < d.steps_done ? "ok" : ""}>{s}</li>)}</ul>
        </PanelSection>
      ) : null}
      <p className="ip-note th-foot">{kept ? `You kept this. It's on the task in ${t}.` : `Looks good keeps it on the task. It doesn't mark the task done; that's still your check.`}</p>
    </ItemPanel>
  );
}
