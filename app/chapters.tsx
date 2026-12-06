"use client";

import { useEffect, useState } from "react";

export type Section = { id: string; label: string; n?: number; audio: string[] };

/**
 * "In this brief": one quiet row of chapters. Tapping one scrolls to that part of the brief and, if the
 * audio is playing (or paused partway), jumps the player to the matching spoken chapter. The chapter
 * being read is highlighted. Talks to the player through window events so either can stand alone.
 */
export function Chapters({ sections }: { sections: Section[] }) {
  const [on, setOn] = useState<string | null>(null);
  useEffect(() => {
    const f = (e: Event) => setOn((e as CustomEvent<string | null>).detail);
    window.addEventListener("brief:chapter", f);
    return () => window.removeEventListener("brief:chapter", f);
  }, []);
  if (sections.length < 2) return null;
  const go = (s: Section) => {
    document.getElementById(`ch-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.dispatchEvent(new CustomEvent("brief:seek", { detail: s.audio }));
  };
  return (
    <nav className="chapters" aria-label="Chapters in this brief">
      {sections.map((s) => (
        <button key={s.id} type="button" className={on && s.audio.includes(on) ? "on" : ""} onClick={() => go(s)}>
          {s.label}{s.n ? <span className="n">{s.n}</span> : null}
        </button>
      ))}
    </nav>
  );
}
