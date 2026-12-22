"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MarkRead, useMarkRead } from "./markread";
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

/** The rows, shared by Away's card and the Reading filter in Focus's list. */
export function ReadRows({ reading }: { reading: ModeReading }) {
  const mark = useMarkRead();
  const row = (i: ReadItem) => (
    <div key={i.thread} className={`lpk-r rdk-r${mark.read.has(i.thread) ? " read" : ""}`}>
      <MarkRead item={i} mark={mark} />
      <Link href={`/read/${i.thread}`} className="rdk-l" title={i.title}>
        <span className="rdk-t"><b>{i.title}</b><span>{i.from}</span></span>
        <small className={started(i) ? "on" : ""}>{!i.minutes ? "" : started(i) ? `${leftOf(i)}m left` : `${i.minutes}m`}</small>
      </Link>
    </div>
  );
  return (
    <>
      {reading.next.length ? <div className="lpk-g"><div className="lpk-h">Up next</div>{reading.next.map(row)}</div> : null}
      {reading.might.length ? <div className="lpk-g"><div className="lpk-h">You might like</div>{reading.might.map(row)}</div> : null}
      {mark.toast}
    </>
  );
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
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } };
    const tap = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".mr-toast")) setOpen(false); };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", tap);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", tap); };
  }, [open, setOpen]);
  if (!mounted) return null;
  const on = open || hover;
  return createPortal(
    <div ref={box} className={`lpk rdk m-${mode === "offline" ? "away" : mode}${on ? " on" : ""}${open ? " pinned" : ""}`}
      onMouseEnter={() => { if (hide.current) clearTimeout(hide.current); setHover(true); }} onMouseLeave={() => { hide.current = setTimeout(() => setHover(false), 250); }}>
      <button type="button" className="lpk-trig" aria-label="Reading" aria-expanded={on} onClick={() => { setOpen(!open); setHover(false); }}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d={on ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <div className="lpk-card" role="dialog" aria-label="Reading" inert={!on}>
        <div className="lpk-head">
          <span className="lpk-eb">Reading</span>
          <span className="lpk-f"><button type="button" className="lpk-x" aria-label="Close (Esc)" onClick={() => { setOpen(false); setHover(false); }}>×</button></span>
        </div>
        <div className="lpk-body"><ReadRows reading={reading} /></div>
        <p className="lpk-note">Nothing here needs an answer.</p>
      </div>
    </div>,
    document.body,
  );
}
