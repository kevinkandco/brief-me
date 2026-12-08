"use client";

import { useState, useTransition } from "react";
import { musicAction, musicSearch } from "./actions";
import type { Choice, Now } from "@/lib/spotify";

const Note = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden className="mu-ic">
    <path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="6.5" cy="18" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="17.5" cy="16" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

function Op({ mode, op, label, extra }: { mode: string; op: string; label: string; extra?: Choice }) {
  return (
    <form action={musicAction} className="mu-f">
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="mode" value={mode} />
      {extra ? (<><input type="hidden" name="uri" value={extra.uri} /><input type="hidden" name="name" value={extra.name} /><input type="hidden" name="sub" value={extra.sub ?? ""} /></>) : null}
      <button type="submit" className="fp-link">{label}</button>
    </form>
  );
}

/** Pick other music: what you've played in this mode, a search, or nothing this time. */
function Change({ mode, now, close }: { mode: string; now: Now; close: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Choice[] | null>(null);
  const [busy, start] = useTransition();
  const list = found ?? now.recent;
  return (
    <div className="mu-pop" role="dialog" aria-label="Change music">
      <div className="mu-pop-h">{found ? "Results" : list.length ? "You've played these in this mode" : "Search Spotify"}</div>
      {list.map((c) => (
        <form action={async (f) => { await musicAction(f); close(); }} key={c.uri} className="mu-opt">
          <input type="hidden" name="op" value="pick" /><input type="hidden" name="mode" value={mode} />
          <input type="hidden" name="uri" value={c.uri} /><input type="hidden" name="name" value={c.name} /><input type="hidden" name="sub" value={c.sub ?? ""} />
          <button type="submit">
            <b>{c.name}</b>
            <small>{[c.sub, "n" in c && (c as { n: number }).n > 1 ? `played ${(c as { n: number }).n} times` : null].filter(Boolean).join(" · ")}</small>
            {c.uri === now.choice.uri ? <i aria-label="Current">✓</i> : null}
          </button>
        </form>
      ))}
      <form className="mu-search" onSubmit={(e) => { e.preventDefault(); start(async () => setFound(await musicSearch(q))); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Spotify" aria-label="Search Spotify" />
        {busy ? <span className="mu-busy">…</span> : null}
      </form>
      <div className="mu-pop-f">
        <form action={async (f) => { await musicAction(f); close(); }}><input type="hidden" name="op" value="pause" /><input type="hidden" name="mode" value={mode} /><button type="submit" className="fp-link">No music this time</button></form>
        <button type="button" className="fp-link" onClick={close}>Close</button>
      </div>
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
