"use client";

import { useEffect, useRef, useState, useTransition, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { goalPicks, tieTask, untieTask } from "./actions/goals";
import { GoalIcon } from "./goaltag";
import { PopMenu } from "./popmenu";
import { sayTask, useSpot } from "./tasks";
import type { GoalTagT } from "@/lib/goalline";

/**
 * Which goal a task moves, on any task (Paper "Goals as habits (Jan 1)", round 3). The picture is its goal; dashed is my
 * guess. Tapping it picks another goal or none, and that answer is kept and learned from.
 */
export function useTie(k: string) {
  const router = useRouter();
  const [busy, go] = useTransition();
  const tie = (goal: string | null, all = false, then?: () => void) => go(async () => {
    const r = await tieTask(k, goal, all).catch(() => null);
    if (!r?.ok) { sayTask({ line: r?.error?.replace(/\.$/, "") ?? "That didn't save. Try again" }); return; }
    sayTask({ line: r.line, undo: () => untieTask(r.was) });
    then?.();
    window.dispatchEvent(new Event("bm-task-changed"));
    router.refresh();
  });
  return { busy, tie };
}

// The same few goals for every menu on the page. Asked for once, the first time one opens.
let cached: { at: number; list: Promise<GoalTagT[]> } | null = null;
const goalsOnce = () => { if (!cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), list: goalPicks().catch(() => []) }; return cached.list; };

export function GoalMenu({ anchor, tag, settled, goals, busy, onPick, onClose }: { anchor: RefObject<HTMLElement | null>; tag: GoalTagT | null; /** He or I already said it's for no goal. */ settled?: boolean; goals?: GoalTagT[]; busy?: boolean; onPick: (id: string | null) => void; onClose: () => void }) {
  const at = useSpot(anchor, 270, 330);
  const [list, setList] = useState<GoalTagT[] | null>(goals ?? null);
  useEffect(() => { let on = true; if (!goals) void goalsOnce().then((l) => on && setList(l)); return () => { on = false; }; }, [goals]);
  if (!at) return null;
  const pick = (id: string | null) => { onClose(); onPick(id); };
  return createPortal(
    <div className="tk-pop bl-keep" style={{ left: at.left, top: at.top, bottom: at.bottom }} onClick={(e) => e.stopPropagation()}>
      <PopMenu key={list ? 1 : 0} className="gk-menu" label="Which goal does this move?" busy={busy} onClose={onClose}>
        {list ? list.map((g) => { const on = tag?.id === g.id; return (
          <button key={g.id} type="button" role="menuitemradio" aria-checked={on && !tag?.guess} onClick={() => (on && !tag?.guess ? onClose() : pick(g.id))}>
            <GoalIcon icon={g.icon} /><span>{g.name}</span>{on ? tag?.guess ? <small>My guess</small> : <i aria-hidden>✓</i> : null}
          </button>); }) : <span className="tk-wait">One second…</span>}
        {list && !list.length ? <span className="tk-wait">No goals yet. Add one on Goals.</span> : null}
        <hr />
        <button type="button" role="menuitemradio" aria-checked={!tag && !!settled} className="none" onClick={() => pick(null)}><GoalIcon icon="home" /><span>Not for a goal</span>{!tag && settled ? <i aria-hidden>✓</i> : null}</button>
      </PopMenu>
    </div>, document.body);
}

/** The picture on a task row. */
export function GoalPick({ k, title, tag, settled, goals, className = "" }: { k: string; title: string; tag: GoalTagT | null; settled?: boolean; goals?: GoalTagT[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { busy, tie } = useTie(k);
  if (!k.startsWith("task:")) return null;
  const say = tag ? (tag.guess ? `My guess: ${tag.name}` : `For ${tag.name}`) : "Not for a goal";
  return (
    <>
      <button ref={ref} type="button" disabled={busy} className={`gk${tag ? ` on ${tag.tone}` : ""}${tag?.guess ? " guess" : ""} ${className}`} aria-haspopup="menu" aria-expanded={open} title={say} aria-label={`${say}. Change the goal for ${title}`} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}><GoalIcon icon={tag ? tag.icon : "home"} /></button>
      {open ? <GoalMenu anchor={ref} tag={tag} settled={settled} goals={goals} busy={busy} onPick={(id) => tie(id)} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A guess waiting for an answer: Yes, or ⌄ for another goal. */
export function GoalYes({ k, title, tag, goals }: { k: string; title: string; tag: GoalTagT; goals?: GoalTagT[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { busy, tie } = useTie(k);
  return (
    <span className="gk-split">
      <button type="button" disabled={busy} title={`Yes, ${tag.name}`} aria-label={`Yes, ${title} is for ${tag.name}`} onClick={() => tie(tag.id)}>Yes</button>
      <button ref={ref} type="button" disabled={busy} aria-haspopup="menu" aria-expanded={open} aria-label={`Another goal for ${title}`} onClick={() => setOpen(!open)}><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
      {open ? <GoalMenu anchor={ref} tag={{ ...tag, guess: true }} goals={goals} busy={busy} onPick={(id) => tie(id)} onClose={() => setOpen(false)} /> : null}
    </span>
  );
}
