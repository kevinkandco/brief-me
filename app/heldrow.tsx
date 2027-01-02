"use client";
import "./nextfocus.css";

import "./blockit.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { markEvent, startNow, unblock } from "./actions/blocks";
import { BlockMenu, FRESH_KEY, type ListFrom, type ListTask } from "./blockmenu";
import { Icon } from "./icons";
import { GoalMark } from "./goaltag";
import type { GoalTagT } from "@/lib/goalline";
import { allReading } from "@/lib/readkey";

export type HeldT = { id: string; mode: "focus" | "away"; start: number; end: number; tasks: { key: string; title: string; minutes: number | null }[]; title: string | null };

const len = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc); };
  }, [open]);
  return { open, setOpen, ref };
}

/**
 * A blocked stretch in Rest of today (Pa17 D/E). The row is the confirmation: "Focus, 3 tasks"; clicking it
 * opens the block in the right panel (Pa18 E–G). Undo for 10 seconds after you made it, and Edit ▾ as a
 * shortcut to change tasks, start now or remove it.
 */
export function HeldRow({ h, time, canWrite, tasks, from, roomEnd, on = false, marked, picks = "first", goal = null }: { goal?: GoalTagT | null; on?: boolean; h: HeldT; time: string; canWrite: boolean; tasks: ListTask[]; from: ListFrom | null; roomEnd: number;
  /** Marked in triage for this focus (Paper Pb1U, E): named on the row and listed under it. */
  marked?: { id: string; title: string; minutes: number }[]; picks?: "first" | "after" }) {
  const router = useRouter();
  const [undo, setUndo] = useState(false);
  const [change, setChange] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [pending, start] = useTransition();
  const m = useMenu();

  // Undo shows for 10 seconds after this block was made here.
  useEffect(() => {
    const check = (id?: string) => {
      let at = 0;
      try { const v = JSON.parse(sessionStorage.getItem(FRESH_KEY) ?? "null") as { id: string; at: number } | null; if (v?.id === h.id) at = v.at; } catch { /* */ }
      if (id === h.id) at = Date.now();
      const left = at ? 10_000 - (Date.now() - at) : 0;
      if (left > 0) { setUndo(true); const t = setTimeout(() => setUndo(false), left); return () => clearTimeout(t); }
    };
    const stop = check();
    const on = (e: Event) => check((e as CustomEvent<string>).detail);
    window.addEventListener(FRESH_KEY, on);
    return () => { stop?.(); window.removeEventListener(FRESH_KEY, on); };
  }, [h.id]);

  const remove = () => start(async () => { setErr(null); const r = await unblock(h.id); if (r.ok) setGone(true); else setErr("Couldn't remove it"); });
  if (gone) return null;
  const future = h.start > Date.now();
  const many = h.mode === "focus" && h.tasks.length > 1;
  const one = h.mode === "focus" && h.tasks.length === 1 ? h.tasks[0].title : h.mode === "focus" && !h.tasks.length ? h.title : null;
  const reading = h.mode === "focus" && allReading(h.tasks);
  const when = future ? "starts by itself" : on ? "on now" : "not on right now";

  return (
    <li className={`h2-r k-block m-${h.mode}${many ? " has-tasks" : ""}`} data-blk={h.id}>
      <span className="tm">{time}</span>
      <span className="ty"><Icon name={reading ? "book" : h.mode === "focus" ? "focus" : "away"} size={14} /></span>
      {/* The row opens the block in the right panel (Pa18 E–G): tasks, what it holds, Start now, Change time. */}
      <Link className="tx bp-open" href={`/?blk=${encodeURIComponent(h.id)}`} scroll={false}>
        {marked?.length ? <b>Focus · {marked.length} you marked{h.tasks.length ? `, ${picks === "after" ? "after" : "then"} ${h.tasks.length} ${h.tasks.length === 1 ? "pick" : "picks"}` : ""}</b>
          : reading ? <b>{many ? `Reading, ${h.tasks.length} newsletters` : `Reading: ${one}`}</b> : many ? <b>Focus, {h.tasks.length} tasks</b> : h.mode === "focus" ? <b>{one ? `Focus: ${one}` : "Focus, no task"}</b> : <b>Away</b>}
        <span className="n"> · {h.mode === "away" ? (future ? "only what can't wait reaches you" : when) : one || many || marked?.length ? when : "I'll hold what can wait"}</span>
        {marked?.length ? <span className="nf-under">{marked.map((x) => <span key={x.id}><i className="nf-mark" />{x.title}<small> · {x.minutes} min</small></span>)}</span> : null}
      </Link>
      {goal ? <GoalMark {...goal} className="h2-goal" /> : null}
      {undo ? <button type="button" className="h2-undo" disabled={pending} onClick={remove}>Undo</button> : null}
      {err ? <span className="bm-err">{err}</span> : null}
      <span className="dur">{len(Math.round((h.end - h.start) / 60_000))}</span>
      <span className="h2-edit" ref={m.ref}>
        <button type="button" className="h2-eb" aria-haspopup="menu" aria-expanded={m.open} disabled={pending} onClick={() => m.setOpen(!m.open)}>Edit <Icon name="chev" size={10} /></button>
        {m.open ? (
          <div className="h2-menu" role="menu">
            {h.mode === "focus" && future ? <button type="button" role="menuitem" className="h2-mi" onClick={() => { m.setOpen(false); setChange(true); }}>Change tasks<small>Pick again from your list</small></button> : null}
            {future || !on ? <button type="button" role="menuitem" className="h2-mi" onClick={() => { m.setOpen(false); start(async () => { const r = await startNow(h.id); if (!r.ok) setErr("error" in r && r.error ? r.error : "Couldn't start it"); else { router.push("/"); router.refresh(); } }); }}>Start now<small>{h.mode === "focus" ? "Focus" : "Away"} turns on now, until it ends</small></button> : null}
            <button type="button" role="menuitem" className="h2-mi danger" onClick={() => { m.setOpen(false); remove(); }}>Remove<small>Takes it off your calendars too</small></button>
          </div>
        ) : null}
      </span>
      {change ? (
        <span className="bl-keep">
          <BlockMenu hideButton open onClose={() => setChange(false)} slot={{ start: Math.max(h.start, Date.now()), end: Math.max(roomEnd, h.end), mode: "focus" }}
            canWrite={canWrite} tasks={tasks} from={from} replace={h.id} initial={h.tasks.map((t) => t.key)} />
        </span>
      ) : null}
    </li>
  );
}

