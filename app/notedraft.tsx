"use client";

import { useState } from "react";
import "./notedraft.css";

/**
 * Draft from a note (Paper Pb1W, Dec 18). Kevin types what he wants to say, as rough as he likes, and
 * Write it (⌘J) turns it into the reply. These are the quiet pieces every composer shares: the note kept
 * as one faint line above the draft (Edit note · Undo), and the "Used" line under it saying what it read.
 */

export type UsedSrc = { key: string; label: string; took: string | null };
export type Blank = { blank: string; why: string };
/** What a Write it produced: the note it wrote from, what was in the box before (for Undo), and its sources. */
export type Written = { note: string; prev: string; used: UsedSrc[]; blanks: Blank[] };

export const WRITE_PH = "Write it, or tell me what to say";
const NAME: Record<string, string> = { thread: "This thread", past: "Past emails", who: "Who matters", calendar: "Your calendar", voice: "How you sound" };

/** "From your note · Edit note · Undo", or the note open to change and write again. */
export function NoteLine({ w, busy, onAgain, onUndo }: { w: Written; busy: boolean; onAgain: (note: string) => void; onUndo: () => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit !== null) {
    return (
      <div className="nd-edit">
        <textarea autoFocus rows={2} value={edit} aria-label="Your note" placeholder="What you want to say"
          onChange={(e) => setEdit(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if ((e.metaKey || e.ctrlKey) && (e.key === "Enter" || e.key === "j" || e.key === "J")) { e.preventDefault(); onAgain(edit); setEdit(null); }
            if (e.key === "Escape") setEdit(null);
          }} />
        <span className="nd-btns">
          <button type="button" className="nd-go" disabled={busy} onClick={() => { onAgain(edit); setEdit(null); }}>{busy ? "Writing…" : "Write again"}</button>
          <button type="button" onClick={() => setEdit(null)}>Cancel</button>
        </span>
      </div>
    );
  }
  return (
    <p className="nd-line" title={w.note || undefined}>
      <span>{w.note ? "From your note" : "Written from what I know"}</span>
      {w.note ? <> · <button type="button" onClick={() => setEdit(w.note)}>Edit note</button></> : null}
      {" · "}<button type="button" onClick={onUndo}>Undo</button>
    </p>
  );
}

/** "Used: this thread · 6 past emails with Steve · your calendar ▾", opening to what it took from each. */
export function UsedLine({ w }: { w: Written }) {
  const [open, setOpen] = useState(false);
  if (!w.used.length && !w.blanks.length) return null;
  return (
    <div className="nd-used">
      <button type="button" className="nd-u" aria-expanded={open} onClick={() => setOpen(!open)}>
        Used: {w.used.map((u) => u.label).join(" · ") || "what the item says"} <i>{open ? "▴" : "▾"}</i>
      </button>
      {open ? (
        <div className="nd-pop" role="dialog" aria-label="What this draft used">
          {w.used.map((u) => (
            <p key={u.key}><b>{NAME[u.key] ?? u.label}</b><span>{u.took ?? u.label}</span></p>
          ))}
          {w.blanks.map((b) => (
            <p key={b.blank} className="nd-blank"><b>{b.blank}</b><span>{b.why || "I didn't know this, so I left a blank."}</span></p>
          ))}
          <small>Nothing sends until you press Send.</small>
        </div>
      ) : null}
    </div>
  );
}

/** Send pressed while the box still reads like a note: ask once before it goes as typed. */
export function AsIsAsk({ onSend, onWrite, onCancel, verb = "Send", blank }: { onSend: () => void; onWrite: () => void; onCancel: () => void; verb?: string;
  /** A [blank] is still in the draft: say so instead of "reads like a note". */
  blank?: string | null }) {
  return (
    <div className="nd-ask" role="alertdialog" aria-label={`${verb} this as is?`}>
      <span>{blank ? <>{blank} is still blank. {verb} anyway?</> : <>This reads like a note. {verb} this as is?</>}</span>
      {blank ? <button type="button" className="nd-go" onClick={onCancel}>Fill it in</button> : <button type="button" className="nd-go" onClick={onWrite}>Write it first</button>}
      <button type="button" onClick={onSend}>{blank ? `${verb} anyway` : `${verb} as is`}</button>
      <button type="button" className="nd-x" aria-label="Cancel" onClick={onCancel}>✕</button>
    </div>
  );
}
