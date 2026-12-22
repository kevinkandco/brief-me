"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { musicLists, musicSearch } from "./actions";
import type { Choice } from "@/lib/spotify";

// Playlist names that usually mean calm, wordless or low-key music. A hint, not a judgment: everything else is still one scroll away.
const HINT: Record<string, RegExp> = {
  focus: /focus|deep|study|concentrat|instrumental|ambient|piano|classical|jazz|lo-?fi|chill|calm|acoustic|brain|minimal|soundtrack|score/i,
  reading: /read|book|instrumental|ambient|piano|classical|jazz|lo-?fi|calm|acoustic|quiet|soft|minimal|soundtrack|score/i,
  away: /chill|calm|acoustic|jazz|dinner|evening|sleep|relax|autumn|vibes|sunday|slow|soft|mellow/i,
};

const GOOD: Record<string, string> = { focus: "focus", reading: "reading" };

function Row({ c, on, pick }: { c: Choice; on: boolean; pick: (c: Choice) => void }) {
  const sub = [c.sub, c.count ? `${c.count} songs` : null].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`mp-row${on ? " on" : ""}`} onClick={() => pick(c)}>
      {c.img ? <img src={c.img} alt="" width={40} height={40} loading="lazy" /> : <span className="mp-art" aria-hidden />}
      <span className="mp-txt"><b>{c.name}</b>{sub ? <small>{sub}</small> : null}</span>
      {on ? <i aria-label="Selected">✓</i> : null}
    </button>
  );
}

/** Find music: suggestions from your own playlists, recent picks, all your playlists, then Spotify search as you type. */
export function MusicPicker({ mode, current, recent = [], playlists: given, onPick, onNone, noneLabel = "No music" }: {
  mode: string; current: Choice | null; recent?: Choice[]; playlists?: Choice[];
  onPick: (c: Choice) => void; onNone: () => void; noneLabel?: string;
}) {
  const [lists, setLists] = useState<Choice[] | null>(given ?? null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Choice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (!given) void musicLists().then(setLists).catch(() => setLists([])); }, [given]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setFound(null); return; }
    setBusy(true);
    const id = setTimeout(() => { void musicSearch(t).then((r) => { setFound(r); setBusy(false); }).catch(() => setBusy(false)); }, 350);
    return () => clearTimeout(id);
  }, [q]);

  const all = lists ?? [];
  const t = q.trim().toLowerCase();
  const mine = t ? all.filter((c) => c.name.toLowerCase().includes(t)) : all;
  const hint = useMemo(() => (HINT[mode] ? all.filter((c) => HINT[mode].test(c.name)).slice(0, 4) : []), [all, mode]);
  const seen = new Set<string>();
  const uniq = (xs: Choice[]) => xs.filter((c) => (seen.has(c.uri) ? false : (seen.add(c.uri), true)));
  const rec = t ? [] : uniq(recent.slice(0, 3));
  const sugg = t ? [] : uniq(hint);
  const rest = uniq(mine);
  const web = found ? found.filter((c) => !seen.has(c.uri)) : [];
  const row = (c: Choice) => <Row key={c.uri} c={c} on={current?.uri === c.uri} pick={onPick} />;

  return (
    <div className="mp">
      <div className="mp-search">
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your playlists and Spotify" aria-label="Search music" />
        {q ? <button type="button" className="mp-x" onClick={() => setQ("")} aria-label="Clear">×</button> : null}
      </div>
      <div className="mp-list">
        {rec.length ? (<><div className="mp-h">Recent</div>{rec.map(row)}</>) : null}
        {sugg.length ? (<><div className="mp-h">From your playlists, good for {GOOD[mode] ?? "downtime"}</div>{sugg.map(row)}</>) : null}
        {lists === null ? <div className="mp-h">Loading your playlists…</div>
          : rest.length ? (<><div className="mp-h">{t ? "Your playlists" : "All your playlists"}</div>{rest.map(row)}</>)
          : t ? null : <div className="mp-h">No playlists yet. Search Spotify above.</div>}
        {t.length >= 2 ? (<><div className="mp-h">On Spotify{busy ? " …" : ""}</div>{web.map(row)}{!busy && found && !web.length ? <div className="mp-empty">Nothing found for “{q.trim()}”.</div> : null}</>) : null}
      </div>
      <button type="button" className="mp-none" onClick={onNone}>{noneLabel}</button>
    </div>
  );
}
