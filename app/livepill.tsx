"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export type PastBrief = { id: string; kind: string; when: string; dur: string };

/**
 * The Live pill. Tapping it says whether Brief Me is current (last and next check) and lists the last few
 * briefs. The brief is always live, so earlier versions sit here instead of in a tab
 * (Paper: "Brief, decluttered top (Dec 9)", B).
 */
export function LivePill({ label, last, next, late, briefs }: { label: string; last: string | null; next: string; late: boolean; briefs: PastBrief[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="livepill" ref={ref}>
      <button type="button" className={`status is-live${open ? " open" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"><i />{label}</button>
      {open ? (
        <div className="lp-pop" role="dialog" aria-label="Brief status">
          <div className="lp-head">
            <b>{late ? "Catching up" : "Up to date"}</b>
            <p>{late ? `The last check ran at ${last}. The next one is due at ${next}.` : `Watching for what needs you.${last ? ` Last check ${last},` : ""} next at ${next}.`}</p>
          </div>
          {briefs.length ? (
            <>
              <div className="lp-lab">Earlier briefs</div>
              <ul>
                {briefs.map((b) => (
                  <li key={b.id}><Link href={`/brief?v=${b.id}`} onClick={() => setOpen(false)}><span>{b.kind}</span><span className="m">{b.when} · {b.dur}</span></Link></li>
                ))}
              </ul>
              <Link className="lp-all" href="/brief?log" onClick={() => setOpen(false)}>All earlier briefs ›</Link>
            </>
          ) : null}
          <Link className="lp-away" href="/away" onClick={() => setOpen(false)}>Step away ›</Link>
        </div>
      ) : null}
    </div>
  );
}
