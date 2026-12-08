"use client";
import { useEffect, useState, type ReactNode } from "react";

/**
 * Track record opener: the quiet line stays in place; tapping it opens the detail as a right-side
 * panel on desktop and a bottom sheet on phones, over a scrim. Esc, the scrim or × closes it.
 */
export function TrPanel({ line, quiet, children }: { line: ReactNode; quiet: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open]);
  return (
    <div className={`score-line tr${quiet ? " quiet" : ""}`}>
      <button type="button" className="tr-line" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>{line}</button>
      {open ? (
        <div className="tr-scrim" onClick={() => setOpen(false)}>
          <aside className="tr-panel" role="dialog" aria-modal="true" aria-label="My track record" onClick={(e) => e.stopPropagation()}>
            <div className="tr-head">
              <span>My track record, last 7 days</span>
              <button type="button" className="tr-x" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
            </div>
            {children}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