/**
 * ··· on a calendar row (Pa17 G): "Doesn't block me" keeps it, faded, and its time counts as free; "Hide it"
 * takes it out of Brief Me (your calendar keeps it). "Every time" makes it a rule for that title.
 */
export function EventMenu({ title, start, free, every: everyNow }: { title: string; start: number; free: boolean; every: boolean }) {
  const m = useMenu();
  const [every, setEvery] = useState(everyNow);
  const [pending, go] = useTransition();
  const [err, setErr] = useState(false);
  const set = (how: "free" | "hide" | null) => go(async () => {
    setErr(false);
    const r = await markEvent({ title, start, how, every });
    if (!r.ok) setErr(true); else m.setOpen(false);
  });
  return (
    <span className="h2-edit" ref={m.ref}>
      <button type="button" className="h2-eb" aria-label={`More for ${title}`} aria-haspopup="menu" aria-expanded={m.open} disabled={pending} onClick={() => m.setOpen(!m.open)}><Icon name="dots" size={14} /></button>
      {m.open ? (
        <div className="h2-menu" role="menu">
          {free ? (
            <button type="button" role="menuitem" className="h2-mi" onClick={() => set(null)}>It blocks me<small>Count this time as busy again</small></button>
          ) : (
            <button type="button" role="menuitem" className="h2-mi" onClick={() => set("free")}>Doesn&apos;t block me<small>Keep it here, count the time as free</small></button>
          )}
          <button type="button" role="menuitem" className="h2-mi" onClick={() => set("hide")}>Hide it<small>Gone from Brief Me. Your calendar keeps it.</small></button>
          <div className="h2-msep" />
          <label className="h2-every"><input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} />Every time for &ldquo;{title.length > 26 ? `${title.slice(0, 25)}…` : title}&rdquo;</label>
          {err ? <p className="bm-err">Couldn&apos;t save that. Try again in a minute.</p> : null}
        </div>
      ) : null}
    </span>
  );
}

/** "Hidden here: Adult Swim · Show again" under Rest of today, so a hide is never a dead end. */
export function HiddenLine({ hidden }: { hidden: { title: string; start: number; every: boolean }[] }) {
  const [pending, go] = useTransition();
  if (!hidden.length) return null;
  const names = [...new Set(hidden.map((x) => x.title))];
  return (
    <p className="h2-hid">Hidden here: {names.slice(0, 3).join(", ")}{names.length > 3 ? ` +${names.length - 3}` : ""} · <button type="button" disabled={pending}
      onClick={() => go(async () => { for (const x of hidden) await markEvent({ title: x.title, start: x.start, how: null, every: x.every }); })}>Show again</button></p>
  );
}
