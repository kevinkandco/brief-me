"use client";

import { Fragment, useEffect, useRef, useState, useTransition } from "react";
import "./nextfocus.css";
import { chooseWork, focusLaterAction, focusLaterUndoAction, pickSet, takeBackClaudeAction } from "./actions";
import { laterDefaults, laterOptions } from "@/lib/later";
import { HandPanel } from "./taskhand";
import type { TaskHand } from "@/lib/taskhand";
import type { ClaudeItem } from "@/lib/claudeline";
import { Hidden, type CheckedT, type PickT } from "./focuspick";
import "./focusblock.css";

/**
 * Focus on a block's own tasks (Paper "Focus on a block's tasks (Dec 11)", Pa1D). Kevin, Dec 11: a focus block that
 * holds several tasks is what this focus is about, so its tasks sit right under the title in two quiet groups:
 * the ones that are yours, and the ones Claude is on, each saying where it stands. No cards.
 */

/** done: what you checked off in this focus session (keys or titles). The page passes it because once you check a
 * task off nothing is "being worked on", so `working` itself doesn't reach Focus. */
export type BlockT = { tasks: PickT[]; done?: string[]; /** The calendar block holding them; null when the set was picked in this Focus. */ id?: string | null };

/** A block task and who has it now. */
export type BlockRow = { task: PickT; who: "you" | "claude" | "person"; done: boolean; hand: TaskHand | null; ask: ClaudeItem | null };

const handOf = (hands: Record<string, TaskHand>, t: PickT) => {
  const id = t.key.startsWith("task:") ? t.key.slice(5) : null;
  return (id ? hands[`id:${id}`] : null) ?? hands[`t:${t.title.trim().toLowerCase()}`] ?? null;
};

export function blockRows(block: BlockT, hands: Record<string, TaskHand>, done: Set<string>, asks: ClaudeItem[]): BlockRow[] {
  return block.tasks.map((t) => {
    const hand = handOf(hands, t);
    const who = hand?.kind === "claude" ? "claude" : hand?.kind === "person" ? "person" : "you";
    const isDone = done.has(t.key) || done.has(t.title);
    return { task: t, who, done: isDone, hand, ask: hand ? asks.find((a) => a.loop_id === hand.loop_id) ?? null : null };
  });
}

/** Where one of Claude's block tasks stands, in a few words, and what tapping it does. */
export function claudeState(r: BlockRow): { head: string; sub: string; act: string | null; tone: "working" | "ready" | "question" | "failed" | "kept" } {
  const h = r.hand!;
  if (r.ask?.kind === "question") return { head: "Claude has a question", sub: `Question · ${r.ask.line}`, act: "Answer", tone: "question" };
  if (h.tone === "working") {
    // "Claude is on it: comparing options · step 2 of 3" -> "Working · comparing options · step 2 of 3"
    const rest = h.line.replace(/^Claude (is on (it|round \d+)|starts in a minute)(:\s*| · )?/, "").trim();
    return { head: "Claude is working on this", sub: h.line.startsWith("Claude starts") ? "Starting in a minute" : `Working${rest ? ` · ${rest}` : ""}`, act: null, tone: "working" };
  }
  if (h.tone === "ready") return { head: "Claude's draft is ready", sub: `Draft ready${h.result_title ? ` · ${h.result_title}` : ""}`, act: "Read", tone: "ready" };
  if (h.tone === "failed") return { head: "Claude couldn't finish this", sub: "Couldn't finish · see why", act: "See why", tone: "failed" };
  return { head: "Done with Claude", sub: `Done${h.result_title ? ` · ${h.result_title}` : ""}`, act: "Open", tone: "kept" };
}

const Check = () => (
  <svg width="9" height="9" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** Opens a hand-off's panel (what Claude made, its plan while it runs, or the person's thread). */
