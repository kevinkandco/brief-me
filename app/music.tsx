"use client";

import { useState } from "react";
import { musicAction, musicPick } from "./actions";
import { MusicPicker } from "./musicpick";
import type { Now } from "@/lib/spotify";

export const Note = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden className="mu-ic">
    <path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="6.5" cy="18" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="17.5" cy="16" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

/** Pick other music in place: the same picker as Settings. A pick plays now and becomes this mode's default. */
function Change({ mode, now, close }: { mode: string; now: Now; close: () => void }) {
  return (
    <div className="mu-pop" role="dialog" aria-label="Change music">
      <MusicPicker mode={mode} current={now.choice} recent={now.recent}
        onPick={(c) => { close(); void musicPick(mode, c); }}
        onNone={() => { close(); const f = new FormData(); f.set("op", "pause"); f.set("mode", mode); void musicAction(f); }}
        noneLabel="No music this time" />
      <button type="button" className="fp-link mu-close" onClick={close}>Close</button>
    </div>
  );
}

export const Play = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>;
export const Pause = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z" fill="currentColor" /></svg>;

/**
 * One small line about music in a mode: note, the playlist name (tap to change), and a play/pause button.
 * Renders nothing unless Spotify is connected and this mode has music.
 */
export function MusicLine({ mode, now }: { mode: string; now: Now | null }) {
  const [open, setOpen] = useState(false);
  if (!now) return null;
  const on = now.state === "playing";
  const problem = now.state === "no_device" ? "Open Spotify on a device" : now.state === "premium" ? "Needs Spotify Premium" : null;
  return (
    <div className={`mu${on ? " on" : ""}`}>
      <Note />
      <button type="button" className="mu-name" onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} title="Change music">
        {now.choice.name}<svg width="9" height="9" viewBox="0 0 24 24" aria-hidden><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {problem ? <span className="mu-why">{problem}</span> : null}
      {now.state === "premium" ? null : (
        <form action={musicAction} className="mu-f">
          <input type="hidden" name="op" value={on ? "pause" : "play"} /><input type="hidden" name="mode" value={mode} />
          <button type="submit" className="mu-pp" aria-label={on ? "Pause music" : problem ? "Try again" : "Play music"} title={on ? "Pause" : "Play"}>{on ? <Pause /> : <Play />}</button>
        </form>
      )}
      {open ? <Change mode={mode} now={now} close={() => setOpen(false)} /> : null}
    </div>
  );
}
