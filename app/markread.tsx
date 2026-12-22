"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { markReadAction, undoMarkReadAction } from "./actions/reading";
import type { ReadItem } from "@/lib/reading";
import "./markread.css";

/**
 * The circle on a newsletter row (Dec 22): read, without opening it, here and in Gmail. The row stays put with its
 * circle filled while the "Marked as read · Undo" line is up, so ticking a few in a row never moves the next one
 * from under your finger. Then the list catches up.
 */
const STAY = 6000;
type Item = Pick<ReadItem, "thread" | "title">;
type Marked = Awaited<ReturnType<typeof markReadAction>>;
export type Mark = ReturnType<typeof useMarkRead>;

export function useMarkRead() {
  const router = useRouter();
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  const [say, setSay] = useState<{ text: string; undo: string | null } | null>(null);
  // Undo waits for the mark it undoes, however fast you tap.
  const sent = useRef(new Map<string, Promise<Marked>>());
  const busy = useRef(new Set<string>());
  const dirty = useRef(false);
  const refresh = useRef(router.refresh);
  useEffect(() => { refresh.current = router.refresh; });

  const set = useCallback((t: string, on: boolean) => setRead((r) => { const n = new Set(r); if (on) n.add(t); else n.delete(t); return n; }), []);
  const settle = useCallback(async () => {
    dirty.current = false;
    await Promise.allSettled(sent.current.values());
    refresh.current();
  }, []);

  useEffect(() => {
    if (!say) return;
    const t = setTimeout(() => { setSay(null); if (dirty.current) settle(); }, STAY);
    return () => clearTimeout(t);
  }, [say, settle]);
  // Closed or switched away before it settled: the list still catches up.
  useEffect(() => () => { if (dirty.current) settle(); }, [settle]);

  const on = async (i: Item) => {
    set(i.thread, true); dirty.current = true;
    setSay({ text: "Marked as read", undo: i.thread });
    const p = markReadAction(i.thread).catch((): Marked => ({ ok: false, error: "Couldn't mark it read. Try again in a minute." }));
    sent.current.set(i.thread, p);
    const r = await p;
    if (!r.ok) { sent.current.delete(i.thread); set(i.thread, false); setSay({ text: r.error, undo: null }); }
    else if (!r.gmail) setSay({ text: "Marked as read here. Gmail didn't update.", undo: i.thread });
  };
  const undo = async (thread: string) => {
    const p = sent.current.get(thread);
    if (!p || busy.current.has(thread)) return;
    busy.current.add(thread);
    set(thread, false); setSay(null);
    const m = await p;
    const r = m.ok ? await undoMarkReadAction(thread, m.was).catch(() => ({ ok: false as const, error: "Couldn't undo that. Try again in a minute." })) : null;
    busy.current.delete(thread);
    if (!r) return;
    if (!r.ok) { set(thread, true); setSay({ text: r.error, undo: thread }); return; }
    sent.current.delete(thread);
    if (!r.gmail) setSay({ text: "It's back here. Gmail still shows it as read.", undo: null });
    settle();
  };
  const toggle = (i: Item) => { if (busy.current.has(i.thread)) return; if (read.has(i.thread)) undo(i.thread); else on(i); };

  const toast = say ? createPortal(
    <div className="toast mr-toast" role="status">{say.text}{say.undo ? <button type="button" onClick={() => undo(say.undo!)}>Undo</button> : null}</div>, document.body) : null;
  return { read, toggle, toast, clear: () => setSay(null) };
}

export function MarkRead({ item, mark }: { item: Item; mark: Mark }) {
  const on = mark.read.has(item.thread);
  return (
    <button type="button" className={`mr-c${on ? " on" : ""}`} aria-pressed={on} aria-label={`Mark ${item.title} as read`} title={on ? "Mark as unread" : "Mark as read"} onClick={() => mark.toggle(item)}>
      <i aria-hidden><svg width="11" height="11" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg></i>
    </button>
  );
}
