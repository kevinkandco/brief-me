"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import "./nowplaying.css";

export type Mark = { key: string; title: string; frac?: number; at?: number };
export type Take = { madeAt: string; src: string | null; chapters: Mark[]; lazy?: boolean };
type Seg = Mark & { s: number };

export const fmt = (t: number) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "");

type NP = {
  take: Take | null;
  waiting: Take | null;
  playing: boolean;
  ended: boolean;
  t: number;
  d: number;
  rate: number;
  marks: Seg[];
  ci: number;
  started: boolean;
  /** The brief page offers its take. Same recording: nothing changes. A newer one while you listen waits for you. */
  offer: (take: Take) => void;
  toggle: () => void;
  playFrom: (s: number) => void;
  next: () => void;
  prev: () => void;
  speed: () => void;
  seekTo: (frac: number) => void;
  playNewer: () => void;
  close: () => void;
  /** The full player on the brief registers itself, so the mini player stays out of its way. */
  inline: (on: boolean) => void;
  /** A page's bottom dock registers itself: the playing brief then folds into the dock instead of floating. */
  dock: (on: boolean) => void;
  /** Off the brief and still playing (or paused partway): the now-playing row should show somewhere. */
  showing: boolean;
};

const Ctx = createContext<NP | null>(null);
export const useNowPlaying = () => useContext(Ctx);

/**
 * Owns the brief's <audio> for the whole app. It lives in the root layout, which stays mounted across
 * page changes, so a brief you started keeps playing when you leave it. While the brief's own player is
 * on screen it does the talking; anywhere else a small "now playing" bar shows (Mini, below).
 */
