"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { awayAnswerAction, awayGiveAction, awayResumeAction, awayStopAction, awaySuggestAction, awayWhenAction, chooseWork, noteAction, noteUndoAction, noteWhenAction } from "./actions";
import { CheckedLine, DoneCircle, isRecent, type CheckedT, type PickT } from "./focuspick";
import { GoalMark } from "./goaltag";
import type { GoalTagT } from "@/lib/goalline";
import { TaskResultPanel } from "./taskhand";
import type { ClaudeItem, ClaudeNow } from "@/lib/claudeline";
import type { AwayPick, AwaySuggest } from "@/lib/awaybatch";
import { backSentence, type Back, type BackPick } from "@/lib/backto";
import { plusDays, ymd } from "@/lib/comesback";
import { noteWhens, type NoteMeeting, type NoteWhen } from "@/lib/notewhen";
import { ideaUndo } from "./ideabar";
import "./noteline.css";
import "./awaybar.css";

/**
 * Away's one row at the bottom (Paper "Give Claude work from Away (Dec 31)", Pa2G): Tasks, Claude, Read. Tasks and
 * Claude open a sheet (from the bottom on a phone, on the right on a desktop). Typing offers both at once: Add task,
 * or Give it to Claude. What just happened shows for a few seconds above the row, with Undo.
 */
type Sheet = "tasks" | "claude";
type Ask = { q: string; options: string[] };
type Toast =
  | { k: "claude"; n: number; id: string | null; back: Back | null; ask: Ask | null; late?: boolean }
  | { k: "task"; n: number; id: string; whens: NoteWhen[]; pick: NoteWhen; idea?: { goal: string | null } | null }
  | { k: "stopped"; n: number; id: string; title: string }
  | { k: "err"; n: number; msg: string };

const NARROW = "(max-width:760px),(hover:none)";
const narrow = () => typeof window !== "undefined" && window.matchMedia(NARROW).matches;
const FADE = 10_000, FADE_ASK = 15_000;

