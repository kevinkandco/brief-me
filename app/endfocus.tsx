"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { setMode } from "./actions";
import { stepAwayNow } from "./actions/leave";
import { BackButton } from "./back";
import "./endfocus.css";

/** The Step away line for right now (lib/leave.ts keepGoingOffer): says Claude keeps going when there's Claude work running. */
export type KeepOffer = { label: string; detail: string } | null;

function Choice({ title, detail, hot }: { title: string; detail: string; hot?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`ef-choice${hot ? " hot" : ""}`} disabled={pending}>
      <b>{pending ? "One moment…" : title}</b>
      <span>{detail}</span>
    </button>
  );
}

/**
 * The ways out of Focus (Paper Pa1E E). Kevin, Dec 11: Claude keeps going either way, so one Step away. Shared: the End focus ▾ menu, and the time's-up prompt when a block ends.
 * onPick runs as a form submits (e.g. to show the guard settling).
 */
export function EndChoices({ keep, onPick, place }: { keep: KeepOffer; onPick?: (how: "end" | "away") => void; place?: string | null }) {
  return (
    <div className="ef-list" role="menu">
      <form action={setMode} onSubmit={() => onPick?.("end")}><input type="hidden" name="mode" value="" /><Choice title="Back to my brief" detail="See what came in, then decide what's next." /></form>
      <form action={stepAwayNow} onSubmit={() => onPick?.("away")}><input type="hidden" name="keep" value="1" /><Choice hot title={keep?.label ?? "Step away"} detail={keep?.detail ?? `Straight to Away. ${place ? `Your place in ${place} is saved` : "Your place is saved"}, and nothing is marked read.`} /></form>
    </div>
  );
}

/** End focus as a split button: the main part ends focus as before, ▾ opens the choices. */
export function EndFocusSplit({ keep, onPick, place }: { keep: KeepOffer; onPick?: (how: "end" | "away") => void; place?: string | null }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="ef-split" ref={box}>
      <form action={setMode} onSubmit={() => onPick?.("end")}><input type="hidden" name="mode" value="" /><BackButton label="End focus" /></form>
      <button type="button" className="ef-caret" aria-label="More ways to end focus" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d={open ? "M18 15l-6-6-6 6" : "M6 9l6 6 6-6"} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open ? <div className="ef-pop"><EndChoices keep={keep} onPick={(how) => { setOpen(false); onPick?.(how); }} place={place} /></div> : null}
    </div>
  );
}
