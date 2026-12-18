"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { draftReply } from "./actions";
import type { Blank, Used } from "@/lib/draftnote";
import "./notedraft.css";

/**
 * Draft from a note (Paper Pb1W, Dec 18). One box: write the reply yourself, or type roughly what you want
 * to say and press Write it (⌘J). The note becomes a full reply, stays one tap away above the draft, and a
 * faint line below says what the draft was written from. Shared by the email, Slack, Missive and plain
 * reply boxes, which only say how to read and fill their own text.
 */

type Draft = { note: string | null; drafted: boolean; used: Used[]; blanks: Blank[] };
export type NoteState = Draft & { back: (Draft & { raw: string })[] };
const BLANK: Draft = { note: null, drafted: false, used: [], blanks: [] };

/** Typed for Claude, not for them: "tell him yes but after the 20th". Only asked about, never changed. */
export const looksLikeNote = (s: string) => {
  const t = s.trim().replace(/^(please |pls |just )/i, "");
  if (!t || t.length > 400) return false;
  const low = t[0].toLowerCase() + t.slice(1);
  return /^(tell|ask|remind|let|thank|nudge|write) (him|her|them|[A-Z][a-z]+)\b(?!,)/.test(low) || /^(say (yes|no|that|we|i|it)|reply (yes|no|that|saying)|decline|politely)\b(?!,)/i.test(low);
};

export function useNoteDraft({ loopId, canWrite, hasDraft, agent = false, locked = false, kept, onKeep, plain, raw, put, fill, to }: {
  loopId: string; canWrite: boolean; hasDraft: boolean;
  /** Replies to Claude are often instructions, so they're never questioned. */
  agent?: boolean;
  /** It's on its way out (or being confirmed): nothing may change what's in the box. */
  locked?: boolean;
  kept?: NoteState; onKeep?: (s: NoteState) => void;
  /** The box as plain text, and exactly as it is (for Undo). */
  plain: () => string; raw: () => string; put: (raw: string) => void;
  /** Put a written reply in the box. */
  fill: (text: string) => void;
  to?: () => string[];
}) {
  const [st, setSt] = useState<NoteState>(kept ?? { ...BLANK, drafted: hasDraft, back: [] });
  const [edit, setEdit] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [held, setHeld] = useState<{ why: string; note: boolean; at: string | null; label: string } | null>(null);
  const live = useRef(true);
  const going = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const keep = useRef(onKeep);
  useEffect(() => { keep.current = onKeep; });
  useEffect(() => { keep.current?.(st); }, [st]);

  const write = async () => {
    if (going.current || locked || !canWrite || !loopId) return;
    const now = plain().trim();
    // With a draft in the box, the note is the one above it. Otherwise what's typed is the note.
    const note = (edit ?? (st.drafted ? st.note : now))?.trim() || null;
    const before = raw();
    going.current = true;
    setWriting(true); setMsg(null); setHeld(null);
    const r = await draftReply(loopId, { note, previous: st.drafted ? now : null, to: to?.() }).catch(() => null);
    going.current = false;
    if (!live.current) return;
    setWriting(false);
    if (r?.ok) {
      setSt((s) => ({ note, drafted: true, used: r.used, blanks: r.blanks, back: [...s.back, { note: s.note, drafted: s.drafted, used: s.used, blanks: s.blanks, raw: before }].slice(-10) }));
      setEdit(null);
      fill(r.text);
    } else setMsg(r && "queued" in r ? (note ? "Couldn't write it right now. I'll write it from your note at the next check-in." : "I'll write it at the next check-in.") : r && "error" in r && r.error ? `${r.error}.` : "Couldn't write it right now.");
  };
  const undo = () => {
    const b = st.back[st.back.length - 1];
    if (!b || locked || going.current) return;
    setSt({ note: b.note, drafted: b.drafted, used: b.used, blanks: b.blanks, back: st.back.slice(0, -1) });
    setEdit(null); setMsg(null); setHeld(null);
    put(b.raw);
  };
  /** Call when the box changes. An emptied box starts over, so the next words are a note again. */
  const typed = (text: string) => {
    if (held) setHeld(null);
    if (!text.trim() && (st.drafted || st.note)) setSt((s) => ({ ...BLANK, back: s.back }));
  };
  const left = (text: string) => st.blanks.filter((b) => text.includes(b.spot));
  /** True when the send should wait for a yes: a blank is still in it, or it reads like a note. */
  const stop = (at: string | null = null, label = "now") => {
    const text = plain();
    const b = left(text)[0];
    const asNote = !b && canWrite && !agent && !st.drafted && looksLikeNote(text);
    if (!b && !asNote) { setHeld(null); return false; }
    setHeld({ why: b ? `There's still a blank: ${b.spot}` : "This reads like a note to me, not a reply.", note: asNote, at, label });
    return true;
  };
  return { canWrite, locked, st, edit, setEdit, writing, clear: () => setHeld(null), msg, held, write, undo, typed, left, stop };
}
export type NoteDraft = ReturnType<typeof useNoteDraft>;

