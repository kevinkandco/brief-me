"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { markBriefSeen, stepAwaySheet } from "./actions";
import { ModePicker, type PickerProps } from "./away/picker";
import { Ask } from "./ask";
import { useDockPlaying } from "./nowplaying";

const Bubble = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
);

export type TriageOffer = { total: number; urgent: number; urgentLabel: string };

/**
 * Pinned to the bottom of the brief: one way into a mode (Step away opens the focus / away / offline /
 * vacation picker), a chat button, and Triage on the right, which asks how much (just the urgent ones or all). Tapping chat swaps the dock for the ask box; × or Escape brings the modes back.
 */
export function ModeDock({ briefId, suggestions, placeholder = "Ask about this brief…", triage }: { briefId?: string; suggestions: string[]; placeholder?: string; triage?: TriageOffer | null }) {
  const [asking, setAsking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [sheet, setSheet] = useState<PickerProps | null>(null);
  const [loading, setLoading] = useState(false);
  // A brief you started and left keeps playing: it sits as the dock's top row, so there's one bar.
  const playing = useDockPlaying();
  const openSheet = (mode?: "focus" | "away") => { setLoading(true); stepAwaySheet().then((s) => setSheet(mode ? { ...s, initial: mode } : s)).catch(() => { window.location.href = "/away"; }).finally(() => setLoading(false)); };
  // F (Focus) and K (Step away) open the same sheet, with that mode picked.
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); openSheet((e as CustomEvent<{ mode: "focus" | "away" }>).detail.mode); };
    window.addEventListener("bm-stepaway", on);
    return () => window.removeEventListener("bm-stepaway", on);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!sheet) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [sheet]);
  useEffect(() => { if (briefId) markBriefSeen(briefId).catch(() => null); }, [briefId]);

  if (asking) {
    return <Ask floating autoFocus placeholder={placeholder} suggestions={suggestions} onClose={() => setAsking(false)} above={playing} />;
  }

  const bar = (
    <div className="dock-bar">
      <button type="button" className="btn" onClick={() => openSheet()} disabled={loading} aria-haspopup="dialog">{loading ? "Step away…" : "Step away"}</button>
      <span className="dock-sep" aria-hidden />
      <button type="button" className="dock-chat" aria-label="Ask about this brief" onClick={() => setAsking(true)}><Bubble /></button>
      {triage && triage.total ? (
        triage.urgent > 0 && triage.urgent < triage.total
          ? <button type="button" className="btn primary dock-triage" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)}>Triage {triage.total}</button>
          : <Link className="btn primary dock-triage" href="/triage?one">Triage {triage.total}</Link>
      ) : null}
    </div>
  );
  return (
    <div className="dock" role="toolbar" aria-label="Modes">
      {playing ? <div className="dock-box">{playing}{bar}</div> : bar}
      {sheet ? (
        <div className="ss-scrim" role="dialog" aria-modal="true" aria-label="Step away" onClick={(e) => { if (e.target === e.currentTarget) setSheet(null); }}>
          <ModePicker {...sheet} onClose={() => setSheet(null)} />
        </div>
      ) : null}
      {choosing && triage ? (
        <div className="dock-choose" role="menu">
          <div className="h">How much right now?</div>
          <Link role="menuitem" href="/triage?one&only=urgent" className="rec"><b>{triage.urgentLabel}</b><small>Suggested. About {Math.max(5, triage.urgent * 4)} minutes.</small></Link>
          <Link role="menuitem" href="/triage?one"><b>All {triage.total}</b><small>About {Math.max(5, triage.total * 4)} minutes, in the brief&apos;s order.</small></Link>
        </div>
      ) : null}
    </div>
  );
}
