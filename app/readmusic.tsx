"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Note, Pause, Play } from "./music";
import { MusicPicker } from "./musicpick";
import type { Choice, Now } from "@/lib/spotify";
import "./readmusic.css";

/**
 * Music while reading (Paper Pa22, Dec 22): the playlist's name and one play/pause button beside Aa. On a phone the
 * name sits in the Aa menu. What switches when is in lib/spotify.ts.
 */

type Op = "open" | "play" | "pause" | "pick" | "close";
// One at a time and in order, across newsletters: the next one opens only after the last has settled.
let line: Promise<unknown> = Promise.resolve();
let leaving: ReturnType<typeof setTimeout> | null = null;
function ask(op: Op, aside: boolean, pick?: Choice): Promise<Now | null | undefined> {
  const run = async () => {
    const r = await fetch("/read/music", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op, aside, pick }), keepalive: op === "close" }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as { now: Now | null } | null) : null;
    return j ? j.now : undefined;
  };
  const p = line.then(run, run);
  line = p;
  return p;
}

export type ReadMusic = { now: Now | null; busy: boolean; open: boolean; setOpen: (v: boolean) => void; toggle: () => void; pick: (c: Choice) => void; none: () => void; leave: () => Promise<void> };

export function useReadMusic(first: Now | null, aside: boolean): ReadMusic {
  const [now, setNow] = useState(first);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const live = useRef(true);
  const has = !!first;
  const run = useCallback(async (op: Op, pick?: Choice) => {
    const n = await ask(op, aside, pick);
    if (n !== undefined && live.current) setNow(n);
  }, [aside]);

  useEffect(() => {
    if (!has) return;
    live.current = true;
    // Going to the next newsletter takes this one down and puts the next up at once. That isn't leaving.
    if (leaving) { clearTimeout(leaving); leaving = null; }
    void run("open");
    return () => {
      live.current = false;
      leaving = setTimeout(() => { leaving = null; void ask("close", aside); }, 600);
    };
  }, [has, aside, run]);

  const act = async (op: Op, pick?: Choice) => { setBusy(true); await run(op, pick); if (live.current) setBusy(false); };
  return {
    now, busy, open, setOpen,
    toggle: () => { void act(now?.state === "playing" ? "pause" : "play"); },
    pick: (c) => { setOpen(false); void act("pick", c); },
    none: () => { setOpen(false); if (now?.state === "playing") void act("pause"); },
    // Before going back to the mode, so its screen already shows its own music. Never holds you up for long.
    leave: async () => { if (now?.state === "playing") await Promise.race([ask("close", aside), new Promise((r) => setTimeout(r, 2500))]); },
  };
}

const problemOf = (n: Now) => (n.state === "no_device" ? "Open Spotify on a device" : n.state === "premium" ? "Needs Spotify Premium" : null);

/** In the reader's top bar. */
export function ReadMusicLine({ m }: { m: ReadMusic }) {
  const box = useRef<HTMLSpanElement>(null);
  const { open, setOpen } = m;
  useEffect(() => {
    if (!open) return;
    const tap = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener("pointerdown", tap);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", tap); window.removeEventListener("keydown", key, true); };
  }, [open, setOpen]);
  if (!m.now) return null;
  const on = m.now.state === "playing", why = problemOf(m.now);
  return (
    <span className={`rdm${on ? " on" : ""}`} ref={box}>
      <button type="button" className="rdm-n" title="Change music" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Note /><span>{why ?? m.now.choice.name}</span><i aria-hidden>⌄</i></button>
      {m.now.state === "premium" ? null : <button type="button" className="rdm-p" disabled={m.busy} aria-label={on ? "Pause music" : why ? "Try again" : "Play music"} title={why ?? (on ? "Pause" : `Play ${m.now.choice.name}`)} onClick={m.toggle}>{on ? <Pause /> : <Play />}</button>}
      {open ? (
        <div className="rdm-pop" role="dialog" aria-label="Music for reading">
          <MusicPicker mode="reading" current={m.now.choice} recent={m.now.recent} onPick={m.pick} onNone={m.none} noneLabel="No music this time" />
        </div>
      ) : null}
    </span>
  );
}

/** On a phone: the playlist, in the Aa menu. */
export function ReadMusicItem({ m, onOpen }: { m: ReadMusic; onOpen: () => void }) {
  if (!m.now) return null;
  return <button type="button" className={`rdm-i${m.now.state === "playing" ? " on" : ""}`} onClick={() => { onOpen(); m.setOpen(true); }}><Note /><span>{problemOf(m.now) ?? m.now.choice.name}</span><i aria-hidden>›</i></button>;
}