const cmd = (e: React.KeyboardEvent, k: string) => (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === k;
/** ⌘J in a reply box. True when it was handled. */
export function noteKey(e: React.KeyboardEvent, n: NoteDraft) {
  if (!n.canWrite || e.shiftKey || !cmd(e, "j")) return false;
  e.preventDefault(); e.stopPropagation();
  void n.write();
  return true;
}

/** Above the draft: where it came from, and the note itself when it's being changed. */
export function NoteTop({ n, off }: { n: NoteDraft; off?: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const open = n.edit !== null;
  useEffect(() => { const b = box.current; if (open && b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }, [open]);
  useLayoutEffect(() => { const b = box.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 160)}px`; } }, [n.edit]);
  if (!n.canWrite || off || (!n.st.drafted && !open)) return null;
  if (open) {
    return (
      <div className="nd-edit">
        <textarea ref={box} rows={1} value={n.edit ?? ""} disabled={n.writing} aria-label="Your note" placeholder="Tell me what to say"
          onChange={(e) => n.setEdit(e.target.value)}
          onKeyDown={(e) => {
            if (noteKey(e, n)) return;
            e.stopPropagation();
            if (e.key === "Escape") n.setEdit(null);
            if (cmd(e, "enter")) e.preventDefault(); // sending is for the reply, not the note
          }} />
        <div className="nd-line">
          <button type="button" className="nd-go" disabled={n.writing || n.locked} onClick={() => void n.write()}>{n.writing ? "Writing…" : <>Write again <kbd>⌘J</kbd></>}</button>
          <button type="button" disabled={n.writing} onClick={() => n.setEdit(null)}>Keep this draft</button>
        </div>
      </div>
    );
  }
  const can = n.st.back.length > 0, no = n.writing || n.locked;
  return (
    <p className="nd-line">
      {n.st.note ? <span title={n.st.note}>From your note</span> : null}
      {n.st.note ? <i>·</i> : null}
      <button type="button" disabled={no} onClick={() => n.setEdit(n.st.note ?? "")}>{n.st.note ? "Edit note" : "Add a note"}</button>
      {can ? <><i>·</i><button type="button" disabled={no} onClick={n.undo}>Undo</button></> : null}
    </p>
  );
}

/** Below the draft: what it was written from. Tap for what was taken from each. */
export function NoteUsed({ n, off, text, onBlank }: {
  n: NoteDraft; off?: boolean;
  /** Plain text boxes can't colour a blank, so they name it here; a tap selects it. */
  text?: string; onBlank?: (spot: string) => void;
}) {
  const [at, setAt] = useState<{ left: number; bottom: number; width: number; max: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const away = (e: Event) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setAt(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setAt(null); btn.current?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", away, true);
    window.addEventListener("keydown", esc, true);
    const size = () => setAt(null);
    window.addEventListener("resize", size);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("scroll", away, true); window.removeEventListener("keydown", esc, true); window.removeEventListener("resize", size); };
  }, [at]);
  if (off || !n.st.drafted) return null;
  const { used, blanks } = n.st;
  const open = text === undefined ? [] : n.left(text);
  if (!used.length && !open.length) return null;
  const show = () => {
    if (at) { setAt(null); return; }
    const r = btn.current!.getBoundingClientRect();
    const width = Math.min(400, window.innerWidth - 32);
    setAt({ left: Math.max(16, Math.min(r.left, window.innerWidth - width - 16)), bottom: window.innerHeight - r.top + 8, width, max: Math.max(120, r.top - 24) });
  };
  return (
    <>
      {open.length && onBlank ? <p className="nd-line">Left blank: {open.map((b) => <button key={b.spot} type="button" className="nd-blank" onClick={() => onBlank(b.spot)}>{b.spot}</button>)}</p> : null}
      {used.length ? (
        <button ref={btn} type="button" className="nd-used" aria-expanded={!!at} aria-haspopup="dialog" onClick={show}>Used: {used.map((u) => u.label).join(" · ")} <i>▾</i></button>
      ) : null}
      {at ? createPortal(
        <div ref={pop} className="nd-pop" role="dialog" aria-label="What this draft was written from" style={{ left: at.left, bottom: at.bottom, width: at.width, maxHeight: at.max }}>
          {used.map((u) => <div key={u.key}><b>{{ thread: u.label === "this DM" ? "This DM" : "This thread", past: "Past messages", person: "Who matters", calendar: "Your calendar" }[u.key]}</b><span>{u.detail}</span></div>)}
          {blanks.map((b) => <div key={b.spot}><b className="nd-blank">{b.spot}</b><span>{b.why}</span></div>)}
        </div>, document.body) : null}
    </>
  );
}

/** Asked once before a send that looks unfinished, and anything that went wrong while writing. */
export function NoteHeld({ n, verb = "Send", onSend }: { n: NoteDraft; verb?: string;
  /** Passed in fresh on every render, so it goes to whoever is on screen now, not when it was first asked. */
  onSend: (at: string | null, label: string) => void;
}) {
  const h = n.held;
  return (
    <>
      {n.msg ? <p className="nd-line" role="status">{n.msg}</p> : null}
      {n.held ? (
        <p className="nd-line nd-held" role="alert">{n.held.why}
          {n.held.note ? <button type="button" onClick={() => void n.write()}>Write it</button> : null}
          <button type="button" onClick={() => { n.clear(); if (h) onSend(h.at, h.label); }}>{n.held.note ? `${verb} it as is` : `${verb} anyway`}</button>
        </p>
      ) : null}
    </>
  );
}

/** Write it, or Write again once there's a draft. Hidden while the note is open: that has its own. */
export function WriteIt({ n, className = "nd-write" }: { n: NoteDraft; className?: string }) {
  if (!n.canWrite || n.edit !== null) return null;
  return (
    <button type="button" className={className} disabled={n.writing || n.locked} onClick={() => void n.write()}>
      {n.writing ? "Writing…" : <>{n.st.drafted ? "Write again" : "Write it"} <kbd>⌘J</kbd></>}
    </button>
  );
}
