"use client";

import { Fragment, useEffect, useState } from "react";
import "./nextfocus.css";
import { chooseWork, pickSet, takeBackClaudeAction } from "./actions";
import { HandPanel } from "./taskhand";
import type { TaskHand } from "@/lib/taskhand";
import type { ClaudeItem } from "@/lib/claudeline";
import type { CheckedT, PickT } from "./focuspick";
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
export function BlockList({ rows, curKey, peek, onPeek, checked = null, setId, onAdd }: { rows: BlockRow[]; curKey: string | null; peek: string | null; onPeek: (key: string | null) => void; checked?: CheckedT | null;
  /** The picked set (Pa1Q option 2): the calendar block's id, or null for a set picked in this Focus. With onAdd, rows get × and the list gets + Add. */
  setId?: string | null; onAdd?: () => void }) {
  // A Claude task you've called done is just done: it joins Yours as checked off and leaves Claude's count.
  const yours = rows.filter((r) => r.who !== "claude" || r.done);
  const claude = rows.filter((r) => r.who === "claude" && !r.done);
  const openMin = yours.filter((r) => !r.done && r.who === "you").reduce((s, r) => s + (r.task.minutes ?? 0), 0);
  const allDone = yours.length > 0 && yours.every((r) => r.done);
  const anyMarked = yours.some((r) => r.task.marked);
  const states = claude.map(claudeState);
  const asks = states.filter((s) => s.tone === "question").length;
  const ready = states.filter((s) => s.tone === "ready").length;
  const stuck = states.filter((s) => s.tone === "failed").length;
  const claudeNote = asks ? `${asks === 1 ? "1 question" : `${asks} questions`} for you` : ready ? `${ready} ready when you are` : stuck ? `${stuck} couldn't finish` : "Nothing needs you";
  return (
    <div className="fb">
      {yours.length ? (
        <div className="fb-g">
          <div className="fb-h"><span>Yours · {allDone ? `${yours.length} done` : yours.length}</span>{!allDone && openMin ? <span className="fb-hr">About {openMin} min</span> : null}</div>
          {yours.map((r, k) => {
            const now = !peek && !r.done && r.who === "you" && curKey === r.task.key;
            // Marked in triage (Pb1U): its own group up top, then the rest "if there's time".
            const sub = anyMarked && (k === 0 || !!yours[k - 1].task.marked !== !!r.task.marked)
              ? <div className={`fb-sub${r.task.marked ? "" : " then"}`}>{r.task.marked ? "You marked in triage" : "Then, if there's time"}</div> : null;
            return (
              <Fragment key={r.task.key}>{sub}
              <div className={`fb-r${now ? " now" : ""}${r.done ? " done" : ""}`}>
                <span className="fb-m" aria-hidden>{r.done ? <Check /> : null}</span>
                <span className="fb-t">{r.task.title}</span>
                {r.done ? (
                  <span className="fb-s">{checked && checked.title === r.task.title
                    ? <>{checked.state === "pending" ? `Marking it done in ${r.task.source ?? "your task tool"}…` : checked.state === "failed" ? "Done here, not in your task tool yet" : `Done${r.task.source ? ` in ${r.task.source}` : ""}`}
                      <form action={chooseWork} className="fb-inline fb-undo">
                        <input type="hidden" name="op" value="undo" /><input type="hidden" name="source" value={checked.source} />
                        <input type="hidden" name="id" value={checked.id ?? ""} /><input type="hidden" name="title" value={checked.title} />
                        <button type="submit" className="fp-link">Undo</button>
                      </form></>
                    : `Done${r.task.source ? ` in ${r.task.source}` : ""}`}</span>)
                  : r.who === "person" && r.hand ? <HandLink hand={r.hand} task={r.task} label={r.hand.line.split(" · ")[0]} className="fb-s fb-sl" />
                    : now ? <span className="fb-s on">On it now</span>
                      : r.task.minutes ? <span className="fb-s">{r.task.minutes} min</span> : null}
                {onAdd && !r.done && !now && !r.task.marked ? (
                  <form action={pickSet} className="fb-inline">
                    <input type="hidden" name="op" value="remove" /><input type="hidden" name="block" value={setId ?? ""} />
                    <input type="hidden" name="key" value={r.task.key} /><input type="hidden" name="title" value={r.task.title} />
                    <button type="submit" className="fb-x" aria-label={`Take ${r.task.title} out of this focus`} title="Take it out">×</button>
                  </form>
                ) : null}
              </div></Fragment>
            );
          })}
          {onAdd ? <button type="button" className="fb-add" onClick={onAdd}>+ Add from your list</button> : null}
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
