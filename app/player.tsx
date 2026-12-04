"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { refreshBrief } from "./actions";

const BARS = 64;
const fmt = (t: number) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "–:––");

/** Deterministic bar heights per brief, so the waveform looks the same every visit. */
function bars(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: BARS }, () => {
    h = (h * 1103515245 + 12345) >>> 0;
    return 6 + ((h >>> 16) % 20);
  });
}

function RefreshBtn() {
  const { pending } = useFormStatus();
  return <button className="primary pl-refresh" type="submit" disabled={pending}>{pending ? "Refreshing…" : "Refresh"}</button>;
}

function Writing({ n }: { n: number }) {
  const { pending } = useFormStatus();
  if (!pending) return null;
  return (
    <div className="pl-writing">
      <span className="pl-spin" />
      <div><b>Writing a fresh brief…</b><small>{n ? `FOLDING IN ${n} NEW · ` : ""}THEN VOICING IT</small></div>
    </div>
  );
}

export function Player({ id, madeAt, src, fresh }: {
  id: string;
  madeAt: string;
  src: string | null;
  fresh: { n: number; gist: string };
}) {
  const a = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(NaN);
  const [rate, setRate] = useState(1);
  const hs = useMemo(() => bars(id), [id]);
  const started = t > 0 || playing;

  useEffect(() => {
    const el = a.current;
    if (!el) return;
    const on = () => setPlaying(true), off = () => setPlaying(false);
    const tu = () => setT(el.currentTime), md = () => setD(el.duration);
    el.addEventListener("play", on); el.addEventListener("pause", off); el.addEventListener("ended", off);
    el.addEventListener("timeupdate", tu); el.addEventListener("loadedmetadata", md); el.addEventListener("durationchange", md);
    return () => {
      el.removeEventListener("play", on); el.removeEventListener("pause", off); el.removeEventListener("ended", off);
      el.removeEventListener("timeupdate", tu); el.removeEventListener("loadedmetadata", md); el.removeEventListener("durationchange", md);
    };
  }, []);

  const toggle = () => { const el = a.current; if (!el) return; if (el.paused) void el.play(); else el.pause(); };
  const back = () => { const el = a.current; if (el) el.currentTime = Math.max(0, el.currentTime - 15); };
  const speed = () => { const r = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(r); if (a.current) a.current.playbackRate = r; };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = a.current; if (!el || !Number.isFinite(el.duration)) return;
    const r = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - r.left) / r.width) * el.duration;
    if (el.paused) void el.play();
  };
  const pct = Number.isFinite(d) && d > 0 ? t / d : 0;

  return (
    <form action={refreshBrief} className={`pl ${started ? "on" : ""}`}>
      {src ? <audio ref={a} src={src} preload="metadata" /> : null}
      <Writing n={fresh.n} />
      <div className="pl-top">
        <button type="button" className={`pl-play ${fresh.n && !started ? "soft" : ""}`} onClick={toggle} disabled={!src} aria-label={playing ? "Pause" : "Play"}>
          {playing
            ? <svg width="18" height="18" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>
            : <svg width="18" height="18" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>}
        </button>
        <div className="pl-meta">
          <b>{started ? `Your ${madeAt} brief` : "Listen to your brief"}</b>
          <small>{started ? `${fmt(t)} / ${fmt(d)}` : `${Number.isFinite(d) ? `${fmt(d)} · ` : ""}MADE ${madeAt.toUpperCase()}`}</small>
        </div>
        {started ? (
          <div className="pl-ctl">
            <button type="button" onClick={back} aria-label="Back 15 seconds">−15</button>
            <button type="button" onClick={speed} aria-label="Playback speed">{rate}×</button>
          </div>
        ) : null}
      </div>
      {started ? (
        <div className="pl-wave" onClick={seek} role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
          {hs.map((h, i) => <i key={i} style={{ height: h }} className={i / BARS < pct ? "p" : ""} />)}
        </div>
      ) : null}
      {fresh.n ? (
        <div className="pl-fresh stale">
          <span className="dot" />
          <div><b>{fresh.n} new since this brief</b>{fresh.gist ? <small>{fresh.gist}</small> : null}</div>
          <RefreshBtn />
        </div>
      ) : (
        <div className="pl-fresh">
          <span className="dot" />
          <div><span>Up to date. Nothing new since this brief.</span></div>
        </div>
      )}
    </form>
  );
}
