"use client";

import { useEffect, useRef, useState } from "react";

import { fmt, useNowPlaying, type Mark } from "./nowplaying";

const PlayIcon = ({ fill }: { fill: string }) => <svg width="10" height="10" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill={fill} /></svg>;
const PauseIcon = () => <svg width="10" height="10" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" fill="#fff" /><rect x="14" y="5" width="4" height="14" rx="1" fill="#fff" /></svg>;
const SkipIcon = ({ back }: { back?: boolean }) => (
  <svg width="12" height="12" viewBox="0 0 24 24" style={back ? { transform: "scaleX(-1)" } : undefined}><path d="M6 5v14l9-7z" fill="currentColor" /><rect x="16" y="5" width="2.5" height="14" rx="1" fill="currentColor" /></svg>
);

export type { Mark };

/**
 * Minimal brief player after the Lite design. Chapters work like a podcast or audiobook: the track is
 * split into chapter segments, previous/next skip between chapters (also from the lock screen and
 * headphones, via Media Session), and a chapter list lets you start from any one.
 *
 * The audio itself lives in AudioHost (app/nowplaying.tsx) in the root layout, so it keeps playing when
 * you leave the brief; this is the brief's own view of it.
 */
export function Player(props: { madeAt: string; src: string | null; chapters?: Mark[]; lazy?: boolean; pill?: boolean }) {
  const np = useNowPlaying();
  const chapKey = JSON.stringify(props.chapters ?? []);
  useEffect(() => {
    np?.offer({ madeAt: props.madeAt, src: props.src, chapters: props.chapters ?? [], lazy: props.lazy });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.src, props.madeAt, props.lazy, chapKey]);
  const inline = np?.inline;
  useEffect(() => { if (!inline) return; inline(true); return () => inline(false); }, [inline]);

  const [open, setOpen] = useState(false);
  const chapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (chapRef.current && !chapRef.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (!np) return null;
  // Until the host has picked up this page's recording (the first paint), show the page's own.
  const take = np.take ?? { madeAt: props.madeAt, src: props.src, chapters: props.chapters ?? [] };
  const { madeAt, src } = take;
  const { playing, t, d, rate, marks, ci, started, ended, waiting, toggle, playFrom, next, prev, speed, playNewer } = np;
  const known = Number.isFinite(d) && d > 0;
  const cur = ci >= 0 ? marks[ci] : null;
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    np.seekTo((e.clientX - r.left) / r.width);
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

  const chapList = (
    <ol className="chaplist">
      {marks.map((c, i) => (
        <li key={c.key + i}>
          <button type="button" className={started && i === ci ? "on" : ""} onClick={() => { playFrom(c.s); setOpen(false); }}>
            <span className="num">{i + 1}</span>
            <span className="ttl">{c.title}</span>
            <span className="at">{fmt(c.s)}</span>
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <div className={props.pill ? "player pilled" : "player"}>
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
          props.pill ? (
            // One pill: Listen, the length, and the parts, which open the chapter list (Paper "Brief, decluttered top", A).
            <div className="lpill" ref={marks.length ? chapRef : undefined}>
              <button type="button" className="lp-play" onClick={toggle}>
                <span className="orb solid"><PlayIcon fill="#fff" /></span>
                <span className="lbl">Listen</span>
                {len ? <span className="mono">{len}</span> : null}
              </button>
              {marks.length ? (
                <button type="button" className="lp-parts" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                  {marks.length} parts
                  <svg className="caret" width="9" height="9" viewBox="0 0 24 24" style={open ? { transform: "rotate(180deg)" } : undefined}><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              ) : null}
              {open && marks.length ? chapList : null}
            </div>
          ) : (
          <button type="button" className="strip" onClick={toggle}>
            <span className="orb"><PlayIcon fill="var(--green)" /></span>
            <span className="mono">Play briefing{len ? ` · ${len}` : ""}</span>
          </button>
          )
        )
      ) : null}
      {src && marks.length && (started || !props.pill) ? (
        <div className="chapterbar" ref={chapRef}>
          <button type="button" className="mono chapnow" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {started && cur ? <>Chapter {ci + 1} of {marks.length} · <b>{cur.title}</b></> : <>{marks.length} chapters</>}
            <svg className="caret" width="9" height="9" viewBox="0 0 24 24" style={open ? { transform: "rotate(180deg)" } : undefined}><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          {open ? chapList : null}
        </div>
      ) : null}
      {waiting?.src ? (
        <p className="newer">
          {ended ? "That was your " + madeAt + " brief. It has been updated since." : "Your brief was updated while you listened."}
          {" "}<button type="button" className="link" onClick={playNewer}>{ended ? "Play the new one" : "Switch to it"}</button>
        </p>
      ) : null}
    </div>
  );
}
