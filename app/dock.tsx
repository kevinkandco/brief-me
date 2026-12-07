"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { markBriefSeen } from "./actions";
import { Ask } from "./ask";

const Bubble = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
);

/**
 * Pinned to the bottom of the brief: one way into a mode (Step away opens the focus / away / offline /
 * vacation picker) and a chat button. Tapping chat swaps the dock for the ask box; × or Escape brings the modes back.
 */
export function ModeDock({ briefId, suggestions, placeholder = "Ask about this brief…" }: { briefId?: string; suggestions: string[]; placeholder?: string }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => { if (briefId) markBriefSeen(briefId).catch(() => null); }, [briefId]);

  if (asking) {
    return <Ask floating autoFocus placeholder={placeholder} suggestions={suggestions} onClose={() => setAsking(false)} />;
  }

  return (
    <div className="dock" role="toolbar" aria-label="Modes">
      <div className="dock-bar">
        <Link className="btn" href="/away">Step away</Link>
        <span className="dock-sep" aria-hidden />
        <button type="button" className="dock-chat" aria-label="Ask about this brief" onClick={() => setAsking(true)}><Bubble /></button>
      </div>
    </div>
  );
}
