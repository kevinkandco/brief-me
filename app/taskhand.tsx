"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { HandoffPanel } from "./handoff";
import { DelegatePanel } from "./delegate";
import { ItemPanel, PanelFacts, PanelSection } from "./itempanel";
import { Markdown } from "./mdview";
import { agentResult, answerLessonAction, finishThreadAction, replyToClaudeAction, replyIdeasAction, settleTaskLoopAction, taskLoopAction, taskThreadAction, undoDoneAction } from "./actions";
import type { AgentResult } from "@/lib/result";
import type { TaskHand } from "@/lib/taskhand";
import type { Round } from "@/lib/followup";
import { OutlineOk } from "./backto";
import { backSentence, isQuestion, outlineLine } from "@/lib/backto";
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
    <HandoffPanel loopId={loopId} onClose={close} onStarted={(m) => { onStarted?.(m.replace("Claude Code", "Claude").replace("comes back in your next brief", "comes back under this task")); router.refresh(); }} />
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
      {open && mounted ? <HandPanel hand={hand} task={task} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * The panel a hand-off opens: what Claude made (and the thread with it), the plan while a first round runs, or the
 * person's thread. Portaled to the page so it docks on the right wherever the line sits.
 */
export function HandPanel({ hand, task, onClose }: { hand: TaskHand; task: TaskLike; onClose: () => void }) {
  const claude = hand.kind === "claude";
  const result = claude && (hand.tone === "ready" || hand.tone === "done" || hand.tone === "failed" || (hand.round ?? 1) > 1);
  return result
    ? createPortal(<TaskResultPanel loopId={hand.loop_id} task={task} onClose={onClose} />, document.body)
    : claude ? createPortal(<HandoffPanel loopId={hand.loop_id} onClose={onClose} onStarted={() => undefined} />, document.body)
      : createPortal(<DelegatePanel loopId={hand.loop_id} onClose={onClose} />, document.body);
}

const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { hour: "numeric", minute: "2-digit" }) : null);

/** One earlier round, folded to a line; tap to read what it made. */
function EarlierRound({ r }: { r: Round }) {
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState<AgentResult | null | undefined>(undefined);
  const toggle = () => {
    setOpen(!open);
    if (doc === undefined) agentResult(r.id).then(setDoc).catch(() => setDoc(null));
  };
  return (
    <div className={`th-round${open ? " on" : ""}`}>
      {r.reply ? <p className="th-you">{r.reply}</p> : null}
      <button type="button" className="th-fold" aria-expanded={open} onClick={toggle}>
        <span><i aria-hidden>✦</i> {r.status === "failed" ? "Couldn't finish" : (r.result_title ?? r.title)}{hm(r.finished_at) ? ` · ${hm(r.finished_at)}` : ""}</span><b aria-hidden>›</b>
      </button>
      {open ? (doc === undefined ? <p className="ip-note" aria-busy="true">Opening it…</p>
        : doc?.md ? <article className="ip-doc"><Markdown md={doc.md} /></article>
          : <p className="ip-note">{r.result ?? r.error ?? "Nothing saved from this round."}</p>) : null}
    </div>
  );
}

/** "Noted for next time" (Pa1C F): what Brief Me took from Kevin's replies, kept only once he says Right or rewords it. */
function Lesson({ d, reload }: { d: Round; reload: () => Promise<unknown> }) {
  const l = d.plan?.lesson;
  const [fix, setFix] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (!l || l.state === "dismissed") return null;
  const answer = (right: boolean, words?: string) => start(async () => { await answerLessonAction(d.id, right, words); setFix(null); await reload(); });
  return (
    <section className="th-lesson">
      <p className="th-lesson-k">{l.state === "saved" ? "Brief Me will remember" : "Noted for next time"}</p>
      <p>{l.text}</p>
      {l.state === "pending" ? (fix === null ? (
        <p className="th-lesson-a">
          <button type="button" className="th-link ok" disabled={busy} onClick={() => answer(true)}>Right</button>
          <button type="button" className="th-link" disabled={busy} onClick={() => setFix(l.text)}>Not quite…</button>
        </p>
      ) : (
        <form className="th-lesson-fix" onSubmit={(e) => { e.preventDefault(); answer(false, fix); }}>
          <textarea rows={2} value={fix} aria-label="How you'd put it" onChange={(e) => setFix(e.target.value)} />
          <p className="th-lesson-a">
            <button type="submit" className="th-link ok" disabled={busy}>Save</button>
            <button type="button" className="th-link" disabled={busy} onClick={() => answer(false, "")}>Forget it</button>
          </p>
        </form>
      )) : null}
    </section>
  );
}