export function AudioHost({ children }: { children: React.ReactNode }) {
  const a = useRef<HTMLAudioElement>(null);
  const [take, setTake] = useState<Take | null>(null);
  const [waiting, setWaiting] = useState<Take | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(NaN);
  const [rate, setRate] = useState(1);
  const [inlineN, setInlineN] = useState(0);
  const [dockN, setDockN] = useState(0);
  const src = take?.src ?? null;
  const started = t > 0 || playing;
  const startedRef = useRef(false);
  startedRef.current = started;

  // A new recording starts from the top.
  useEffect(() => { setT(0); setD(NaN); setEnded(false); setPlaying(false); if (a.current) a.current.playbackRate = rate; }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  const takeRef = useRef<Take | null>(null);
  takeRef.current = take;
  const offer = useCallback((next: Take) => {
    const cur = takeRef.current;
    // The recording you started is the one you hear to the end. If the brief is rewritten while you
    // listen (you came back, a check-in landed), the page updates but the audio doesn't jump to the new
    // version and start over: that's what made Monday's brief sound like it repeated itself.
    if (cur && cur.src !== next.src && startedRef.current && cur.src) { setWaiting(next); return; }
    setWaiting(null);
    setTake(next);
  }, []);
  const playNewer = useCallback(() => { setWaiting((w) => { if (w) setTake(w); return null; }); }, []);

  useEffect(() => {
    const el = a.current;
    if (!el) return;
    // If the connection drops mid-play, the browser either errors or quietly "ends" early. Pick up where it
    // stopped instead of leaving the brief cut off (a few tries, so a truly broken file doesn't loop).
    let tries = 0;
    let resumeAt: number | null = null;
    const recover = () => {
      if (tries >= 3 || resumeAt !== null) return false;
      tries++;
      resumeAt = el.currentTime;
      el.load();
      return true;
    };
    const on = () => { setPlaying(true); setEnded(false); }, off = () => setPlaying(false);
    const end = () => {
      const full = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : NaN;
      if (Number.isFinite(full) && el.currentTime < full - 1.5 && recover()) return;
      setPlaying(false); setEnded(true);
    };
    const err = () => { if (el.currentTime > 0 && recover()) return; setPlaying(false); };
    const tu = () => { if (resumeAt === null) setT(el.currentTime); };
    const md = () => {
      setD(el.duration);
      if (resumeAt !== null) { const at = resumeAt; resumeAt = null; el.currentTime = at; void el.play().catch(() => setPlaying(false)); }
    };
    const ev: [string, () => void][] = [["play", on], ["pause", off], ["ended", end], ["error", err], ["timeupdate", tu], ["loadedmetadata", md], ["durationchange", () => setD(el.duration)]];
    ev.forEach(([k, f]) => el.addEventListener(k, f));
    return () => ev.forEach(([k, f]) => el.removeEventListener(k, f));
  }, [src]);

  // One voice at a time: if anything else starts playing (a meeting prep, the week's recap), the brief pauses.
  useEffect(() => {
    const other = (e: Event) => { const el = a.current; if (el && e.target !== el && e.target instanceof HTMLMediaElement && !el.paused) el.pause(); };
    document.addEventListener("play", other, true);
    return () => document.removeEventListener("play", other, true);
  }, []);

  // Chapter starts in seconds: ElevenLabs timings when we have them, else the chapter's share of the text.
  // Timed chapters don't need the duration, so they show before the audio loads (iPhone Safari won't load
  // metadata until you press play). Untimed ones wait for the duration.
  const chapters = take?.chapters ?? [];
  const known = Number.isFinite(d) && d > 0;
  const timed = chapters.length > 1 && chapters.every((c, i) => i === 0 || Number.isFinite(c.at));
  const marks = useMemo<Seg[]>(
    () => (chapters.length > 1 && (timed || known) ? chapters.map((c, i) => ({ ...c, s: i === 0 ? 0 : c.at ?? (c.frac ?? 0) * d })) : []),
    [chapters, timed, known, d],
  );
  const ci = marks.length ? Math.max(0, marks.findLastIndex((c) => t >= c.s - 0.25)) : -1;

  const playFrom = useCallback((s: number) => { const el = a.current; if (!el) return; el.currentTime = s; void el.play(); }, []);
  const next = () => { if (ci >= 0 && ci < marks.length - 1) playFrom(marks[ci + 1].s); };
  // Like a podcast app: a few seconds into a chapter, "previous" restarts it; at its start, it goes back one.
  const prev = () => { if (ci < 0) return; playFrom(t - marks[ci].s > 3 || ci === 0 ? marks[ci].s : marks[ci - 1].s); };
  const toggle = () => { const el = a.current; if (!el) return; if (el.paused) void el.play(); else el.pause(); };
  const speed = () => { const r = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(r); if (a.current) a.current.playbackRate = r; };
  const seekTo = (frac: number) => { const el = a.current; if (!el || !Number.isFinite(el.duration)) return; el.currentTime = Math.min(1, Math.max(0, frac)) * el.duration; };
  const close = () => { a.current?.pause(); setTake(null); setWaiting(null); };
  const inline = useCallback((on: boolean) => setInlineN((n) => Math.max(0, n + (on ? 1 : -1))), []);
  const dock = useCallback((on: boolean) => setDockN((n) => Math.max(0, n + (on ? 1 : -1))), []);
  const showing = !!src && started && !ended && inlineN === 0;

  // Lock screen and headphone controls skip chapters too, from any page.
  useEffect(() => {
    if (!("mediaSession" in navigator) || !src) return;
    const ms = navigator.mediaSession;
    try {
      const cur = ci >= 0 ? marks[ci] : null;
      ms.metadata = new MediaMetadata({ title: cur ? cur.title : "Your brief", artist: "Brief Me", album: `Brief · ${take?.madeAt ?? ""}` });
      ms.setActionHandler("nexttrack", marks.length ? next : null);
      ms.setActionHandler("previoustrack", marks.length ? prev : null);
    } catch {}
  });

  const np: NP = { take, waiting, playing, ended, t, d, rate, marks, ci, started, offer, toggle, playFrom, next, prev, speed, seekTo, playNewer, close, inline, dock, showing };
  return (
    <Ctx.Provider value={np}>
      {children}
      {/* Not voiced yet: don't fetch on load, or every page view would voice it. Play voices it (a few seconds). */}
      {src ? <audio ref={a} src={src} preload={take?.lazy ? "none" : "metadata"} /> : null}
      {showing && dockN === 0 ? <div className="np" role="region" aria-label="Your brief is playing"><NowPlayingRow np={np} /></div> : null}
    </Ctx.Provider>
  );
}

const PlayIcon = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M8 5v14l11-7z" fill="currentColor" /></svg>;
const PauseIcon = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>;
const NextIcon = () => <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden><path d="M6 5v14l9-7z" fill="currentColor" /><rect x="16" y="5" width="2.5" height="14" rx="1" fill="currentColor" /></svg>;
const XIcon = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>;

/**
 * The brief, still playing, once you've left it: play/pause, the part playing, next part, and × to stop.
 * Tapping the words takes you back to the brief. It floats as its own quiet bar at the bottom of the page,
 * or, on pages with the bottom dock (Step away · Ask · Triage), sits as the dock's top row so there's
 * one bar (Paper "Brief keeps playing (Dec 15)", B and D).
 */
export function NowPlayingRow({ np }: { np: NP }) {
  const { take, playing, t, d, marks, ci } = np;
  const cur = ci >= 0 ? marks[ci] : null;
  const known = Number.isFinite(d) && d > 0;
  const pct = known ? Math.min(100, (t / d) * 100) : 0;
  const left = known ? fmt(Math.max(0, d - t)) : "";
  return (
    <div className="np-row">
      <button type="button" className="np-orb" onClick={np.toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? <PauseIcon /> : <PlayIcon />}</button>
      <Link href="/brief" className="np-txt" title="Back to the brief">
        <span className="np-ttl">{cur ? cur.title : "Your brief"}</span>
        <span className="np-sub">
          {cur ? <>Part {ci + 1} of {marks.length}</> : <>Brief{take?.madeAt ? ` · ${take.madeAt}` : ""}</>}
          {left ? <> · {left} left</> : null}
          {!playing ? <> · Paused</> : null}
        </span>
      </Link>
      {marks.length ? <button type="button" className="np-btn" onClick={np.next} disabled={ci >= marks.length - 1} aria-label="Next part"><NextIcon /></button> : null}
      <button type="button" className="np-btn" onClick={np.close} aria-label="Stop the brief"><XIcon /></button>
      <span className="np-bar" aria-hidden><i style={{ width: `${pct}%` }} /></span>
    </div>
  );
}

/** For a page's bottom dock: registers it, and gives back the row to show on top of the dock while the brief plays. */
export function useDockPlaying() {
  const np = useNowPlaying();
  const dock = np?.dock;
  useEffect(() => { if (!dock) return; dock(true); return () => dock(false); }, [dock]);
  return np && np.showing ? <NowPlayingRow np={np} /> : null;
}