export function AwayBar({ mode, until, evening, meetings, quick, rest, cnow, checked, onRead, onState, session }: {
  mode: string; until: string | null; evening: boolean; meetings: NoteMeeting[]; quick: PickT[]; rest: PickT[]; cnow: ClaudeNow | null; checked: CheckedT | null;
  /** Opens the reading list. Null when there's nothing to read, and then the row has two. */
  onRead: (() => void) | null; onState: (s: "" | "sheet" | "typing") => void; session: string;
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [all, setAll] = useState(false);
  const [typing, setTyping] = useState<{ from: Sheet; low: boolean } | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [menu, setMenu] = useState(false);
  const [result, setResult] = useState<ClaudeItem | null>(null);
  const [mounted, setMounted] = useState(false);
  const seq = useRef(0);
  // Undo or an answer tapped while Claude's plan is still being written: kept until there's something to apply it to.
  const early = useRef<Record<number, { undo?: boolean; answer?: [string, string] }>>({});
  const suggest = useSuggest(sheet !== null, session);
  useEffect(() => { setMounted(true); }, []);

  const close = useCallback(() => { setSheet(null); setAll(false); setTyping((t) => (t && !t.low ? null : t)); }, []);
  useEffect(() => { onState(typing?.low ? "typing" : sheet ? "sheet" : ""); }, [sheet, typing, onState]);
  useEffect(() => () => onState(""), [onState]);

  const type = (from: Sheet) => {
    const low = narrow();
    if (low) { setSheet(null); setAll(false); } else { setSheet(from); setAll(false); }
    setToast(null); setMenu(false);
    setTyping({ from, low });
  };
  const typeRef = useRef(type);
  typeRef.current = type;

  // N types from anywhere here (before the global N, which goes to Needs you). Esc closes what's open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const inField = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (document.querySelector(".guard.peeking, .ip-root")) return;
      if (e.key === "Escape" && !inField && sheet) { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (inField || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "n") return;
      e.preventDefault(); e.stopPropagation();
      typeRef.current("tasks");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [sheet, close]);

  // The line about what just happened goes by itself, unless you're changing when.
  const settled = toast && !(toast.k === "claude" && !toast.id);
  const asking = toast?.k === "claude" && !!toast.ask;
  useEffect(() => {
    if (!settled || menu) return;
    const t = setTimeout(() => setToast(null), asking ? FADE_ASK : FADE);
    return () => clearTimeout(t);
  }, [settled, menu, asking, toast]);

  const whenOpts = { mode, until: until ? Date.parse(until) : null, evening, meetings };
  const addTask = async () => {
    const said = text.trim();
    if (!said || saving) return;
    const whens = noteWhens(said, { now: Date.now(), ...whenOpts });
    setSaving(true);
    const r = await noteAction({ text: said, via: mode, at: whens[0].at, line: whens[0].line }).catch(() => null);
    setSaving(false);
    if (!r?.ok) { setToast({ k: "err", n: ++seq.current, msg: "Couldn't save it. Try again." }); return; }
    setText(""); setTyping(null);
    setToast({ k: "task", n: ++seq.current, id: r.id, whens, pick: whens[0], idea: r.idea });
  };
  const give = async (g: { text: string } | { pick: AwayPick | PickT }) => {
    const n = ++seq.current;
    const typed = "text" in g;
    const pick = typed ? null : g.pick;
    const ask0 = pick && "ask" in pick ? pick.ask : null;
    early.current[n] = {};
    if (narrow()) close();
    setTyping(null); setMenu(false);
    if (typed) setText("");
    setToast({ k: "claude", n, id: null, back: null, ask: ask0 });
    const r = await awayGiveAction(typed ? g : { pick: { key: pick!.key, title: pick!.title, source: pick!.source ?? null, url: pick!.url ?? null, minutes: pick!.minutes ?? null } })
      .catch(() => ({ ok: false as const, error: "Claude couldn't start this. Try again." }));
    const e = early.current[n] ?? {};
    delete early.current[n];
    if (!r.ok) {
      if (e.undo) return;
      // Nothing typed is ever lost: it's back in the field the next time you type.
      if (typed) setText((cur) => cur || g.text);
      setToast({ k: "err", n, msg: r.error });
      return;
    }
    if (e.undo) { await awayStopAction(r.id).catch(() => null); router.refresh(); return; }
    let late = false;
    if (e.answer) late = !(await awayAnswerAction(r.id, ...e.answer).catch(() => ({ ok: false }))).ok;
    setToast((t) => (t && t.n !== n ? t : { k: "claude", n, id: r.id, back: r.back, ask: e.answer ? null : ask0 ?? r.ask, late }));
    router.refresh();
  };
  const undo = async () => {
    const t = toast;
    if (!t) return;
    setToast(null); setMenu(false);
    if (t.k === "task") await (t.idea ? ideaUndo(t.id) : noteUndoAction(t.id)).catch(() => null);
    else if (t.k === "stopped") { await awayResumeAction(t.id).catch(() => null); router.refresh(); }
    else if (t.k === "claude") {
      if (!t.id) { if (early.current[t.n]) early.current[t.n].undo = true; }
      else {
        const r = await awayStopAction(t.id).catch(() => ({ ok: false }));
        if (!r.ok) setToast({ k: "err", n: ++seq.current, msg: "Couldn't undo that. It may already be done." });
        router.refresh();
      }
    }
  };
  const reply = async (a: string) => {
    if (toast?.k !== "claude" || !toast.ask) return;
    const { n, id, ask } = toast;
    setToast({ ...toast, ask: null });
    if (!id) { if (early.current[n]) early.current[n].answer = [ask.q, a]; return; }
    const r = await awayAnswerAction(id, ask.q, a).catch(() => ({ ok: false }));
    if (!r.ok) setToast((t) => (t?.n === n && t.k === "claude" ? { ...t, late: true } : t));
  };
  const stop = async (x: ClaudeItem) => {
    const r = await awayStopAction(x.id).catch(() => ({ ok: false }));
    setToast(r.ok ? { k: "stopped", n: ++seq.current, id: x.id, title: x.title } : { k: "err", n: ++seq.current, msg: "Couldn't stop it. It may already be done." });
    setMenu(false);
    router.refresh();
  };
  const when = async (p: BackPick) => {
    if (toast?.k !== "claude" || !toast.id) return;
    setMenu(false);
    const { n, id } = toast;
    const back = await awayWhenAction(id, p).catch(() => null);
    setToast((t) => (t?.n !== n || t.k !== "claude" ? t : back ? { ...t, back } : { k: "err", n, msg: "Couldn't change that." }));
  };

  const working = cnow?.moving.length ?? 0;
  const typer = typing ? (
    <Typer key="typer" from={typing.from} low={typing.low} text={text} setText={setText} busy={saving}
      onTask={() => void addTask()} onClaude={() => { if (text.trim()) void give({ text: text.trim() }); }} onCancel={() => setTyping(null)} />
  ) : null;
  const line = toast ? (
    <div className="ab-now" role="status">
      {menu && toast.k === "claude" ? (
        <div className="nl-when" role="menu" aria-label="When it comes back">
          {backPicks(Date.now()).map((p) => <button key={p.label} type="button" role="menuitemradio" aria-checked={isPick(toast.back, p.pick)} className={isPick(toast.back, p.pick) ? "on" : ""} onClick={() => void when(p.pick)}>{p.label}</button>)}
        </div>
      ) : menu && toast.k === "task" ? (
        <div className="nl-when" role="menu" aria-label="When it comes back">
          {toast.whens.map((w) => <button key={w.key} type="button" role="menuitemradio" aria-checked={w.key === toast.pick.key} className={w.key === toast.pick.key ? "on" : ""}
            onClick={() => { setMenu(false); setToast({ ...toast, pick: w }); void noteWhenAction(toast.id, w.at, w.line).catch(() => null); }}>{w.pill}</button>)}
        </div>
      ) : null}
      <div className="ab-line">
        <span>{toast.k === "err" ? toast.msg : toast.k === "stopped" ? `Stopped: ${toast.title}` : toast.k === "task" && toast.idea ? (toast.idea.goal ? `Kept with ${toast.idea.goal}.` : "Kept. It waits on Goals.") : toast.k === "task" ? `Added. ${toast.pick.line}` : !toast.id ? "Giving it to Claude…" : `Started. ${startedWhen(toast.back)}`}</span>
        {toast.k === "err" ? null : (
          <span className="ab-acts">
            {(toast.k === "task" && !toast.idea) || (toast.k === "claude" && toast.id) ? <button type="button" aria-expanded={menu} onClick={() => setMenu(!menu)}>Change when</button> : null}
            <button type="button" className="dim" onClick={() => void undo()}>Undo</button>
          </span>
        )}
      </div>
      {toast.k === "claude" && toast.ask ? (
        <div className="ab-ask">
          <span>{toast.ask.q}</span>
          <span className="ab-chips">{toast.ask.options.map((o) => <button key={o} type="button" onClick={() => void reply(o)}>{o}</button>)}</span>
        </div>
      ) : toast.k === "claude" && toast.late ? <p className="ab-late">Claude had already started, so it will use its best guess.</p> : null}
    </div>
  ) : null;

  const open = (s: Sheet) => { setTyping(null); setAll(false); setSheet(sheet === s ? null : s); };
  return (
    <>
      <div className={`ab${typing?.low ? " low" : ""}`} data-live-hold={typing || menu ? "" : undefined}>
        {typing?.low ? typer : (
          <>
            {line}
            <div className={`ab-row${onRead ? "" : " two"}`}>
              <button type="button" aria-haspopup="dialog" aria-expanded={sheet === "tasks"} onClick={() => open("tasks")}><TaskIcon />Tasks</button>
              <button type="button" aria-haspopup="dialog" aria-expanded={sheet === "claude"} onClick={() => open("claude")}><Spark />Claude{working ? <span className="ab-n"><span aria-hidden> · </span>{working}<span className="ab-sr"> working</span></span> : null}</button>
              {onRead ? <button type="button" className="ab-read" aria-haspopup="dialog" onClick={() => { close(); onRead(); }}><BookIcon />Read</button> : null}
            </div>
          </>
        )}
      </div>
      {mounted && sheet ? createPortal(
        <SheetFrame label={sheet === "tasks" ? "Tasks" : "Claude"} onClose={close}>
          {sheet === "tasks" ? (
            <TaskSheet all={all} setAll={setAll} quick={quick} rest={rest} checked={checked} suggest={suggest} field={typer ?? <AddRow label="Add a task…" onClick={() => type("tasks")} />} onGive={(p) => void give({ pick: p })} />
          ) : (
            <ClaudeSheet now={cnow} suggest={suggest} field={typer ?? <AddRow label={working || cnow?.needs.length ? "Give Claude something else…" : "Give Claude something…"} onClick={() => type("claude")} />}
              onGive={(p) => void give({ pick: p })} onStop={stop} onOpen={setResult} />
          )}
          {/* On a phone the sheet covers the row, so Stop's Undo shows in here. */}
          {line ? <div className="as-now">{line}</div> : null}
        </SheetFrame>, document.body) : null}
      {mounted && result?.loop_id ? createPortal(<TaskResultPanel loopId={result.loop_id} task={{ title: result.title, source: null, url: null }} onClose={() => { setResult(null); router.refresh(); }} />, document.body) : null}
    </>
  );
}

// ---------- the sheet ----------

/** From the bottom over a dimmed screen on a phone, a panel on the right on a desktop. */
function SheetFrame({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; d: number } | null>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    // Opened by typing (N on a desktop): the field already has the focus.
    if (!box.current?.contains(was)) box.current?.focus({ preventScroll: true });
    return () => { if (was?.isConnected && (document.activeElement === document.body || !document.activeElement)) was.focus({ preventScroll: true }); };
  }, []);
  const move = (d: number) => { if (box.current) box.current.style.transform = d ? `translateY(${d}px)` : ""; };
  const end = () => { const d = drag.current?.d ?? 0; drag.current = null; if (d > 70) onClose(); else move(0); };
  return (
    <div className="as-root">
      <div className="as-scrim" onClick={onClose} aria-hidden />
      <section ref={box} className="as" role="dialog" aria-label={label} tabIndex={-1}>
        <div className="as-grab" onClick={onClose} aria-hidden
          onPointerDown={(e) => { drag.current = { y: e.clientY, d: 0 }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (drag.current) { drag.current.d = Math.max(0, e.clientY - drag.current.y); move(drag.current.d); } }}
          onPointerUp={end} onPointerCancel={end}><i /></div>
        <button type="button" className="as-x" aria-label="Close" onClick={onClose}><X /></button>
        <div className="as-body">{children}</div>
      </section>
    </div>
  );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="as-add" onClick={onClick}><Plus /><span>{label}</span><kbd>N</kbd></button>;
}

