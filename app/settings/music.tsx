"use client";

import { useState, useTransition } from "react";
import { musicAuto, musicDisconnect, musicSet } from "../actions";
import { MusicPicker } from "../musicpick";
import type { Choice } from "@/lib/spotify";

/** Settings > Music in modes: one line per mode with the current pick; Change opens the picker in place. */
export function MusicSettings({ focus, away, recent, auto }: { focus: Choice | null; away: Choice | null; recent: Choice[]; auto: boolean }) {
  const [on, setOn] = useState(auto);
  const [cur, setCur] = useState({ focus, away });
  const [open, setOpen] = useState<"focus" | "away" | null>(null);
  const [, start] = useTransition();
  const save = (k: "focus" | "away", c: Choice | null) => {
    setCur((x) => ({ ...x, [k]: c }));
    setOpen(null);
    start(() => musicSet(k, c));
  };
  return (
    <div className="ms">
      <p className="fine">Shows on the mode screen, one tap to play. Pauses when the mode ends. Needs Spotify Premium, with Spotify open on one of your devices.</p>
      {(["focus", "away"] as const).map((k) => {
        const c = cur[k];
        return (
          <div className="ms-mode" key={k}>
            <div className="ms-line">
              <span className="ms-l">{k === "focus" ? "Focus" : "Away"}</span>
              {c?.img ? <img src={c.img} alt="" width={32} height={32} /> : c ? <span className="mp-art sm" aria-hidden /> : null}
              <span className="ms-v">{c ? c.name : "No music"}</span>
              <button type="button" className="btn sm" onClick={() => setOpen(open === k ? null : k)}>{open === k ? "Close" : c ? "Change" : "Choose"}</button>
            </div>
            {open === k ? <MusicPicker mode={k} current={c} recent={recent} onPick={(x) => save(k, x)} onNone={() => save(k, null)} /> : null}
          </div>
        );
      })}
      <label className="ms-auto"><input type="checkbox" checked={on} onChange={(e) => { const v = e.target.checked; setOn(v); start(() => musicAuto(v)); }} /> Start playing by itself when the mode starts</label>
      <form action={musicDisconnect}><button type="submit" className="fp-link ms-off">Disconnect Spotify</button></form>
    </div>
  );
}
