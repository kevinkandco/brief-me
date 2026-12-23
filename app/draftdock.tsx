"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import "./draftdock.css";

/**
 * The reply draft, pinned at the bottom under the thread (Paper Pa23, Dec 22). It's open as soon as there is a
 * draft, folds to one line, and pops out into a modal with the thread beside it. Every composer (email, Slack,
 * Missive) shares these pieces and keeps its own look.
 *
 * Popping out only changes how the same box is laid out. It never remounts, so the cursor and your edits stay.
 */
/** Claude put words in the box (Paper Pa2C). Each n is applied once; mark shows what's new, undo puts back what was there. */
export type Apply = { n: number; text: string; mark?: boolean; undo?: boolean };
export type Dock = {
  /** There's a draft, so the box folds. Without one (you tapped Reply), it closes instead. */
  draft: boolean;
  folded: boolean;
  onFold: (folded: boolean) => void;
  popped: boolean;
  onPop: (popped: boolean) => void;
  /** Goes up each time Reply is asked for (R, or a button). 0: the draft is only showing, so leave the keyboard alone. */
  focus: number;
  title: string;
  /** Who and what this answers, for the closed email on a phone. */
  from: string;
  line: string;
  /** The conversation, shown beside the draft when it's popped out. */
  side: ReactNode;
  /** Done, Later and ··· on the Send row. */
  extra?: ReactNode;
  /** ⌘↵ from outside the box. */
  sendRef?: RefObject<(() => void) | null>;
  apply?: Apply | null;
  /** Reads the words in the box. */
  readRef?: RefObject<(() => string) | null>;
  /** You changed the words by hand. */
  onEdit?: (text: string) => void;
  /** Between the words and the Send row: what else happens when it goes. */
  below?: ReactNode;
  /** On its own card in triage: it has nothing to fold into. */
  still?: boolean;
};

/** Hands Claude's changes to a composer once each, and lets the page read what's written. */
export function useDockText(dock: Dock | undefined, read: () => string, put: (a: Apply) => void) {
  const n = useRef(dock?.apply?.n ?? 0);
  const a = dock?.apply;
  useEffect(() => { if (a && a.n !== n.current) { n.current = a.n; put(a); } });
  const ref = dock?.readRef;
  useEffect(() => {
    if (!ref) return;
    ref.current = read;
    return () => { ref.current = null; };
  });
}

export const isTyping = (t: EventTarget | null) => {
  const a = t as HTMLElement | null;
  return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable);
};

/** Keys that belong to the page or an open menu rather than the box, so a composer lets them through. */
export const passKey = (dock: Dock | undefined, e: React.KeyboardEvent) => {
  if (!dock) return false;
  if ((e.target as HTMLElement).closest(".dk-extra")) return true;
  return !isTyping(e.target) && e.key !== "Escape" && !e.metaKey && !e.ctrlKey;
};

/** Esc in the box: back from the modal, else out of the text so the one-key actions work, else (no draft) close it. */
export const dockEsc = (dock: Dock, onClose: () => void) => {
  if (dock.popped) dock.onPop(false);
  else if (!dock.draft) onClose();
  else (document.activeElement as HTMLElement | null)?.blur();
};

export function DockFrame({ dock, children }: { dock?: Dock; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const popped = !!dock?.popped;
  const close = useRef<() => void>(() => {});
  close.current = () => dock?.onPop(false);
  useEffect(() => {
    if (!popped) return;
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      // A person opened from the thread sits on top and has its own keys.
      if (!el || document.querySelector(".ip-top, .ip-view")) return;
      if (e.key === "Tab") {
        const f = Array.from(el.querySelectorAll<HTMLElement>("button,a[href],input,textarea,[contenteditable=true]")).filter((x) => x.offsetParent !== null && !(x as HTMLButtonElement).disabled);
        const at = f.indexOf(document.activeElement as HTMLElement);
        const to = e.shiftKey ? (at <= 0 ? f[f.length - 1] : null) : at < 0 || at === f.length - 1 ? f[0] : null;
        if (to) { e.preventDefault(); to.focus(); }
        return;
      }
      const inBox = !!(e.target as HTMLElement | null)?.closest?.(".dk-main");
      if (e.key === "Escape") { if (!inBox) { e.preventDefault(); e.stopPropagation(); close.current(); } return; }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || e.key === "Enter" || e.key === " ") return;
      e.stopPropagation(); // D, L and the arrows would act on the item behind
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [popped]);
  if (!dock) return <>{children}</>;
  return (
    <div ref={root} className={`dk${popped ? " popped" : dock.folded ? " folded" : ""}`} role={popped ? "dialog" : undefined} aria-modal={popped || undefined} aria-label={popped ? `Reply: ${dock.title}` : undefined}>
      {popped ? <div className="dk-scrim" onClick={() => dock.onPop(false)} aria-hidden /> : null}
      <div className="dk-box">
        {popped ? <div className="dk-side"><h3>{dock.title}</h3>{dock.side}</div> : null}
        <div className="dk-main">{children}</div>
      </div>
    </div>
  );
}

/** Top right of the box: pop out (or back), then fold. With no draft, ✕ closes it. */
export function DockButtons({ dock, busy, onClose, closeLabel }: { dock: Dock; busy?: boolean; onClose: () => void; closeLabel: string }) {
  const Ic = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
  if (dock.popped) return <button type="button" className="dk-ic dk-back" aria-label="Back to the panel" title="Back · Esc" onClick={() => dock.onPop(false)}><Ic d="M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7" /></button>;
  return (
    <>
      {dock.folded ? null : <button type="button" className="dk-ic" aria-label="Pop out the reply" title="Pop out" onClick={() => dock.onPop(true)}><Ic d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" /></button>}
      {dock.still && dock.draft ? null : dock.draft ? (
        <button type="button" className="dk-ic dk-fold" aria-label={dock.folded ? "Open the draft" : "Fold the draft"} aria-expanded={!dock.folded} title={dock.folded ? "Open" : "Fold"} disabled={busy} onClick={() => dock.onFold(!dock.folded)}><Ic d={dock.folded ? "M5 16l7-7 7 7" : "M5 9l7 7 7-7"} /></button>
      ) : <button type="button" className="mc-x" aria-label={closeLabel} onClick={onClose}>✕</button>}
    </>
  );
}

/** The draft's first words while it's folded; a tap opens it. */
export function DockLine({ dock, text }: { dock: Dock; text: string }) {
  if (!dock.folded || dock.popped) return null;
  return <button type="button" className="dk-line" onClick={() => dock.onFold(false)}>{text.replace(/\s+/g, " ").trim() || "Nothing written yet"}</button>;
}

/** On a phone the popped-out draft fills the screen, and the email it answers is one line that opens. */
export function DockPeek({ dock }: { dock?: Dock }) {
  const [open, setOpen] = useState(false);
  if (!dock?.popped) return null;
  return (
    <div className="dk-peek">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><b>{dock.from}</b><span>{dock.line}</span><i aria-hidden>{open ? "▴" : "▾"}</i></button>
      {open ? <div className="dk-peek-in">{dock.side}</div> : null}
    </div>
  );
}