function TaskSheet({ all, setAll, quick, rest, checked, suggest, field, onGive }: {
  all: boolean; setAll: (v: boolean) => void; quick: PickT[]; rest: PickT[]; checked: CheckedT | null; suggest: AwaySuggest | null | undefined; field: ReactNode; onGive: (p: AwayPick | PickT) => void;
}) {
  const live = new Set(rest.map((t) => t.title.toLowerCase()));
  const three = quick.slice(0, 3);
  const picks = (suggest?.picks ?? []).filter((p) => live.has(p.title.toLowerCase()));
  const could = picks.filter((p) => !three.some((t) => t.title === p.title));
  const done = checked && isRecent(checked) ? <div className="as-was"><CheckedLine checked={checked} /></div> : null;
  if (all) {
    return (
      <>
        <button type="button" className="as-back" onClick={() => setAll(false)}><span aria-hidden>‹</span> Tasks</button>
        <h2>Today</h2>
        {done}
        <ul className="as-list">{rest.map((t) => {
          const p = picks.find((x) => x.title === t.title) ?? t;
          return <TaskRow key={t.key} t={t}>{t.minutes ? <small>{t.minutes} min</small> : null}<button type="button" className="as-spark" aria-label={`Give ${t.title} to Claude`} title="Give it to Claude" onClick={() => onGive(p)}><Spark /></button></TaskRow>;
        })}</ul>
        {rest.length ? null : <p className="as-none">Nothing left on today&apos;s list.</p>}
      </>
    );
  }
  return (
    <>
      <h2>Tasks</h2>
      {field}
      {done}
      {three.length ? (
        <>
          <h3>Quick ones</h3>
          <ul className="as-list">{three.map((t) => {
            // Claude could do this one too: the row stays where it is and offers Start.
            const p = picks.find((x) => x.title === t.title);
            return <TaskRow key={t.key} t={t}>{p ? <Start title={t.title} onClick={() => onGive(p)} /> : t.minutes ? <small>{t.minutes} min</small> : null}</TaskRow>;
          })}</ul>
        </>
      ) : null}
      <Could picks={could} loading={suggest === undefined && rest.length > 0} onGive={onGive} />
      {rest.length ? <button type="button" className="as-all" onClick={() => setAll(true)}><span>See all of today</span><span>{rest.length} <i aria-hidden>›</i></span></button> : <p className="as-none">Nothing left on today&apos;s list.</p>}
    </>
  );
}
function TaskRow({ t, sub, children }: { t: { key: string; title: string; url?: string | null; goal?: GoalTagT | null }; sub?: string; children?: ReactNode }) {
  return (
    <li className="as-r">
      <form action={chooseWork}>
        <input type="hidden" name="op" value="done" /><input type="hidden" name="key" value={t.key} /><input type="hidden" name="title" value={t.title} />
        <DoneCircle title={t.title} />
      </form>
      <span className="as-t">{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.title}</a> : t.title}{t.goal ? <GoalMark name={t.goal.name} icon={t.goal.icon} guess={t.goal.guess} className="as-goal" /> : sub ? <small>{sub}</small> : null}</span>
      {children}
    </li>
  );
}
function Start({ title, onClick }: { title: string; onClick: () => void }) {
  return <button type="button" className="as-start" aria-label={`Start: give ${title} to Claude`} onClick={onClick}><Spark />Start</button>;
}
function Could({ picks, loading, onGive }: { picks: AwayPick[]; loading: boolean; onGive: (p: AwayPick) => void }) {
  if (!picks.length && !loading) return null;
  return (
    <>
      <h3>Claude could do these</h3>
      {loading ? <p className="as-none" aria-busy="true">Looking at today&apos;s list…</p>
        : <ul className="as-list">{picks.map((p) => <TaskRow key={p.key} t={p} sub={cap(p.back)}><Start title={p.title} onClick={() => onGive(p)} /></TaskRow>)}</ul>}
    </>
  );
}

