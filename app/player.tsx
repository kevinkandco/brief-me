"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { refreshBrief } from "./actions";

const fmt = (t: number) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "");

const PlayIcon = ({ fill }: { fill: string }) => <svg width="10" height="10" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill={fill} /></svg>;
const PauseIcon = () => <svg width="10" height="10" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" fill="#fff" /><rect x="14" y="5" width="4" height="14" rx="1" fill="#fff" /></svg>;
const SkipIcon = ({ back }: { back?: boolean }) => (
  <svg width="12" height="12" viewBox="0 0 24 24" style={back ? { transform: "scaleX(-1)" } : undefined}><path d="M6 5v14l9-7z" fill="currentColor" /><rect x="16" y="5" width="2.5" height="14" rx="1" fill="currentColor" /></svg>
);

function RefreshStrip({ n, madeAt }: { n: number; madeAt: string }) {
  const { pending } = useFormStatus();
  if (pending) {
    return (
      <div className="strip">
        <span className="orb"><span className="spin" /></span>
        <span className="mono">Writing and voicing a fresh brief…</span>
      </div>
    );
  }
  if (!n) return null;
  return (
    <div className="strip">
      <span className="orb"><span className="dot" /></span>
      <span className="mono grow">{n} new since your {madeAt} brief</span>
      <button className="mono link" type="submit">Refresh →</button>
    </div>
  );
}

export type Mark = { key: string; title: string; frac?: number; at?: number };

/**
 * Minimal brief player after the Lite design. Chapters work like a podcast or audiobook: the track is
 * split into chapter segments, previous/next skip between chapters (also from the lock screen and
 * headphones, via Media Session), and a chapter list lets you start from any one.
 */
export function Player({ madeAt, src, n, chapters = [] }: { madeAt: string; src: string | null; n: number; chapters?: Mark[] }) {
  const a = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(NaN);
  const [rate, setRate] = useState(1);
  const [open, setOpen] = useState(false);
  const started = t > 0 || playing;

  useEffect(() => {
    const el = a.current;
    if (!el) return;
    const on = () => setPlaying(true), off = () => setPlaying(false);
    const tu = () => setT(el.currentTime), md = () => setD(el.duration);
    const ev: [string, () => void][] = [["play", on], ["pause", off], ["ended", off], ["timeupdate", tu], ["loadedmetadata", md], ["durationchange", md]];
    ev.forEach(([k, f]) => el.addEventListener(k, f));
    return () => ev.forEach(([k, f]) => el.removeEventListener(k, f));
  }, [src]);

  // Chapter starts in seconds: ElevenLabs timings when we have them, else the chapter's share of the text.
  const known = Number.isFinite(d) && d > 0;
  // Timed chapters don't need the duration, so they show before the audio loads (iPhone Safari won't load
  // metadata until you press play). Untimed ones wait for the duration.
  const timed = chapters.length > 1 && chapters.every((c, i) => i === 0 || Number.isFinite(c.at));
  const marks = chapters.length > 1 && (timed || known) ? chapters.map((c, i) => ({ ...c, s: i === 0 ? 0 : c.at ?? (c.frac ?? 0) * d })) : [];
  const ci = marks.length ? Math.max(0, marks.findLastIndex((c) => t >= c.s - 0.25)) : -1;
  const cur = ci >= 0 ? marks[ci] : null;

  const playFrom = (s: number) => { const el = a.current; if (!el) return; el.currentTime = s; void el.play(); };
  const next = () => { if (ci >= 0 && ci < marks.length - 1) playFrom(marks[ci + 1].s); };
  // Like a podcast app: a few seconds into a chapter, "previous" restarts it; at its start, it goes back one.
  const prev = () => { if (ci < 0) return; playFrom(t - marks[ci].s > 3 || ci === 0 ? marks[ci].s : marks[ci - 1].s); };

  // Lock screen and headphone controls skip chapters too.
  useEffect(() => {
    if (!("mediaSession" in navigator) || !src) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({ title: cur ? cur.title : "Your brief", artist: "Brief Me", album: `Brief · ${madeAt}` });
      ms.setActionHandler("nexttrack", marks.length ? next : null);
      ms.setActionHandler("previoustrack", marks.length ? prev : null);
    } catch {}
  });

  const toggle = () => { const el = a.current; if (!el) return; if (el.paused) void el.play(); else el.pause(); };
  const speed = () => { const r = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(r); if (a.current) a.current.playbackRate = r; };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = a.current; if (!el || !Number.isFinite(el.duration)) return;
    const r = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - r.left) / r.width) * el.duration;
  };
  const pct = known ? (t / d) * 100 : 0;
  const len = fmt(d);

  // The track: one segment per chapter, each filling as it plays.
  const track = marks.length && known ? (
    <div className="track chaps" onClick={seek} role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      {marks.map((c, i) => {
        const end = marks[i + 1]?.s ?? d;
        const fill = Math.min(1, Math.max(0, (t - c.s) / Math.max(0.1, end - c.s)));
        return <span key={c.key + i} className="seg" style={{ flexGrow: Math.max(0.01, end - c.s) }} title={c.title}><i style={{ width: `${fill * 100}%` }} /></span>;
      })}
    </div>
  ) : (
    <div className="track" onClick={seek} role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><i style={{ width: `${pct}%` }} /></div>
  );

  return (
    <form action={refreshBrief} className="player">
      {src ? <audio ref={a} src={src} preload="metadata" /> : null}
      {src ? (
        started ? (
          <div className="strip on">
            {marks.length ? <button type="button" className="skip" onClick={prev} aria-label="Previous chapter"><SkipIcon back /></button> : null}
            <button type="button" className="orb solid" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? <PauseIcon /> : <PlayIcon fill="#fff" />}</button>
            {marks.length ? <button type="button" className="skip" onClick={next} disabled={ci >= marks.length - 1} aria-label="Next chapter"><SkipIcon /></button> : null}
            <span className="mono">{fmt(t)}{len ? ` / ${len}` : ""}</span>
            {track}
            <button type="button" className="mono rate" onClick={speed} aria-label="Playback speed">{rate}×</button>
          </div>
        ) : (
          <button type="button" className="strip" onClick={toggle}>
            <span className="orb"><PlayIcon fill="var(--green)" /></span>
            <span className="mono">Play briefing{len ? ` · ${len}` : ""}{n ? "" : ` · made ${madeAt}`}</span>
            {n ? <span className="stale">Out of date</span> : null}
          </button>
        )
      ) : null}
      {src && marks.length ? (
        <div className="chapterbar">
          <button type="button" className="mono chapnow" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {started && cur ? <>Chapter {ci + 1} of {marks.length} · <b>{cur.title}</b></> : <>{marks.length} chapters</>}
            <svg className="caret" width="9" height="9" viewBox="0 0 24 24" style={open ? { transform: "rotate(180deg)" } : undefined}><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          {open ? (
            <ol className="chaplist">
              {marks.map((c, i) => (
                <li key={c.key + i}>
                  <button type="button" className={started && i === ci ? "on" : ""} onClick={() => playFrom(c.s)}>
                    <span className="num">{i + 1}</span>
                    <span className="ttl">{c.title}</span>
                    <span className="at">{fmt(c.s)}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
      <RefreshStrip n={src ? n : Math.max(n, 1)} madeAt={madeAt} />
    </form>
  );
}
