"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Note, Pause, Play } from "./music";
import { MusicPicker } from "./musicpick";
import { useNowPlaying } from "./nowplaying";
import type { Choice, Now, Side } from "@/lib/spotify";
import "./readmusic.css";

/**
 * Music while reading (Paper Pa22, Dec 22): the playlist's name and one play/pause button beside Aa. On a phone the
 * name sits in the Aa menu. Triage has the same line beside Exit (Paper Pa25). What switches when is in lib/spotify.ts.
 */

type Op = "open" | "play" | "pause" | "pick" | "close";
// One at a time and in order, across newsletters: the next one opens only after the last has settled.
let line: Promise<unknown> = Promise.resolve();
const leaving: Partial<Record<Side, { timer: ReturnType<typeof setTimeout>; go: () => void }>> = {};
function ask(side: Side, op: Op, aside: boolean, pick?: Choice): Promise<Now | null | undefined> {
  const run = async () => {
    const r = await fetch("/read/music", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ side, op, aside, pick }), keepalive: op === "close" }).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as { now: Now | null } | null) : null;
    return j ? j.now : undefined;
  };
  const p = line.then(run, run);
  line = p;
  return p;
}

export type ReadMusic = { now: Now | null; busy: boolean; open: boolean; setOpen: (v: boolean) => void; toggle: () => void; pick: (c: Choice) => void; none: () => void; leave: () => Promise<void> };

export function useReadMusic(first: Now | null | undefined, aside: boolean, side: Side = "reading"): ReadMusic {
  const [now, setNow] = useState<Now | null>(first ?? null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const live = useRef(true);
  // Null = no music to show. Undefined = the page didn't say, so ask.
  const has = first !== null;
  const run = useCallback(async (op: Op, pick?: Choice) => {
    const n = await ask(side, op, aside, pick);
    if (n !== undefined && live.current) setNow(n);
  }, [aside, side]);

  useEffect(() => {
    if (!has) return;
    live.current = true;
    // Going to the next newsletter takes this one down and puts the next up at once. That isn't leaving.
    // Coming here from triage (or the other way round) is: that one closes first.
    for (const k of Object.keys(leaving) as Side[]) { const l = leaving[k]!; clearTimeout(l.timer); delete leaving[k]; if (k !== side) l.go(); }
    void run("open");
    return () => {
      live.current = false;
      const go = () => { delete leaving[side]; void ask(side, "close", aside); };
      leaving[side] = { timer: setTimeout(go, 600), go };
    };
  }, [has, aside, side, run]);

  const act = async (op: Op, pick?: Choice) => { setBusy(true); await run(op, pick); if (live.current) setBusy(false); };
  return {
    now, busy, open, setOpen,
    toggle: () => { void act(now?.state === "playing" ? "pause" : "play"); },
    pick: (c) => { setOpen(false); void act("pick", c); },
    none: () => { setOpen(false); if (now?.state === "playing") void act("pause"); },
    // Before going back to the mode, so its screen already shows its own music. Never holds you up for long.
    leave: async () => { if (now?.state === "playing") await Promise.race([ask(side, "close", aside), new Promise((r) => setTimeout(r, 2500))]); },
  };
}

const problemOf = (n: Now) => (n.state === "no_device" ? "Open Spotify on a device" : n.state === "premium" ? "Needs Spotify Premium" : null);

/** In the top bar of the reader, or of triage. */
export function ReadMusicLine({ m, side = "reading" }: { m: ReadMusic; side?: Side }) {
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
        <div className="rdm-pop" role="dialog" aria-label={side === "triage" ? "Music for triage" : "Music for reading"}>
          <MusicPicker mode={side} current={m.now.choice} recent={m.now.recent} onPick={m.pick} onNone={m.none} noneLabel="No music this time" />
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

/**
 * In triage's top bar, beside Exit. It's up exactly as long as triage is, so leaving triage any way at all pauses it.
 * Two voices don't mix: starting music pauses the spoken brief.
 */
export function TriageMusic({ first }: { first?: Now | null }) {
  const m = useReadMusic(first, true, "triage");
  const np = useNowPlaying();
  const quiet = () => { if (np?.playing) np.toggle(); };
  const shown = !!m.now;
  useEffect(() => {
    if (!shown) return;
    // Some ways out load a whole new page, which never takes this down.
    const bye = () => { void ask("triage", "close", true); };
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [shown]);
  return <ReadMusicLine side="triage" m={{ ...m, toggle: () => { if (m.now?.state !== "playing") quiet(); m.toggle(); }, pick: (c) => { quiet(); m.pick(c); } }} />;
}
