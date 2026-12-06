"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { refreshBrief } from "./actions";

const fmt = (t: number) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "");

const PlayIcon = ({ fill }: { fill: string }) => <svg width="10" height="10" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill={fill} /></svg>;
const PauseIcon = () => <svg width="10" height="10" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" fill="#fff" /><rect x="14" y="5" width="4" height="14" rx="1" fill="#fff" /></svg>;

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

/** Minimal brief player after the Lite design: one quiet mono strip, a second one only when the brief is out of date. */
export type Mark = { key: string; title: string; frac?: number; at?: number };

export function Player({ madeAt, src, n, chapters = [] }: { madeAt: string; src: string | null; n: number; chapters?: Mark[] }) {
  const a = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(NaN);
  const [rate, setRate] = useState(1);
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
  const marks = Number.isFinite(d) && d > 0 && chapters.length > 1 ? chapters.map((c) => ({ ...c, s: c.at ?? (c.frac ?? 0) * d })) : [];
  const cur = marks.length ? [...marks].reverse().find((c) => t >= c.s - 0.25) ?? marks[0] : null;
  const curKey = started && cur ? cur.key : null;
  useEffect(() => { window.dispatchEvent(new CustomEvent("brief:chapter", { detail: curKey })); }, [curKey]);
  useEffect(() => {
    const f = (e: Event) => {
      const keys = (e as CustomEvent<string[]>).detail ?? [];
      const el = a.current;
      const m = marks.find((c) => keys.includes(c.key));
      if (!el || !m || !started) return;
      el.currentTime = m.s;
      void el.play();
    };
    window.addEventListener("brief:seek", f);
    return () => window.removeEventListener("brief:seek", f);
  });

  const toggle = () => { const el = a.current; if (!el) return; if (el.paused) void el.play(); else el.pause(); };
  const speed = () => { const r = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(r); if (a.current) a.current.playbackRate = r; };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = a.current; if (!el || !Number.isFinite(el.duration)) return;
    const r = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - r.left) / r.width) * el.duration;
  };
  const pct = Number.isFinite(d) && d > 0 ? (t / d) * 100 : 0;
  const len = fmt(d);

  return (
    <form action={refreshBrief} className="player">
      {src ? <audio ref={a} src={src} preload="metadata" /> : null}
      {src ? (
        started ? (
          <div className="strip on">
            <button type="button" className="orb solid" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? <PauseIcon /> : <PlayIcon fill="#fff" />}</button>
            <span className="mono">{fmt(t)}{len ? ` / ${len}` : ""}</span>
            {cur ? <span className="mono chap">{cur.title}</span> : null}
            <div className="track" onClick={seek} role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
              <i style={{ width: `${pct}%` }} />
              {marks.slice(1).map((c) => <b key={c.key} className="tick" style={{ left: `${(c.s / d) * 100}%` }} title={c.title} />)}
            </div>
            <button type="button" className="mono rate" onClick={speed} aria-label="Playback speed">{rate}×</button>
          </div>
        ) : (
          <button type="button" className="strip" onClick={toggle}>
            <span className="orb"><PlayIcon fill="var(--green)" /></span>
            <span className="mono">Play briefing{len ? ` · ${len}` : ""}{chapters.length > 1 ? ` · ${chapters.length} chapters` : ""}{n ? "" : ` · made ${madeAt}`}</span>
            {n ? <span className="stale">Out of date</span> : null}
          </button>
        )
      ) : null}
      <RefreshStrip n={src ? n : Math.max(n, 1)} madeAt={madeAt} />
    </form>
  );
}
