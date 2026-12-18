"use client";

import { useEffect, useRef, useState } from "react";
import "./nextfocus.css";
import type { NextFocusInfo } from "@/lib/nextfocus";

/** Paper "Save for next Focus (Dec 18)", Pb1U. Pieces of triage that hold things for the next focus. */

export type MarkRow = { id: string; title: string; source: string | null; minutes: number };

const where = (label: string | null) => (label ? `your ${label}` : "your next focus");

/** B: the line under the progress bar after a mark. "X is up first in your 2:00 focus · Change ▾ · Undo". */
export function MarkedLine({ title, label, open, onChange, onUndo }: { title: string; label: string | null; open: boolean; onChange: () => void; onUndo: () => void }) {
  return (
    <p className="nf-line" role="status">
      <i className="nf-dot" /><span><b>{title}</b> is up first in {where(label)}</span>
      <span className="nf-sep">·</span><button type="button" className="nf-link" aria-expanded={open} onClick={onChange}>Change ▾</button>
      <span className="nf-sep">·</span><button type="button" className="nf-link" onClick={onUndo}>Undo</button>
    </p>
  );
}

/** Change ▾: another focus, or start one now with it. */
export function NextFocusMenu({ options, onPick, onStartNow, onClose }: { options: NextFocusInfo["options"]; onPick: (target: string | null, label: string) => void; onStartNow: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector("button")?.focus({ preventScroll: true }); }, []);
  return (
    <div className="tri-pop tri-dismiss nf-pop" ref={ref} role="menu" aria-label="Which focus" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      {options.map((o) => (
        <button key={o.label} role="menuitem" onClick={() => onPick(o.target, o.label)}><span><b>{o.label}</b><small>{o.sub}</small></span></button>
      ))}
      <hr />
      <button role="menuitem" onClick={onStartNow}><span><b>Start a focus now with it</b><small>Focus until your next meeting, on this first.</small></span></button>
    </div>
  );
}

/** C: end of triage. What's up first in the next focus, how it fits, and a way in now. */
export function MarkedEnd({ rows, label, minutes, files, onRemove, onReorder, onStart, onDone }: {
  rows: MarkRow[]; label: string | null; minutes: number | null; files?: boolean;
  onRemove: (id: string) => void; onReorder: (ids: string[]) => void; onStart: () => void; onDone: () => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const total = rows.reduce((n, r) => n + r.minutes, 0);
  const fit = minutes == null ? `About ${total} min`
    : total <= minutes ? `About ${total} of your ${minutes} min`
    : `About ${total} min. Your focus is ${minutes}, so the last ${rows.length - fits(rows, minutes) === 1 ? "one waits" : `${rows.length - fits(rows, minutes)} wait`} for the one after.`;
  const move = (from: string, to: string) => {
    if (from === to) return;
    const ids = rows.map((r) => r.id).filter((i) => i !== from);
    ids.splice(ids.indexOf(to) + (rows.findIndex((r) => r.id === from) < rows.findIndex((r) => r.id === to) ? 1 : 0), 0, from);
    onReorder(ids);
  };
  return (
    <div className="nf-end">
      <div className="nf-eye">Up first in {label ? `your ${label}` : "your next focus"} · {rows.length}</div>
      <div className="nf-fit">{fit}</div>
      <ol className="nf-list">
        {rows.map((r) => (
          <li key={r.id} draggable onDragStart={() => setDrag(r.id)} onDragEnd={() => setDrag(null)}
            onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) move(drag, r.id); setDrag(null); }}
            className={drag === r.id ? "dragging" : ""}>
            <span className="nf-grip" aria-hidden>⋮⋮</span>
            <span className="nf-t">{r.title}</span>
            <small>{r.source ? `${r.source} · ` : ""}{r.minutes} min</small>
            <button type="button" className="nf-x" aria-label={`Take ${r.title} out`} title="Back to triage" onClick={() => onRemove(r.id)}>×</button>
          </li>
        ))}
      </ol>
      <p className="nf-note">In this order. Your picks fill whatever time is left. Drag to reorder.</p>
      <div className="tri-btns">
        <button onClick={onDone}>Done for now</button>
        <button className="primary nf-go" onClick={onStart}>Start the focus now</button>
      </div>
      <p className="nf-held">Held, not done. Each one stays open until you finish it.{files ? " I'll also put them on today in your task list." : ""}</p>
    </div>
  );
}

function fits(rows: MarkRow[], minutes: number) {
  let n = 0, t = 0;
  for (const r of rows) { t += r.minutes; if (t > minutes) break; n++; }
  return n;
}
