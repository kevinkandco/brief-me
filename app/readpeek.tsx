"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MarkRead, useMarkRead } from "./markread";
import { AddButton, IssueLink, SearchField, SearchResults, SenderIssues, Wait, byDay, dayOf, searching, useAdds, useMore, type Who } from "./readmore";
import type { Issue } from "@/lib/readmore";
import type { ModeReading, ReadItem } from "@/lib/reading";
import "./listpeek.css";
import "./readpeek.css";

/**
 * Reading from inside Focus and Away (Dec 22). Opening a newsletter here never changes the mode: pings stay held and
 * closing it comes back. Away names the next one; Focus keeps headlines away from your task and only shows them in the
 * list on the left. No counts, so it never reads like a backlog.
 */

export const hasReading = (r: ModeReading | null | undefined) => !!r?.first;
const started = (i: ReadItem) => (i.progress ?? 0) > 0.05 && (i.progress ?? 0) < 0.95;
const leftOf = (i: ReadItem) => Math.max(1, Math.ceil((i.minutes ?? 0) * (1 - (i.progress ?? 0))));

/** R on the guard. It runs before the app's own keys, and never while you're typing, peeking or in a panel. */
export function useReadKey(run: (() => void) | null) {
  const fn = useRef(run);
  useEffect(() => { fn.current = run; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!fn.current || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "r") return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (document.body.classList.contains("has-ipanel") || document.querySelector(".guard.peeking, [role=dialog][aria-modal=true]")) return;
      e.preventDefault(); e.stopPropagation();
      fn.current();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
}

/** Away: the one to read next, in a line. */
export function ReadLine({ item, onMore }: { item: ReadItem; onMore: () => void }) {
  const time = !item.minutes ? null : started(item) ? `${leftOf(item)} min left` : `${item.minutes} min`;
  return (
    <div className="g-rl">
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <Link className="g-rl-t" href={`/read/${item.thread}`} title={item.title}><b>{item.title}</b><span>{[item.from, time].filter(Boolean).join(" · ")}</span></Link>
      <span className="g-rl-a">
        <Link className="g-rl-go" href={`/read/${item.thread}`}>Read</Link><kbd>R</kbd>
        <button type="button" onClick={onMore}>More ›</button>
      </span>
    </div>
  );
}

type View = { at: "home" } | { at: "week" } | ({ at: "sender" } & Who);
export type ReadNav = ReturnType<typeof useReadNav>;
/** Where you are in the card: your list, the week, one sender, or a search over any of them. `pin` keeps it open. */
export function useReadNav(open: boolean, pin: () => void) {
  const [trail, setTrail] = useState<View[]>([]);
  const [q, setQ] = useState("");
  const [typing, setTyping] = useState(false);
  // Once it has slid away it's your list again.
  useEffect(() => { if (open) return; const t = setTimeout(() => { setTrail([]); setQ(""); setTyping(false); }, 300); return () => clearTimeout(t); }, [open]);
  const view: View = trail.at(-1) ?? { at: "home" };
  return {
    view, q, typing, pin, deep: view.at !== "home" || typing || searching(q),
    title: view.at === "week" ? "This week" : view.at === "sender" ? view.name : null,
    go: (v: View) => { pin(); setTrail((t) => [...t, v]); },
    back: () => setTrail((t) => t.slice(0, -1)),
    find: (v: string) => { setQ(v); setTyping(!!v); },
  };
}
export function ReadBack({ nav }: { nav: ReadNav }) {
  return <button type="button" className="rm-back" onClick={nav.back}><span aria-hidden>‹ </span>{nav.title}</button>;
}

/** Everything in the card, shared by Away's and the Reading filter in Focus's list. */
export function ReadRows({ reading, nav }: { reading: ModeReading; nav: ReadNav }) {
  const mark = useMarkRead();
  const adds = useAdds();
  const { view } = nav;
  const found = view.at !== "sender" && searching(nav.q);
  const row = (i: ReadItem | Issue, o: { up?: boolean; date?: boolean } = {}) => {
    const half = "progress" in i && started(i);
    return (
      <div key={i.thread} className={`lpk-r rdk-r rm-r${mark.read.has(i.thread) ? " read" : ""}`}>
        {o.date ? null : <MarkRead item={i} mark={mark} />}
        <span className="rdk-t">
          <IssueLink i={i} adds={adds} className="rm-l"><b>{i.title}</b></IssueLink>
          <span>{i.sender ? <button type="button" className="rm-by" title={`More from ${i.from}`} onClick={() => nav.go({ at: "sender", sender: i.sender, name: i.from })}>{o.date ? `${i.from} · ${dayOf(i.at)}` : i.from}</button> : i.from}</span>
        </span>
        <small className={half ? "on" : ""}>{!i.minutes ? "" : half ? `${leftOf(i as ReadItem)}m left` : `${i.minutes}m`}</small>
        {!o.up ? <AddButton i={i} adds={adds} word /> : half || i.state !== "next" ? null
          : <button type="button" className="rm-x" aria-label={`Take ${i.title} off`} title="Take it off" onClick={() => { mark.clear(); adds.drop(i); }}>×</button>}
      </div>
    );
  };
  const group = (h: string, rows: React.ReactNode[]) => <div className="lpk-g" key={h}><div className="lpk-h">{h}</div>{rows}</div>;
  const next = reading.next.filter((i) => !adds.dropped(i.thread));
  return (
    <>
      {view.at !== "sender" ? <SearchField value={nav.q} onChange={nav.find} onFocus={nav.pin} onEmptyEsc={view.at === "week" ? nav.back : undefined} /> : null}
      <div className="lpk-body" key={found ? "find" : view.at === "sender" ? view.sender : view.at}>
        {view.at === "sender" ? <SenderIssues who={view} adds={adds} look="card" />
          : found ? <SearchResults q={nav.q} row={(i) => row(i, { date: true })} group={group} />
          : view.at === "week" ? <Week row={(i) => row(i)} group={group} />
          : <>
              {next.length ? group("Up next", next.map((i) => row(i, { up: true }))) : null}
              {reading.might.length ? group("You might like", reading.might.map((i) => row(i))) : null}
            </>}
      </div>
      {view.at === "home" && !found ? <button type="button" className="rm-wk" onClick={() => nav.go({ at: "week" })}>Everything from this week<span aria-hidden>›</span></button> : null}
      {view.at === "week" && !found ? <p className="lpk-note">What you add stays until you read it.</p> : null}
      {mark.toast ?? adds.toast}
    </>
  );
}
function Week({ row, group }: { row: (i: ReadItem) => React.ReactNode; group: (h: string, rows: React.ReactNode[]) => React.ReactNode }) {
  const { data, error, retry } = useMore<{ items: ReadItem[] }>("week");
  if (!data) return <Wait error={error} retry={retry} say="One moment…" />;
  if (!data.items.length) return <p className="rm-say">No newsletters this week yet.</p>;
  return <>{byDay(data.items).map((g) => group(g.day, g.items.map(row)))}</>;
}

/** Away: the same card on the left edge that Focus has, with only Reading in it. A sheet from the bottom on a phone. */
export function ReadPeek({ reading, mode, open, setOpen }: { reading: ModeReading; mode: string; open: boolean; setOpen: (v: boolean) => void }) {
  const [hover, setHover] = useState(false);
  const [mounted, setMounted] = useState(false);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setMounted(true); return () => { if (hide.current) clearTimeout(hide.current); }; }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); setHover(false); } };
    const tap = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".mr-toast, .ab-read")) setOpen(false); };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", tap);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", tap); };
  }, [open, setOpen]);
  const on = open || hover;
  const pin = useCallback(() => setOpen(true), [setOpen]);
  const nav = useReadNav(on, pin);
  if (!mounted) return null;
  return createPortal(
    <div ref={box} className={`lpk rdk m-${mode === "offline" ? "away" : mode}${on ? " on" : ""}${open ? " pinned" : ""}`}
      onMouseEnter={() => { if (hide.current) clearTimeout(hide.current); setHover(true); }} onMouseLeave={() => { hide.current = setTimeout(() => setHover(false), 250); }}>
      <button type="button" className="lpk-trig" aria-label="Reading" aria-expanded={on} onClick={() => { setOpen(!open); setHover(false); }}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d={on ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <div className={`lpk-card rdc${nav.deep ? " deep" : ""}`} role="dialog" aria-label="Reading" inert={!on}>
        <div className="lpk-head">
          {nav.title ? <ReadBack nav={nav} /> : <span className="lpk-eb">Reading</span>}
          <span className="lpk-f"><button type="button" className="lpk-x" aria-label="Close (Esc)" onClick={() => { setOpen(false); setHover(false); }}>×</button></span>
        </div>
        <ReadRows reading={reading} nav={nav} />
      </div>
    </div>,
    document.body,
  );
}
