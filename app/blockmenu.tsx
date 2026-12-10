"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { blockTime, unblock } from "./actions/blocks";
import { Icon } from "./icons";

export type BlockOption = { key: string; title: string; sub: string | null; minutes: number | null; url: string | null };
export type BlockSlot = { start: number; end: number; mode: "focus" | "away"; options: BlockOption[] };

const TZ = "America/Los_Angeles";
const hm = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "").replace(/ (AM|PM)$/, "");
const est = (m: number | null) => (m ? (m >= 60 ? `~${Math.round(m / 30) / 2}h` : `~${m} min`) : null);

/**
 * "Block it ▾" on a free stretch (Paper D/B, Dec 10): pick one of the tasks that fit, focus with no task,
 * or Away. A busy event goes on the calendar (like a Sunsama timebox), the mode starts by itself at the
 * start, and deleting the event cancels it.
 */
export function BlockMenu({ slot, canWrite, label = "Block it", compact = false }: { slot: BlockSlot; canWrite: boolean; label?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<{ id: string; text: string; needsAccess: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc); };
  }, [open]);

  const range = `${hm(slot.start)}–${hm(slot.end)}`;
  const hold = (mode: "focus" | "away", title: string | null, o?: BlockOption) => start(async () => {
    setErr(null);
    // A task with an estimate shorter than the stretch gets just that long, so the rest stays free.
    const len = o?.minutes && o.minutes >= 15 ? Math.min(slot.end, slot.start + o.minutes * 60_000) : slot.end;
    const r = await blockTime({ mode, start: new Date(slot.start).toISOString(), end: new Date(len).toISOString(), title, task_key: o?.key ?? null, task_url: o?.url ?? null });
    if (!r.ok) { setErr("error" in r ? r.error : "Couldn't block it"); return; }
    setOpen(false);
    const when = `${hm(slot.start)}–${hm(len)}`;
    setDone({ id: r.id, needsAccess: r.needsAccess, text: `${mode === "focus" ? "Focus" : "Away"} ${when}${r.onCalendar ? " is on your calendar" : " is held here"}. It starts by itself.` });
  });

  if (done) {
    return (
      <span className="bm-done">
        <Icon name="check" size={13} /> {done.text}
        {done.needsAccess ? <> <a href="/api/google/connect">Let me add it to your calendar</a></> : null}
        <button type="button" className="link quiet" disabled={pending} onClick={() => start(async () => { await unblock(done.id); setDone(null); })}>Undo</button>
      </span>
    );
  }

  return (
    <div className={`bm${compact ? " compact" : ""}`} ref={ref}>
      <button type="button" className="bm-btn" aria-haspopup="menu" aria-expanded={open} disabled={pending} onClick={() => setOpen((o) => !o)}>
        {pending ? "Blocking…" : label} <Icon name="chev" size={12} />
      </button>
      {open ? (
        <div className="bm-menu" role="menu">
          <div className="bm-h">Block {range}</div>
          {slot.mode === "focus" && slot.options.length ? (
            <>
              <div className="bm-sec">Fits this stretch</div>
              {slot.options.map((o) => (
                <button key={o.key} type="button" role="menuitem" className="bm-i" onClick={() => hold("focus", o.title, o)}>
                  <Icon name="focus" size={14} />
                  <span className="bm-t"><b>{o.title}</b>{o.sub ? <small>{o.sub}</small> : null}</span>
                  {est(o.minutes) ? <span className="bm-est">{est(o.minutes)}</span> : null}
                </button>
              ))}
              <div className="bm-sep" />
            </>
          ) : null}
          <button type="button" role="menuitem" className="bm-i" onClick={() => hold("focus", null)}>
            <Icon name="focus" size={14} /><span className="bm-t"><b>Focus, no task</b><small>Hold pings that can wait</small></span>
          </button>
          <button type="button" role="menuitem" className="bm-i" onClick={() => hold("away", null)}>
            <Icon name="away" size={14} /><span className="bm-t"><b>Away, off your phone</b><small>Only what can&apos;t wait reaches you</small></span>
          </button>
          <Link role="menuitem" className="bm-i" href="/calendar"><Icon name="calendar" size={14} /><span className="bm-t"><b>Another time…</b><small>Pick from today on Calendar</small></span></Link>
          <p className="bm-foot">
            {canWrite ? "Puts a busy event on each of your calendars so nobody books over it." : "Held here. Reconnect Google once and it goes on your calendar too."} The mode starts by itself at {hm(slot.start)}. Delete the event to cancel.
          </p>
          {err ? <p className="bm-err">{err}</p> : null}
        </div>
      ) : null}
      {err && !open ? <span className="bm-err">{err}</span> : null}
    </div>
  );
}