function ClaudeSheet({ now, suggest, field, onGive, onStop, onOpen }: { now: ClaudeNow | null; suggest: AwaySuggest | null | undefined; field: ReactNode; onGive: (p: AwayPick) => void; onStop: (x: ClaudeItem) => Promise<void>; onOpen: (x: ClaudeItem) => void }) {
  const [stopping, setStopping] = useState<string | null>(null);
  const moving = now?.moving ?? [], needs = now?.needs ?? [];
  const q = needs.filter((x) => x.kind === "question").length;
  if (!moving.length && !needs.length) {
    return (
      <>
        <h2>Claude</h2>
        <p className="as-sub">Give it something to work on while you&apos;re away. It looks things up and writes drafts. It never sends or books anything.</p>
        {field}
        <Could picks={suggest?.picks ?? []} loading={suggest === undefined} onGive={onGive} />
      </>
    );
  }
  const calm = q ? `${q === 1 ? "One question" : `${q} questions`} can wait for your brief.` : "Nothing needs you.";
  return (
    <>
      <h2>{moving.length ? `Claude is on ${moving.length === 1 ? "1 thing" : `${moving.length} things`}` : "Claude isn't working on anything"}</h2>
      <p className="as-sub">{calm}{moving.length && moving.every((x) => !x.when) ? " Back in your next brief." : ""}</p>
      <ul className="as-list as-cl">
        {moving.map((x) => (
          <li key={x.id} className="as-r">
            <span className="as-i c"><Spark /></span>
            <span className="as-t"><b>{x.title}</b><small>{x.line}{x.when ? `. ${x.when}` : ""}</small></span>
            <button type="button" className="as-stop" aria-label={`Stop ${x.title}`} disabled={stopping === x.id} onClick={() => { setStopping(x.id); void onStop(x).finally(() => setStopping(null)); }}>{stopping === x.id ? "Stopping…" : "Stop"}</button>
          </li>
        ))}
        {needs.map((x) => (
          <li key={x.id} className="as-r">
            <span className={`as-i ${x.kind === "ready" ? "ok" : "w"}`} aria-hidden>{x.kind === "ready" ? <Tick /> : x.kind === "question" ? "?" : "!"}</span>
            <span className="as-t"><b>{x.title}</b><small>{x.kind === "ready" ? "Done. Waiting in your next brief." : x.kind === "question" ? x.line : `${x.line.replace(/[.\s]+$/, "")}. It can wait for your brief.`}</small></span>
            {x.kind !== "failed" && x.loop_id ? <button type="button" className="as-read" aria-label={`${x.kind === "ready" ? "Read" : "Answer"}: ${x.title}`} onClick={() => onOpen(x)}>{x.kind === "ready" ? "Read" : "Answer"}</button> : null}
          </li>
        ))}
      </ul>
      {field}
    </>
  );
}

