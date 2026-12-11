"use client";

import { useEffect, useRef, useState } from "react";

export type PeekRow = { id: string; title: string; source: string | null; at: string; why?: string | null };
export type PeekData = { since: string; needs: PeekRow[]; other: PeekRow[]; keptN: number; watched: number; interrupts: number };
export type Stage = "idle" | "nudge" | "peek";

const NUDGE_MS = 1200;
const TZ = "America/Los_Angeles";
const t = (d: string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const STAY: Record<string, string> = { focus: "stay in focus", away: "stay away", offline: "stay offline", vacation: "stay on vacation" };

/**
 * Hold to peek. Pressing first shows Brief Me's read ("Nothing needs you"); only if you keep holding
 * does it show what came in. Letting go puts you straight back. Nothing to tap, nowhere to wander,
 * nothing marked seen.
 */
export function useHoldToPeek() {
  const [stage, setStage] = useState<Stage>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const start = () => {
    if (held.current) return;
    held.current = true;
    setStage("nudge");
    timer.current = setTimeout(() => setStage("peek"), NUDGE_MS);
  };
  const stop = () => {
    held.current = false;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setStage("idle");
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { stage, start, stop };
}

export function HoldButton({ mode, start, stop }: { mode: string; start: () => void; stop: () => void }) {
  return (
    <button type="button" className="g-hold"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start(); }}
      onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stop(); }}
      onBlur={stop}
      aria-label={`Press and hold to peek at what came in. Let go to ${STAY[mode] ?? "go back"}.`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
      <span>Hold to peek</span>
    </button>
  );
}

export function PeekView({ mode, stage, data, label, waitFor, small = null, claude = null }: { mode: string; stage: Stage; data: PeekData; label: string; waitFor: string; small?: string | null; claude?: string | null }) {
  const { needs, other } = data;
  const came = needs.length + other.length;
  const head = needs.length ? (needs.length === 1 ? "One thing may need you." : `${needs.length} things may need you.`)
    : came ? "Nothing needs you." : "Nothing new yet.";
  const quiet = `It's been quiet since ${t(data.since)}. I'm watching.`;
  const sub = stage === "peek"
    ? (needs.length ? `Not urgent. ${needs.length === 1 ? "It" : "They"} can wait until ${waitFor}.`
      : came ? `${came} came in. ${came === 1 ? "It" : "All"} can wait until ${waitFor}.` : quiet)
    : (needs.length ? "Not urgent enough to interrupt. Keep holding to see it."
      : came ? `I'm confident everything since ${t(data.since)} can wait until ${waitFor}.` : quiet);
  const lead = needs.length ? needs.slice(0, 2) : other.slice(0, 3);
  const rest = came - lead.length;
  const stay = STAY[mode] ?? "go back";
  return (
    <div className={`pv pv-${stage}${needs.length ? " pv-need" : ""}`} aria-live="polite" aria-hidden={stage === "idle"}>
      <span className="pv-mode">{label}</span>
      <div className="pv-ring">
        <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden>
          <circle cx="48" cy="48" r="44" className="bg" />
          <circle cx="48" cy="48" r="44" className="fg" style={{ transitionDuration: stage === "idle" ? "0ms" : `${NUDGE_MS}ms` }} />
        </svg>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
      </div>
      <h2>{head}</h2>
      <p className="pv-sub">{sub}</p>
      <div className="pv-list">
        {stage === "peek" ? lead.map((r) => <span key={r.id} className={needs.length ? "need" : ""}>{r.title}</span>) : null}
        {stage === "peek" && rest > 0 ? <span className="more">+ {rest} more that can wait</span> : null}
        {stage === "peek" && claude ? <span className="claude">{claude}</span> : null}
        {stage === "peek" && small && !needs.length ? <span className="small">If you want something small: {small}</span> : null}
      </div>
      <p className="pv-hint">{stage === "peek" ? `Let go to ${stay}` : `Keep holding to peek · Let go to ${stay}`}</p>
    </div>
  );
}