/**
 * What Claude made for a task, read in the panel, and the thread with Claude (Paper "Follow up on a hand-off (Dec 11)", Pa1C).
 * Reply to Claude starts the next round right away with what this one made; earlier rounds fold to a line.
 * Kevin (Dec 11): "it should learn from what I do. the main interaction is just to reply until I'm done and consider it done".
 * So no grading buttons: reply until it's right, then one quiet Done (Pa1C E). Done closes it here and checks off the task in the
 * task tool too (Dec 11, Cara and Tim), and shows what Brief Me took from the replies for a one-tap Right (Pa1C F). Reply reopens; Undo for a slip.
 */
export function TaskResultPanel({ loopId, task, onClose }: { loopId: string; task: TaskLike; onClose: () => void }) {
  const router = useRouter();
  const [rounds, setRounds] = useState<Round[] | null | undefined>(undefined);
  const [doc, setDoc] = useState<AgentResult | null | undefined>(undefined);
  const [ideas, setIdeas] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const docFor = useRef<string | null>(null);
  const load = () => taskThreadAction(loopId).then((x) => setRounds(x)).catch(() => setRounds(null));
  useEffect(() => { void load(); }, [loopId]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = rounds?.length ? rounds[rounds.length - 1] : null;
  const working = d?.status === "queued" || d?.status === "running";
  // Read the newest round's result once it's back; ask for a few suggested replies.
  useEffect(() => {
    if (!d || working || d.status === "failed" || docFor.current === d.id) return;
    docFor.current = d.id;
    setDoc(undefined);
    agentResult(d.id).then(setDoc).catch(() => setDoc(null));
    if (d.status === "done" || d.status === "accepted" || d.status === "edited") replyIdeasAction(d.id).then(setIdeas).catch(() => setIdeas([]));
  }, [d?.id, d?.status, working]); // eslint-disable-line react-hooks/exhaustive-deps
  // While Claude works, check back every 20 seconds.
  useEffect(() => {
    if (!working) return;
    const t = window.setInterval(() => { void load(); }, 20000);
    return () => window.clearInterval(t);
  }, [working, loopId]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = () => d && start(async () => {
    setErr(null);
    const r = await finishThreadAction(d.id);
    if (!r.ok) { setErr("error" in r ? r.error : "Couldn't close it."); return; }
    if (d.status === "failed") { router.refresh(); onClose(); return; }
    await load(); router.refresh();
    // What Brief Me learned is written a few seconds after the tap.
    window.setTimeout(() => { void load(); }, 5000);
    window.setTimeout(() => { void load(); }, 12000);
  });
  const undo = () => d && start(async () => { await undoDoneAction(d.id); docFor.current = null; await load(); router.refresh(); });
  const send = (words: string) => {
    if (!d || !words.trim()) return;
    // Show the reply at once; the round is saved in the background of this tap and Claude's steps follow a few seconds later.
    setErr(null); setSent(words.trim()); setText("");
    start(async () => {
      const r = await replyToClaudeAction(d.id, words);
      if (!r.ok) { setErr(r.error); setText(words); setSent(null); return; }
      setIdeas([]); docFor.current = null;
      await load();
      setSent(null);
      window.setTimeout(() => { void load(); }, 6000);
      router.refresh();
    });
  };
  const t = tool(task.source);
  if (rounds === undefined) {
    return <ItemPanel onClose={onClose} eyebrow="Claude did this" title={task.title} label={task.title}><p className="ip-note" aria-busy="true">Opening it…</p></ItemPanel>;
  }
  if (!d) {
    return <ItemPanel onClose={onClose} eyebrow="Claude" title={task.title} label={task.title}><p className="ip-note">There&apos;s nothing back from Claude on this task yet.</p></ItemPanel>;
  }
  const failed = d.status === "failed";
  // Stopped at the outline for an OK (lib/backto.ts). A question from Claude is still just a question.
  const back = d.plan?.back ?? null;
  const outline = d.status === "done" && back?.stage === "outline" && !isQuestion(d.user_part);
  const kept = d.status === "accepted" || d.status === "edited";
  const earlier = rounds!.slice(0, -1);
  const attached = d.plan?.attached === "done" ? `Saved to the task in ${t} ✓` : d.plan?.task && !working && !failed && back?.stage !== "outline" ? `Saving it to the task in ${t}…` : null;
  const at = hm(working ? d.created_at : d.finished_at);
  const replyBox = working ? null : (
    <form className="th-reply" onSubmit={(e) => { e.preventDefault(); send(text); }}>
      {ideas.length && !text && !kept ? (
        <div className="th-ideas">{ideas.map((x) => <button key={x} type="button" disabled={busy} onClick={() => send(x)}>{x}</button>)}</div>
      ) : null}
      <div className="th-box">
        <textarea rows={1} value={text} placeholder={kept ? "Reply to reopen it…" : outline ? "Tell Claude what to change…" : "Reply to Claude…"} aria-label="Reply to Claude" disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
        <button type="submit" aria-label="Send to Claude" disabled={busy || !text.trim()}>↑</button>
      </div>
      {err ? <p className="ip-note th-err">{err}</p> : null}
    </form>
  );
  return (
    <ItemPanel
      onClose={onClose}
      label={task.title}
      eyebrow={[working ? "Claude is on it" : kept ? "Done" : failed ? "Claude couldn't finish" : outline ? "Claude stopped at the outline" : "Claude did this", kept && rounds!.length > 1 ? `${rounds!.length} rounds` : null, at].filter(Boolean).join(" · ")}
      title={working ? (rounds![0].result_title ?? rounds![0].title) : (doc?.title ?? d.result_title ?? d.title ?? task.title)}
      lede={outline ? outlineLine(back!) : <>On: {task.title}{attached ? <> · <span className="th-saved">{attached}</span></> : null}</>}
      openHref={d.result_url ?? task.url}
      openLabel={d.result_url ? "Open the original" : `Open in ${t}`}
      footer={working ? null : (
        <div className="th-foot-col">
          {replyBox}
          {kept ? (
            <p className="ip-note th-donebar"><span>Done by mistake? <button type="button" className="th-link" disabled={busy} onClick={undo}>Undo</button></span><span>{d.plan?.task_done ? `Checked off in ${t}` : "Gone from your Claude list"}</span></p>
          ) : outline ? (
            <div className="th-verdicts"><OutlineOk key={d.id} dispatchId={d.id} onOk={() => { setIdeas([]); docFor.current = null; void load(); router.refresh(); }} /></div>
          ) : (
            <div className="th-verdicts">
              <button type="button" disabled={busy} onClick={finish}>✓ Done</button>
              <span className="ip-note">{d.plan?.task ? `Checks the task off here and in ${t}.` : "Closes it here."}</span>
            </div>
          )}
        </div>
      )}
    >
      {kept && !sent ? (
        <>
          <div className="th-thread">{rounds!.map((r) => <EarlierRound key={r.id} r={r} />)}</div>
          <Lesson d={d} reload={load} />
        </>
      ) : null}
      {kept && !sent ? null : earlier.length ? <div className="th-thread">{earlier.map((r) => <EarlierRound key={r.id} r={r} />)}</div> : null}
      {sent ? (
        <>
          {d.status === "failed" ? null : <div className="th-thread"><EarlierRound r={d} /></div>}
          <p className="th-you">{sent}</p>
          <section className="th-claude"><p><i aria-hidden>✦</i> On it.</p></section>
        </>
      ) : null}
      {sent || kept ? null : d.reply ? <p className="th-you">{d.reply}</p> : null}
      {sent || kept ? null : working ? (
        <section className="th-claude">
          <p><i aria-hidden>✦</i> {d.doing ?? "On it."}</p>
          {d.steps.length && back?.stage !== "outline" ? (
            <ul className="th-live">{d.steps.map((s, i) => {
              const n = d.steps_done ?? 0;
              return <li key={i} className={i < n ? "ok" : i === n && d.status === "running" ? "now" : ""}>{i === n && d.status === "running" && d.progress && d.steps_done != null ? d.progress : s}</li>;
            })}</ul>
          ) : null}
          <p className="ip-note">You can close this. {back ? backSentence(back) : "It shows under the task when it's back, and stays out of your way until then."}</p>
        </section>
      ) : (
        <>
          {failed ? <PanelFacts rows={[["Why", d.error ?? "It didn't say.", true]]} /> : outline ? null : <PanelFacts rows={[["Your part", d.user_part, true]]} />}
          {failed ? null : doc === undefined ? <PanelSection label="What it wrote" rule><p className="ip-note" aria-busy="true">Opening it…</p></PanelSection>
            : doc?.md ? <PanelSection label={outline ? null : "What it wrote"} rule={!outline}><article className={`ip-doc${outline ? " outline" : ""}`}><Markdown md={doc.md} /></article></PanelSection>
              : <PanelSection label="What it wrote" rule><p className="ip-note">{d.result ?? "No copy yet. The next check-in reads it and puts it here."}</p></PanelSection>}
          {d.steps.length && !outline ? (
            <PanelSection label="What it did" rule>
              <ul className="agent-steps">{d.steps.map((s, i) => <li key={i} className={d.steps_done == null || i < d.steps_done ? "ok" : ""}>{s}</li>)}</ul>
            </PanelSection>
          ) : null}
          {err ? <p className="ip-note th-err">{err}</p> : null}
        </>
      )}
    </ItemPanel>
  );
}