// ---------- typing ----------

/** The words, then one tap: a task for you, or work for Claude. On a phone it sits right above the keyboard. */
function Typer({ from, low, text, setText, busy, onTask, onClaude, onCancel }: { from: Sheet; low: boolean; text: string; setText: (v: string) => void; busy: boolean; onTask: () => void; onClaude: () => void; onCancel: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Focus inside the tap itself (layout effect), or iOS keeps the keyboard down.
  useLayoutEffect(() => { const el = input.current; el?.focus({ preventScroll: true }); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  useLayoutEffect(() => { const el = input.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 144)}px`; } }, [text]);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!low || !vv) return;
    const fit = () => box.current?.style.setProperty("--lift", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    fit();
    vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit);
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); };
  }, [low]);
  useEffect(() => {
    if (!low) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onCancel(); };
    window.addEventListener("pointerdown", out);
    return () => window.removeEventListener("pointerdown", out);
  }, [low, onCancel]);
  const off = busy || !text.trim();
  const enter = from === "claude" ? onClaude : onTask;
  return (
    <div ref={box} className={`ab-type${low ? " low" : ""}`}>
      <div className="ab-field">
        <Plus />
        <textarea ref={input} rows={1} value={text} maxLength={1000} enterKeyHint="done" placeholder={from === "claude" ? "What should Claude do?" : "Add a task…"} aria-label={from === "claude" ? "What should Claude do?" : "Add a task"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
            else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!off) enter(); }
          }} />
      </div>
      <div className="ab-two">
        <button type="button" disabled={off} onClick={onTask}>{busy ? "Adding…" : "Add task"}{from === "tasks" ? <kbd>↵</kbd> : null}</button>
        <button type="button" className="go" disabled={off} onClick={onClaude}><Spark />Give it to Claude{from === "claude" ? <kbd>↵</kbd> : null}</button>
      </div>
    </div>
  );
}

// ---------- bits ----------

/** What Claude could do from today's list. Asked for once, the first time a sheet opens, then kept for half an hour. */
function useSuggest(want: boolean, session: string) {
  const [s, setS] = useState<AwaySuggest | null | undefined>(undefined);
  const asked = useRef(false);
  useEffect(() => {
    if (!want || asked.current) return;
    asked.current = true;
    const key = `bm-away-could-${session}`;
    try { const c = JSON.parse(sessionStorage.getItem(key) ?? "null") as { at: number; s: AwaySuggest } | null; if (c && Date.now() - c.at < 30 * 60_000) { setS(c.s); return; } } catch { /* ask again */ }
    awaySuggestAction().then((r) => { setS(r); try { if (r.picks.length) sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), s: r })); } catch { /* fine */ } }).catch(() => setS(null));
  }, [want, session]);
  return s;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/\.$/, "");
const startedWhen = (b: Back | null) => (!b || (b.mode === "next" && !b.need_by) ? "In your next brief." : backSentence(b));
/** Next brief, tomorrow, the Monday after, or the moment it's done. */
function backPicks(now: number): { label: string; pick: BackPick }[] {
  const today = ymd(now), tomorrow = plusDays(today, 1);
  const wd = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = plusDays(today, (8 - wd) % 7 || 7);
  return [
    { label: "Next brief", pick: { mode: "next" } },
    { label: "Tomorrow morning", pick: { mode: "date", day: tomorrow } },
    ...(monday !== tomorrow ? [{ label: "Monday morning", pick: { mode: "date" as const, day: monday } }] : []),
    { label: "When it's done", pick: { mode: "moment" } },
  ];
}
const isPick = (b: Back | null, p: BackPick) => !!b && "mode" in p && b.mode === p.mode && (p.mode !== "date" || (!!b.at && ymd(b.at) === p.day));

const Spark = () => <svg className="ab-spark" width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M7 .5c.6 3.9 2.1 5.7 6.5 6.5C9.1 7.8 7.6 9.6 7 13.5 6.4 9.6 4.9 7.8.5 7 4.9 6.2 6.4 4.4 7 .5z" fill="currentColor" /></svg>;
const Plus = () => <svg className="ab-plus" width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
const X = () => <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden><path d="M1.5 1.500l9 9M10.5 1.500l-9 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>;
const Tick = () => <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2 7.500l3.3 3.300L12 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const TaskIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M8.5 12.200l2.4 2.4 4.6-5" /></svg>;
const BookIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden><path d="M12 6.500C10 5 7 4.5 3.5 4.500v14c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2v-14C17 4.5 14 5 12 6.500zM12 6.500v14" /></svg>;
