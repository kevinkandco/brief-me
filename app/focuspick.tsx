"use client";

import { useState } from "react";
import { chooseWork } from "./actions";
import { HandOffMenu, TaskHandLine } from "./taskhand";
import type { TaskHand } from "@/lib/taskhand";

export type PickT = { key: string; title: string; why: string | null; source: string | null; url: string | null; minutes?: number | null; rank?: number | null; own?: boolean };
export type WorkingT = { title: string; key?: string | null; source?: string | null; url?: string | null; none?: boolean; own?: boolean; done?: string[]; at?: string } | null;

const Hidden = ({ p }: { p: PickT }) => (
  <>
    <input type="hidden" name="title" value={p.title} />
    <input type="hidden" name="key" value={p.key} />
    <input type="hidden" name="source" value={p.source ?? ""} />
    <input type="hidden" name="url" value={p.url ?? ""} />
    {p.own ? <input type="hidden" name="own" value="1" /> : null}
  </>
);

const Arrow = ({ dir }: { dir: "l" | "r" }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d={dir === "l" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** The last task you checked off in this focus session, and whether its task tool has it yet. */
export type CheckedT = { title: string; source: string; id: string | null; at: string; state: "pending" | "written" | "failed" | "local" };

export type RestT = { rest: PickT[]; more: number; source: string | null };

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/**
 * Focus: one task at a time, big, with quiet arrows outside it to flip through your picks and the rest of
 * today's list. No start button: whatever is showing is what you're on. "Something else" opens the whole
 * list (picks first), plus "Write my own" and "No task, just focus".
 */
export function FocusTask({ picks, rest, working, owns = [], checked = null, hands = {} }: { picks: PickT[]; rest: RestT; working: WorkingT; owns?: string[]; checked?: CheckedT | null; hands?: Record<string, TaskHand> }) {
  // Tasks you typed come first and stay until you mark them done.
  const mine: PickT[] = owns.map((t) => ({ key: `own:${t}`, title: t, why: null, source: null, url: null, own: true }));
  const list: (PickT & { pick?: boolean })[] = [...mine, ...picks.map((p) => ({ ...p, pick: true })), ...rest.rest];
  const kept = working?.title ? list.findIndex((p) => (working.key && p.key === working.key) || p.title === working.title) : -1;
  const [local, setLocal] = useState(0);
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState(false);
  const saved = !!working?.title; // you chose it (from the list, an arrow or your own words)
  // After a Done the list is one shorter: stay at the same spot, which now shows the next task.
  const at = Math.max(0, Math.min(local, list.length - 1));
  const i = saved ? kept : at;
  const cur = saved ? (kept >= 0 ? list[kept] : null) : list[at] ?? null;
  const title = saved && kept < 0 ? working!.title : cur?.title ?? null;
  const total = list.length;

  // Arrows: before you've chosen, flip in place; once you're on something, an arrow switches what you're on.
  const flip = (dir: "l" | "r") => {
    // Wraps around, so both arrows show whenever there's anything else to go to (your own task included).
    const others = total - (i >= 0 ? 1 : 0);
    const to = others < 1 ? null : i < 0 ? (dir === "l" ? total - 1 : 0) : (i + (dir === "l" ? -1 : 1) + total) % total;
    const p = to == null ? null : list[to];
    if (!p) return <span className="ft-arrow off" aria-hidden />;
    return saved ? (
      <form action={chooseWork}><input type="hidden" name="op" value="pick" /><Hidden p={p} /><button type="submit" className="ft-arrow" aria-label={`Switch to ${p.title}`} title={p.title}><Arrow dir={dir} /></button></form>
    ) : <button type="button" className="ft-arrow" aria-label={dir === "l" ? "Previous" : "Next"} title={p.title} onClick={() => setLocal(to!)}><Arrow dir={dir} /></button>;
  };

  // Tasks from a task tool are marked done there too; your own typed tasks only leave this list.
  const doneIn = cur && !cur.own && cur.source && cur.key.startsWith("task:") ? cur.source : null;
  const tool = checked ? checked.source.charAt(0).toUpperCase() + checked.source.slice(1) : "";
  const recent = checked && (checked.state === "failed" || checked.state === "pending" || Date.now() - new Date(checked.at).getTime() < 10 * 60_000);
  const label = working?.none ? "No task, just focus" : saved ? "You're working on" : total ? `What's first?${total > 1 ? ` · ${i + 1} of ${total}` : ""}` : "What are you working on?";
  const why = !saved && cur?.why ? cur.why.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]$/, "") : null;
  // Hand off: any task from a task tool, or a pick that is already an item. Your own typed tasks stay yours.
  const handTask = title && !working?.none && cur && !cur.own && (cur.key.startsWith("task:") || cur.key.startsWith("loop:"))
    ? { key: cur.key, title: cur.title, source: cur.source, url: cur.url, minutes: cur.minutes ?? null } : null;
  const handId = cur?.key.startsWith("task:") ? cur.key.slice(5) : null;
  const hand = handTask ? (handId ? hands[`id:${handId}`] : null) ?? hands[`t:${handTask.title.trim().toLowerCase()}`] ?? null : null;
  const meta = saved ? [cur?.source ? `From ${cur.source}` : null]
    : [cur?.source ? `From ${cur.source}` : null, why ? why.charAt(0).toLowerCase() + why.slice(1) : cur?.minutes ? `${cur.minutes} min` : null];

  return (
    <div className="ft">
      <div className="ft-label">{label}</div>
      {title && !working?.none ? (
        <div className="ft-row">
          {flip("l")}
          <h1>{(cur?.url ?? working?.url) ? <a href={(cur?.url ?? working?.url)!} target="_blank" rel="noreferrer">{title}</a> : title}</h1>
          {flip("r")}
        </div>
      ) : null}
      {(title || working?.none) && !own ? (
        <div className="ft-meta">
          {title && !working?.none ? (
            <form action={chooseWork} className="ft-done">
              <input type="hidden" name="op" value="done" />
              {cur ? <input type="hidden" name="key" value={cur.key} /> : null}
              <input type="hidden" name="title" value={title} />
              <button type="submit" aria-label={`Mark done${doneIn ? ` in ${doneIn}` : ""}`} title={`Mark done${doneIn ? ` in ${doneIn}` : ""}`}><Check /></button>
            </form>
          ) : null}
          {meta.filter(Boolean).map((m, k) => <span key={k}>{m}</span>)}
          {handTask && !hand ? <HandOffMenu task={handTask} /> : null}
          <button type="button" className="fp-link" aria-expanded={open} onClick={() => setOpen(!open)}><span className="fp-u">{working?.none ? "Pick something" : "Something else"}</span></button>
        </div>
      ) : null}
      {hand && handTask && !open && !own ? <TaskHandLine hand={hand} task={handTask} variant="row" /> : null}
      {checked && recent && !open && !own ? (
        <div className={`ft-checked s-${checked.state}`} role="status">
          <span className="ft-ck" aria-hidden><Check /></span>
          <span className="ft-ckt">{checked.title}</span>
          <span>{checked.state === "pending" ? `Done. Marking it done in ${tool}…` : checked.state === "failed" ? `Done here. Couldn't update ${tool}, so I'll try again next check-in.` : `Done in ${tool}.`}</span>
          <form action={chooseWork}>
            <input type="hidden" name="op" value="undo" /><input type="hidden" name="source" value={checked.source} />
            <input type="hidden" name="id" value={checked.id ?? ""} /><input type="hidden" name="title" value={checked.title} />
            <button type="submit" className="fp-link">Undo</button>
          </form>
        </div>
      ) : null}
      {own || (!title && !working?.none) ? (
        <div className="ft-ownwrap">
          <form action={chooseWork} className="ft-own">
            <input type="hidden" name="op" value="own" />
            <input name="title" placeholder="What are you working on?" autoFocus aria-label="What you're working on" maxLength={200} />
            <button type="submit" className="ft-go">Set</button>
          </form>
          {title ? <button type="button" className="fp-link" onClick={() => setOwn(false)}>Cancel</button> : <form action={chooseWork}><input type="hidden" name="op" value="none" /><button type="submit" className="fp-link">No task, just focus</button></form>}
        </div>
      ) : null}
      {open && !own ? (
        <div className="ft-list" role="menu">
          {list.map((p, k) => (
            <form action={chooseWork} key={p.key} onSubmit={() => setOpen(false)}>
              <input type="hidden" name="op" value="pick" /><Hidden p={p} />
              <button type="submit" role="menuitem" className={k === i ? "on" : ""}>
                <span>{p.title}</span>{p.pick ? <em>Pick</em> : p.minutes ? <small>{p.minutes}m</small> : null}
              </button>
            </form>
          ))}
          {rest.more ? <div className="ft-more">{rest.more} more from today{rest.source ? ` in ${rest.source}` : ""}</div> : null}
          <div className="ft-alt">
            <button type="button" className="fp-link" onClick={() => { setOwn(true); setOpen(false); }}>Write my own</button>
            <form action={chooseWork}><input type="hidden" name="op" value="none" /><button type="submit" className="fp-link">No task, just focus</button></form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Away: one small thing, if you asked for suggestions. "Not now" shows the next; after the last, nothing. */
export function SmallThing({ things, evening }: { things: PickT[]; evening: boolean }) {
  const [i, setI] = useState(0);
  const t = things[i];
  if (!t) return null;
  return (
    <div className="st">
      <span className="st-dot" aria-hidden />
      <span className="st-title">{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.title}</a> : t.title}</span>
      {t.minutes ? <span className="st-min">{t.minutes} min</span> : null}
      <button type="button" className="fp-link" onClick={() => setI(i + 1)}>{evening ? "Not tonight" : "Not now"}</button>
    </div>
  );
}
