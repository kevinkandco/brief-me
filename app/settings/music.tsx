"use client";

import { useState, useTransition } from "react";
import { musicAuto, musicDisconnect, musicSet } from "../actions";
import { MusicPicker } from "../musicpick";
import type { Choice, MusicKey } from "@/lib/spotify";

const LABEL: Record<MusicKey, string> = { focus: "Focus", away: "Away", reading: "Reading", triage: "Triage" };
const NONE: Record<MusicKey, string> = { focus: "No music", away: "No music", reading: "Same as Focus or Away", triage: "Same as Focus" };

/** Settings > Music in modes: one line per mode with the current pick; Change opens the picker in place. */
export function MusicSettings({ focus, away, reading, triage, recent, auto }: { focus: Choice | null; away: Choice | null; reading: Choice | null; triage: Choice | null; recent: Choice[]; auto: boolean }) {
  const [on, setOn] = useState(auto);
  const [cur, setCur] = useState({ focus, away, reading, triage });
  const [open, setOpen] = useState<MusicKey | null>(null);
  const [, start] = useTransition();
  const save = (k: MusicKey, c: Choice | null) => {
    setCur((x) => ({ ...x, [k]: c }));
    setOpen(null);
    start(() => musicSet(k, c));
  };
  return (
    <div className="ms">
      <p className="fine">One tap to play. Pauses when you stop. Needs Spotify Premium, with Spotify open on one of your devices.</p>
      {(["focus", "away", "reading", "triage"] as const).map((k) => {
        const c = cur[k];
        return (
          <div className="ms-mode" key={k}>
            <div className="ms-line">
              <span className="ms-l">{LABEL[k]}</span>
              {c?.img ? <img src={c.img} alt="" width={36} height={36} /> : c ? <span className="mp-art sm" aria-hidden /> : null}
              <span className="ms-v">{c ? c.name : NONE[k]}{c?.sub ? <small>{c.sub}</small> : null}</span>
              <button type="button" className="btn sm" onClick={() => setOpen(open === k ? null : k)}>{open === k ? "Close" : c ? "Change" : "Choose"}</button>
            </div>
            {open === k ? <MusicPicker mode={k} current={c} recent={recent} onPick={(x) => save(k, x)} onNone={() => save(k, null)} noneLabel={NONE[k]} /> : null}
          </div>
        );
      })}
      <label className="ms-auto"><input type="checkbox" checked={on} onChange={(e) => { const v = e.target.checked; setOn(v); start(() => musicAuto(v)); }} /> Start playing by itself</label>
      <form action={musicDisconnect}><button type="submit" className="fp-link ms-off">Disconnect Spotify</button></form>
    </div>
  );
}