export function HandLink({ hand, task, label, className = "fb-go" }: { hand: TaskHand; task: PickT; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
      {open && mounted ? <HandPanel hand={hand} task={{ key: task.key, title: task.title, source: task.source, url: task.url, minutes: task.minutes ?? null }} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function TakeBack({ hand }: { hand: TaskHand }) {
  return (
    <form action={takeBackClaudeAction} className="fb-inline">
      <input type="hidden" name="loop" value={hand.loop_id} />
      <button type="submit" className="fp-link">Take it back</button>
    </form>
  );
}

/** The block's tasks under the title: Yours, then what Claude is on. */
export function BlockList({ rows, curKey, peek, onPeek, checked = null, setId, until = null }: { rows: BlockRow[]; curKey: string | null; peek: string | null; onPeek: (key: string | null) => void; checked?: CheckedT | null; until?: string | null;
  /** The picked set (Pa1Q option 2): the calendar block's id, or null for a set picked in this Focus. With onAdd, rows get × and the list gets + Add. */
  setId?: string | null; onAdd?: () => void }) {
  // A Claude task you've called done is just done: it joins Yours as checked off and leaves Claude's count.
  const yours = rows.filter((r) => r.who !== "claude" || r.done);
  const claude = rows.filter((r) => r.who === "claude" && !r.done);
  const openMin = yours.filter((r) => !r.done && r.who === "you").reduce((s, r) => s + (r.task.minutes ?? 0), 0);
  const allDone = yours.length > 0 && yours.every((r) => r.done);
  // Pa1Y C: a row you just checked off stays crossed out in place for a moment, then folds into Done · N.
  const doneKeys = yours.filter((r) => r.done).map((r) => r.task.key).join("|");
  const prevDone = useRef<Set<string> | null>(null);
  const [striking, setStriking] = useState<Set<string>>(new Set());
  useEffect(() => {
    const nowDone = new Set(doneKeys ? doneKeys.split("|") : []);
    const before = prevDone.current;
    prevDone.current = nowDone;
    if (!before) return; // first load: nothing animates
    const fresh = [...nowDone].filter((k) => !before.has(k));
    if (!fresh.length) return;
    setStriking((s) => new Set([...s, ...fresh]));
    const t = setTimeout(() => setStriking((s) => { const n = new Set(s); fresh.forEach((k) => n.delete(k)); return n; }), 1400);
    return () => clearTimeout(t);
  }, [doneKeys]);
  const fresh = (r: BlockRow) => r.done && striking.has(r.task.key);
  const openYours = yours.filter((r) => !r.done || fresh(r));
  const doneYours = yours.filter((r) => r.done && !fresh(r)).reverse();
  const [showDone, setShowDone] = useState(false);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [note, setNote] = useState<{ msg: string; undo: (() => void) | null } | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 6000); return () => clearTimeout(t); }, [note]);
  const anyMarked = openYours.some((r) => r.task.marked);
  const states = claude.map(claudeState);
  const asks = states.filter((s) => s.tone === "question").length;
  const ready = states.filter((s) => s.tone === "ready").length;
  const stuck = states.filter((s) => s.tone === "failed").length;
  const claudeNote = asks ? `${asks === 1 ? "1 question" : `${asks} questions`} for you` : ready ? `${ready} ready when you are` : stuck ? `${stuck} couldn't finish` : "Nothing needs you";
  return (
    <div className="fb">
      {yours.length ? (
        <div className="fb-g">
          <div className="fb-h"><span>Yours · {allDone ? `${yours.length} done` : openYours.length}</span>{!allDone && openMin ? <span className="fb-hr">About {openMin} min</span> : null}</div>
          {openYours.map((r, k) => {
            const now = !peek && !r.done && r.who === "you" && curKey === r.task.key;
            const striking = r.done; // just checked off: crossed out in place for a moment, then it folds into Done
            // Marked in triage (Pb1U): its own group up top, then the rest "if there's time".
            const sub = anyMarked && (k === 0 || !!openYours[k - 1].task.marked !== !!r.task.marked)
              ? <div className={`fb-sub${r.task.marked ? "" : " then"}`}>{r.task.marked ? "You marked in triage" : "Then, if there's time"}</div> : null;
            const canPick = !now && !striking && r.who === "you";
            return (
              <Fragment key={r.task.key}>{sub}
              <div className={`fb-r${now ? " now" : ""}${striking ? " done striking" : ""}${canPick ? " pickable" : ""}${menuKey === r.task.key ? " menu" : ""}`}>
                <span className="fb-m" aria-hidden>{striking ? <Check /> : null}</span>
                {canPick ? (
                  // Pa1Y A: click any row and it's what you're on. The order is a suggestion.
                  <form action={chooseWork} className="fb-pickf">
                    <input type="hidden" name="op" value="pick" /><Hidden p={r.task} />
                    <button type="submit" className="fb-pick" title="Work on this"><span className="fb-t">{r.task.title}</span><span className="fb-go-on">Work on this</span></button>
                  </form>
                ) : <span className="fb-t">{r.task.title}</span>}
                {striking ? <span className="fb-s on">Done</span>
                  : r.who === "person" && r.hand ? <HandLink hand={r.hand} task={r.task} label={r.hand.line.split(" · ")[0]} className="fb-s fb-sl" />
                    : now ? <span className="fb-s on">On it now</span>
                      : r.task.minutes ? <span className="fb-s fb-min">{r.task.minutes} min</span> : null}
                {!striking && r.who === "you" ? (
                  <span className="fb-lw">
                    <button type="button" className="fb-later" aria-expanded={menuKey === r.task.key} onClick={() => setMenuKey(menuKey === r.task.key ? null : r.task.key)}>Later ▾</button>
                    {menuKey === r.task.key ? <RowLater task={r.task} setId={setId ?? null} until={until ?? null} onClose={() => setMenuKey(null)} onDone={(msg, undo) => { setMenuKey(null); setNote({ msg, undo }); }} /> : null}
                  </span>
                ) : null}
              </div></Fragment>
            );
          })}
          {doneYours.length ? (
            <div className={`fb-done${showDone ? " open" : ""}`}>
              <button type="button" className="fb-dh" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? "▾" : "▸"} Done · {doneYours.length}</button>
              {showDone ? doneYours.map((r) => (
                <div key={r.task.key} className="fb-dr">
                  <span className="fb-dm" aria-hidden />
                  <span className="fb-dt">{r.task.title}</span>
                  {checked && checked.title === r.task.title ? (
                    <form action={chooseWork} className="fb-inline fb-undo">
                      <input type="hidden" name="op" value="undo" /><input type="hidden" name="source" value={checked.source} />
                      <input type="hidden" name="id" value={checked.id ?? ""} /><input type="hidden" name="title" value={checked.title} />
                      <button type="submit" className="fp-link">Undo</button>
                    </form>
                  ) : r.task.source && r.task.key.startsWith("task:") ? <small>Done in {r.task.source}</small> : null}
                </div>
              )) : null}
            </div>
          ) : null}
          {note ? <p className="fb-note" role="status">{note.msg}{note.undo ? <> · <button type="button" className="fp-link" onClick={() => { note.undo!(); setNote(null); }}>Undo</button></> : null}</p> : null}
        </div>
      ) : null}
      {claude.length ? (
        <div className="fb-g">
          <div className="fb-h c"><span><i aria-hidden>✦</i> Claude is on {claude.length}</span><span className="fb-hr">{claudeNote}</span></div>
          {claude.map((r, k) => {
            const s = states[k];
            return (
              <div key={r.task.key} className={`fb-r c t-${s.tone}${peek === r.task.key ? " peek" : ""}`}>
                <span className="fb-m" aria-hidden>✦</span>
                <button type="button" className="fb-tt" onClick={() => onPeek(peek === r.task.key ? null : r.task.key)} aria-pressed={peek === r.task.key}>
                  <span className="fb-t">{r.task.title}</span>
                  <small>{s.sub}</small>
                </button>
                {s.act && r.hand ? <HandLink hand={r.hand} task={r.task} label={`${s.act} ›`} /> : s.tone === "working" ? <span className="fb-dots" aria-label="Working"><i /><i /><i /></span> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const clockOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

/** Later ▾ on a Focus row (Paper Pa1Y, B). Changed your mind: out of this focus, to wherever it should go. */
function RowLater({ task, setId, until, onClose, onDone }: { task: PickT; setId: string | null; until: string | null; onClose: () => void; onDone: (msg: string, undo: (() => void) | null) => void }) {
  const [pending, start] = useTransition();
  const [pick, setPick] = useState(false);
  const loopId = task.key.startsWith("loop:") ? task.key.slice(5) : null;
  const go = (choice: "next" | "at" | "triage", iso: string | null, msg: string) => start(async () => {
    await focusLaterAction(loopId!, choice, iso);
    onDone(msg, () => { void focusLaterUndoAction(loopId!); });
  });
  const opts = pick ? laterOptions(laterDefaults(null)) : [];
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
    const out = (e: MouseEvent) => { if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", out);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", out); window.removeEventListener("keydown", esc, true); };
  }, [onClose]);
  return (
    <div className="tri-pop tri-dismiss fb-pop" ref={ref} role="menu" aria-label="Later" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      {loopId ? (pick ? (
        opts.map((o) => <button key={o.key} role="menuitem" disabled={pending} onClick={() => go("at", o.at.toISOString(), `Back in Needs you ${o.label.toLowerCase()}`)}><span><b>{o.label}</b></span></button>)
      ) : (
        <>
          <button role="menuitem" disabled={pending} onClick={() => go("next", until ?? new Date(Date.now() + 3600_000).toISOString(), "Up first in your next focus")}><span><b>My next focus</b><small>Up first then. Stays held, not done.</small></span></button>
          <button role="menuitem" disabled={pending} onClick={() => go("at", until ?? new Date(Date.now() + 3600_000).toISOString(), `Back in Needs you${until ? ` at ${clockOf(until)}` : " in an hour"}`)}><span><b>After this focus</b><small>Back in Needs you{until ? ` at ${clockOf(until)}` : " in an hour"}</small></span></button>
          <button role="menuitem" onClick={() => setPick(true)}><span><b>Pick a time…</b><small>Your Later times</small></span></button>
          <hr />
          <button role="menuitem" disabled={pending} onClick={() => go("triage", null, "Back in triage")}><span><b>Not for focus</b><small>Back to triage now, unmarked</small></span></button>
        </>
      )) : (
        // A pick from your task tool: only out of this focus. The task itself isn't touched.
        <form action={pickSet} onSubmit={() => setTimeout(() => onDone("Out of this focus. Still on your list.", null), 0)}>
          <input type="hidden" name="op" value="remove" /><input type="hidden" name="block" value={setId ?? ""} />
          <input type="hidden" name="key" value={task.key} /><input type="hidden" name="title" value={task.title} />
          <button role="menuitem" type="submit"><span><b>Not in this focus</b><small>Stays on your list. The task isn&apos;t changed.</small></span></button>
        </form>
      )}
    </div>
  );
}
