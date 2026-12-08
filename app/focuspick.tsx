"use client";

import { useState, type ReactNode } from "react";
import { chooseWork } from "./actions";

export type PickT = { key: string; title: string; why: string | null; source: string | null; url: string | null; minutes?: number | null; rank?: number | null };
export type WorkingT = { title: string; key?: string | null; source?: string | null; url?: string | null; none?: boolean; own?: boolean; done?: string[] } | null;

const Hidden = ({ p }: { p: PickT }) => (
  <>
    <input type="hidden" name="title" value={p.title} />
    <input type="hidden" name="key" value={p.key} />
    <input type="hidden" name="source" value={p.source ?? ""} />
    <input type="hidden" name="url" value={p.url ?? ""} />
  </>
);

const Arrow = ({ dir }: { dir: "l" | "r" }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d={dir === "l" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** "What's first?": one pick at a time with why, flip with arrows, write your own, or no task at all. */
export function PickCard({ picks, windowMin, music }: { picks: PickT[]; windowMin: number | null; music?: ReactNode }) {
  const [i, setI] = useState(0);
  const [own, setOwn] = useState(picks.length === 0);
  const p = picks[i];
  const why = p?.why ? p.why.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 3) : [];
  return (
    <div className="fp">
      <h1>What&apos;s first?</h1>
      <p className="g-sub">{picks.length ? `One thing at a time. Here's my pick${windowMin ? ` for the next ${windowMin} minutes` : ""}.` : "Tell me what you're working on, or just focus."}</p>
      {own ? (<>
        {music}
        <form action={chooseWork} className="fp-own">
          <input type="hidden" name="op" value="own" />
          <input name="title" placeholder="What are you working on?" autoFocus aria-label="What you're working on" maxLength={200} />
          <button type="submit" className="primary">Work on this</button>
          {picks.length ? <button type="button" className="fp-link" onClick={() => setOwn(false)}>Back to my picks</button> : null}
        </form>
      </>) : p ? (
        <>
          <div className="fp-card">
            <div className="fp-eyebrow">{p.rank ? `Where to focus #${p.rank}` : "From your plan today"}</div>
            <div className="fp-title">{p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.title}</a> : p.title}</div>
            <div className="fp-meta">{[p.source, p.minutes ? `${p.minutes} min` : null].filter(Boolean).join(" · ")}</div>
            {why.length ? <ul className="fp-why">{why.map((w, k) => <li key={k}>{w}</li>)}</ul> : null}
            {picks.length > 1 ? (
              <div className="fp-flip">
                <button type="button" aria-label="Previous pick" disabled={i === 0} onClick={() => setI(i - 1)}><Arrow dir="l" /></button>
                <span>{i + 1} / {picks.length}</span>
                <button type="button" aria-label="Next pick" disabled={i === picks.length - 1} onClick={() => setI(i + 1)}><Arrow dir="r" /></button>
              </div>
            ) : null}
          </div>
          {music}
          <form action={chooseWork} className="fp-go"><input type="hidden" name="op" value="pick" /><Hidden p={p} /><button type="submit" className="primary">Work on this</button></form>
        </>
      ) : null}
      <div className="fp-links">
        {!own ? <button type="button" className="fp-link" onClick={() => setOwn(true)}>Write my own</button> : null}
        <form action={chooseWork}><input type="hidden" name="op" value="none" /><button type="submit" className="fp-link">No task, just focus</button></form>
      </div>
    </div>
  );
}

/** In focus: the task you're on, with quiet arrows to switch to another pick and a way to say it's done. */
export function WorkingOn({ working, picks }: { working: NonNullable<WorkingT>; picks: PickT[] }) {
  const at = picks.findIndex((p) => p.key === working.key);
  const others = picks.filter((p) => p.key !== working.key);
  const prev = at > 0 ? picks[at - 1] : at === -1 ? others[others.length - 1] : null;
  const next = at >= 0 && at < picks.length - 1 ? picks[at + 1] : at === -1 ? others[0] : null;
  const flip = (p: PickT | null | undefined, dir: "l" | "r") => p ? (
    <form action={chooseWork}><input type="hidden" name="op" value="pick" /><Hidden p={p} /><button type="submit" className="wo-arrow" aria-label={`Switch to ${p.title}`} title={p.title}><Arrow dir={dir} /></button></form>
  ) : <span className="wo-arrow off" aria-hidden />;
  return (
    <div className="wo">
      <div className="wo-label">You&apos;re working on</div>
      <div className="wo-row">
        {flip(prev, "l")}
        <h1>{working.url ? <a href={working.url} target="_blank" rel="noreferrer">{working.title}</a> : working.title}</h1>
        {flip(next, "r")}
      </div>
      <form action={chooseWork} className="wo-meta">
        <input type="hidden" name="op" value="done" />
        <span>{working.own ? "Your words" : working.source ? `From ${working.source}` : "From your picks"} · </span>
        <button type="submit" className="fp-link">Done</button>
      </form>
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
