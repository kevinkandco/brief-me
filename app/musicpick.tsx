"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { musicAlbums, musicLists, musicSearch } from "./actions";
import { kindOf, type Kind } from "@/lib/musickind";
import type { Choice } from "@/lib/spotify";

// Playlist names that usually mean calm, wordless or low-key music. A hint, not a judgment: everything else is still one scroll away.
const HINT: Record<string, RegExp> = {
  focus: /focus|deep|study|concentrat|instrumental|ambient|piano|classical|jazz|lo-?fi|chill|calm|acoustic|brain|minimal|soundtrack|score/i,
  reading: /read|book|instrumental|ambient|piano|classical|jazz|lo-?fi|calm|acoustic|quiet|soft|minimal|soundtrack|score/i,
  away: /chill|calm|acoustic|jazz|dinner|evening|sleep|relax|autumn|vibes|sunday|slow|soft|mellow/i,
};

const GOOD: Record<string, string> = { focus: "focus", reading: "reading" };

function Row({ c, on, pick }: { c: Choice; on: boolean; pick: (c: Choice) => void }) {
  // Everything in the list is the same kind, so only say whose it is.
  const sub = [c.sub?.replace(/^(Playlist|Album)( · )?/, ""), c.count ? `${c.count} song${c.count === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`mp-row${on ? " on" : ""}`} onClick={() => pick(c)}>
      {c.img ? <img src={c.img} alt="" width={40} height={40} loading="lazy" /> : <span className="mp-art" aria-hidden />}
      <span className="mp-txt"><b>{c.name}</b>{sub ? <small>{sub}</small> : null}</span>
      {on ? <i aria-label="Selected">✓</i> : null}
    </button>
  );
}

const WORDS: Record<Kind, { mine: string; all: string; none: string }> = {
  playlist: { mine: "Your playlists", all: "All your playlists", none: "No playlists yet. Search Spotify above." },
  album: { mine: "Your albums", all: "Albums you’ve saved, newest first", none: "No saved albums yet. Search Spotify above." },
};

/** Find music, playlists or albums: recent picks, your own, then Spotify search as you type. Opens on the kind you have now. */
export function MusicPicker({ mode, current, recent = [], onPick, onNone, noneLabel = "No music" }: {
  mode: string; current: Choice | null; recent?: Choice[];
  onPick: (c: Choice) => void; onNone: () => void; noneLabel?: string;
}) {
  const [kind, setKind] = useState<Kind>(kindOf(current));
  // Undefined = still loading. Null albums = Spotify has to be connected again to see them.
  const [lists, setLists] = useState<Choice[]>();
  const [albums, setAlbums] = useState<Choice[] | null>();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Choice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const asked = useRef<Partial<Record<Kind, boolean>>>({});

  useEffect(() => {
    if (asked.current[kind]) return;
    asked.current[kind] = true;
    if (kind === "album") void musicAlbums().then(setAlbums).catch(() => setAlbums([]));
    else void musicLists().then(setLists).catch(() => setLists([]));
  }, [kind]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const t = q.trim();
    setFound(null);
    if (t.length < 2) { setBusy(false); return; }
    let live = true;
    setBusy(true);
    const id = setTimeout(() => { void musicSearch(t, kind).catch(() => []).then((r) => { if (live) { setFound(r); setBusy(false); } }); }, 350);
    return () => { live = false; clearTimeout(id); };
  }, [q, kind]);

  const w = WORDS[kind];
  const mineAll = kind === "album" ? albums : lists;
  const reconnect = mineAll === null;
  const all = useMemo(() => mineAll ?? [], [mineAll]);
  const t = q.trim().toLowerCase();
  const mine = t ? all.filter((c) => `${c.name} ${kind === "album" ? c.sub ?? "" : ""}`.toLowerCase().includes(t)) : all;
  const hint = useMemo(() => (kind === "playlist" && HINT[mode] ? all.filter((c) => HINT[mode].test(c.name)).slice(0, 4) : []), [all, mode, kind]);
  const seen = new Set<string>();
  const uniq = (xs: Choice[]) => xs.filter((c) => (seen.has(c.uri) ? false : (seen.add(c.uri), true)));
  // Saved albums are already newest first, so Recent only adds the ones you picked from a search.
  const past = [...(current ? [current] : []), ...recent].filter((c) => kindOf(c) === kind && !(kind === "album" && all.some((a) => a.uri === c.uri)));
  const rec = t || (kind === "album" && mineAll === undefined) ? [] : uniq(kind === "album" ? past : recent.filter((c) => kindOf(c) === kind)).slice(0, 3);
  const sugg = t ? [] : uniq(hint);
  const rest = uniq(mine);
  const web = found ? found.filter((c) => !seen.has(c.uri)) : [];
  const row = (c: Choice) => <Row key={c.uri} c={c} on={current?.uri === c.uri} pick={onPick} />;

  return (
    <div className="mp">
      <div className="mp-search">
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={reconnect ? "Search albums on Spotify" : `Search your ${kind}s and Spotify`} aria-label={`Search ${kind}s`} />
        {q ? <button type="button" className="mp-x" onClick={() => setQ("")} aria-label="Clear">×</button> : null}
      </div>
      <div className="mp-kind" role="group" aria-label="Kind of music">
        {(["playlist", "album"] as const).map((k) => <button key={k} type="button" className="mp-k" aria-pressed={kind === k} onClick={() => setKind(k)}>{k === "album" ? "Albums" : "Playlists"}</button>)}
      </div>
      <div className="mp-list">
        {rec.length ? (<><div className="mp-h">Recent</div>{rec.map(row)}</>) : null}
        {sugg.length ? (<><div className="mp-h">From your playlists, good for {GOOD[mode] ?? "downtime"}</div>{sugg.map(row)}</>) : null}
        {mineAll === undefined ? <div className="mp-h">Loading your {kind}s…</div>
          : reconnect ? (t ? null : <div className="mp-re"><span>See your saved albums here too.</span><a className="mp-rb" href={`/api/spotify/connect?next=${encodeURIComponent(typeof window === "undefined" ? "/settings" : window.location.pathname)}`}>Reconnect</a></div>)
          : rest.length ? (<><div className="mp-h">{t ? w.mine : w.all}</div>{rest.map(row)}</>)
          : t || rec.length || sugg.length ? null : <div className="mp-h">{w.none}</div>}
        {t.length >= 2 ? (<><div className="mp-h">On Spotify{busy ? " …" : ""}</div>{web.map(row)}{!busy && found && !web.length ? <div className="mp-empty">{rest.length ? "Nothing more" : `No ${kind}s`} found for “{q.trim()}”.</div> : null}</>) : null}
      </div>
      <button type="button" className="mp-none" onClick={onNone}>{noneLabel}</button>
    </div>
  );
}
