"use client";

import { useState } from "react";
import { musicAction, musicPick } from "./actions";
import { MusicPicker } from "./musicpick";
import type { Now } from "@/lib/spotify";

const Note = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden className="mu-ic">
    <path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="6.5" cy="18" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="17.5" cy="16" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

function Op({ mode, op, label }: { mode: string; op: string; label: string }) {
  return (
    <form action={musicAction} className="mu-f">
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="mode" value={mode} />
      <button type="submit" className="fp-link">{label}</button>
    </form>
  );
}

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

/** One quiet line about music in a mode. Renders nothing unless Spotify is connected and this mode has music. */
export function MusicLine({ mode, now, toggle }: { mode: string; now: Now | null; toggle?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!now) return null;
  const name = now.choice.name;
  if (toggle) {
    const on = now.state === "playing";
    return (
      <form action={musicAction} className="mu mu-tog">
        <input type="hidden" name="op" value={on ? "pause" : "play"} /><input type="hidden" name="mode" value={mode} />
        <Note /><span className="mu-t">Play <u>{name}</u> on Spotify</span>
        <button type="submit" role="switch" aria-checked={on} aria-label={on ? "Pause music" : "Play music"} className={`mu-sw${on ? " on" : ""}`}><i /></button>
      </form>
    );
  }
  return (
    <div className="mu">
      <Note />
      {now.state === "no_device" ? (<><span>Open Spotify on any device and I&apos;ll start {name}.</span><Op mode={mode} op="play" label="Try again" /></>)
        : now.state === "premium" ? <span>Spotify only lets apps start music on Premium accounts.</span>
        : now.state === "paused" ? (<><span>{name} · paused</span><Op mode={mode} op="play" label="Play" /><button type="button" className="fp-link" onClick={() => setOpen(!open)}>Change</button></>)
        : (<><span>{name}{now.device ? ` · Spotify on ${now.device}` : " · Spotify"}</span><Op mode={mode} op="pause" label="Pause" /><button type="button" className="fp-link" onClick={() => setOpen(!open)}>Change</button></>)}
      {open ? <Change mode={mode} now={now} close={() => setOpen(false)} /> : null}
    </div>
  );
}
