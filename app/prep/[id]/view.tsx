"use client";
import { useState } from "react";
import { AskPrep, PrepBody, PrepListen, clock, listenMin, prepState } from "../../prep";
import type { Prep } from "@/lib/prep";

/** The phone prep page (Pa13 D): same sections as the panel, Listen and Join stay at the bottom. */
export function PrepPage({ p: initial }: { p: Prep }) {
  const [p, setP] = useState(initial);
  const st = prepState(p);
  const m = p.end_at ? Math.round((new Date(p.end_at).getTime() - new Date(p.start_at).getTime()) / 60_000) : null;
  return (
    <div className="pp-pg">
      <header className="ip-head">
        <p className={`ip-eye${st === "ready" ? " green" : ""}`}>Meeting prep · {st === "started" ? `Started ${clock(p.start_at)}` : st === "nothing" ? "Nothing new" : `Ready ${clock(p.built_at)}`}</p>
        <h1 className="ip-title">{p.title}</h1>
        <p className="ip-lede">{[`${clock(p.start_at)}${m ? ` · ${m} min` : ""}`, p.brief.people?.length ? `${p.brief.people.length + 1} people` : null, p.brief.notes_by ? `${p.brief.notes_by} takes notes` : null].filter(Boolean).join(" · ")}</p>
      </header>
      <PrepBody p={p} />
      {!p.nothing_new ? <AskPrep id={p.id} onPrep={setP} /> : null}
      {!p.nothing_new || p.join_url ? (
        <div className="pp-sticky">
          {!p.nothing_new ? <PrepListen id={p.id} minutes={listenMin(p)} /> : null}
          {p.join_url && st !== "started" ? <a className="pp-join" href={p.join_url} target="_blank" rel="noreferrer">Join</a> : null}
        </div>
      ) : null}
    </div>
  );
}
