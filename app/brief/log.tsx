"use client";

import Link from "next/link";
import { useState } from "react";

export type LogEntry = { id: string; kind: string; when: string; date: string; dur: string; items: number; code: string; headline: string | null };

/** The briefing log: every saved version of your brief, newest first, searchable. Rarely needed, always there. */
export function BriefLog({ entries }: { entries: LogEntry[] }) {
  const [q, setQ] = useState("");
  const s = q.trim().toLowerCase();
  const shown = s ? entries.filter((e) => [e.kind, e.date, e.when, e.code, e.headline ?? ""].some((v) => v.toLowerCase().includes(s))) : entries;
  return (
    <div className="blog">
      <div className="blog-search"><span aria-hidden>⌕</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search briefings" aria-label="Search briefings" /></div>
      {shown.length ? (
        <ul>
          {shown.map((e) => (
            <li key={e.id}>
              <Link href={`/brief?v=${e.id}`}>
                <span className="k">{e.kind}</span>
                <span className="d">{e.date} · {e.when}</span>
                <span className="m">{e.dur} · {e.items} item{e.items === 1 ? "" : "s"} · #{e.code}</span>
                <span className="chev" aria-hidden>›</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="hint">No briefings match “{q}”.</p>}
    </div>
  );
}
