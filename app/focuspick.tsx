"use client";

import { useState } from "react";
import { chooseWork } from "./actions";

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

export type RestT = { rest: PickT[]; more: number; source: string | null };

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/**
 * Focus: one task at a time, big, with quiet arrows outside it to flip through your picks and the rest of
 * today's list. No start button: whatever is showing is what you're on. "Something else" opens the whole
 * list (picks first), plus "Write my own" and "No task, just focus".
 */
export function FocusTask({ picks, rest, working, owns = [] }: { picks: PickT[]; rest: RestT; working: WorkingT; owns?: string[] }) {
  // Tasks you typed come first and stay until you mark them done.
  const mine: PickT[] = owns.map((t) => ({ key: `own:${t}`, title: t, why: null, source: null, url: null, own: true }));
  const list: (PickT & { pick?: boolean })[] = [...mine, ...picks.map((p) => ({ ...p, pick: true })), ...rest.rest];
  const kept = working?.title ? list.findIndex((p) => (working.key && p.key === working.key) || p.title === working.title) : -1;
  const [local, setLocal] = useState(0);
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState(false);
  const saved = !!working?.title; // you chose it (from the list, an arrow or your own words)
  const i = saved ? kept : local;
  const cur = saved ? (kept >= 0 ? list[kept] : null) : list[local] ?? null;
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

  const label = working?.none ? "No task, just focus" : saved ? "You're working on" : total ? `What's first?${total > 1 ? ` · ${i + 1} of ${total}` : ""}` : "What are you working on?";
  const why = !saved && cur?.why ? cur.why.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]$/, "") : null;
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
          {title && saved ? (
            <form action={chooseWork} className="ft-done"><input type="hidden" name="op" value="done" />{cur ? <input type="hidden" name="key" value={cur.key} /> : null}<button type="submit" aria-label="Mark done" title="Mark done"><Check /></button></form>
          ) : null}
          {meta.filter(Boolean).map((m, k) => <span key={k}>{m}</span>)}
          <button type="button" className="fp-link" aria-expanded={open} onClick={() => setOpen(!open)}>{working?.none ? "Pick something" : "Something else"}</button>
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
