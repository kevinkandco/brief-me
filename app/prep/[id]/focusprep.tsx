"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Scene } from "../../scene";
import { useNow } from "../../live";
import { PrepListen, clock, listenMin } from "../../prep";
import { focusUntilCall } from "../../actions";
import type { Prep } from "@/lib/prep";

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
};

/** Focus switched to prep for a call (Pa13 K): the focus look, counting down to the call, with what to bring up. */
export function FocusPrep({ p, lead }: { p: Prep; lead: number }) {
  const now = useNow();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [, setPlaying] = useState(false);
  const left = new Date(p.start_at).getTime() - now;
  const b = p.brief;
  // With the Clarify-style prep: how to open and what to bring; older preps: the bring-up lines.
  const bring = (b.open_with || b.bring ? [b.open_with, b.bring ? `Bring ${b.bring.replace(/^bring:?\s*/i, "")}` : null].filter((x): x is string => !!x)
    : [...(b.bring_up ?? []).map((x) => x.text), ...(b.mine ?? [])]).slice(0, 3);
  const heads = [...(b.heads_up ?? []).map((x) => x.text), ...(b.people ?? []).filter((x) => x.heads_up).map((x) => `${x.name.split(/\s+/)[0]}: ${x.heads_up}`)].slice(0, 1);
  return (
    <div className="guard m-focus">
      <Scene mode="focus" />
      <div className="g-veil" />
      <div className="g-in">
        <div className="g-timer g-tf t-focus"><span>Prep · call at {clock(p.start_at)}</span><b>{left > 0 ? fmt(left) : "Now"}</b></div>
        <h1 className="g-ttl">{p.title}</h1>
        {b.about ? <p className="g-sub">{b.about.split(/(?<=[.!?])\s/)[0]}</p> : null}
        {bring.length || heads.length ? (
          <ul className="gp-lines">
            {bring.map((t, i) => <li key={i}><span>→</span><span>{t}</span></li>)}
            {heads.map((t, i) => <li key={`h${i}`} className="warn"><span>!</span><span>{t}</span></li>)}
          </ul>
        ) : null}
        <div className="gp-acts">
          {!p.nothing_new ? <PrepListen id={p.id} minutes={listenMin(p)} onLine={setPlaying} /> : null}
          {p.join_url ? <a className="gp-btn join" href={p.join_url} target="_blank" rel="noreferrer">Join at {clock(p.start_at)}</a> : null}
          {left > 60_000 ? (
            <button type="button" className="gp-btn" disabled={busy} onClick={() => start(async () => { await focusUntilCall(p.start_at); router.push("/"); })}>Back to focus</button>
          ) : null}
          <Link className="gp-btn" href={`/prep/${p.id}`}>Full prep</Link>
        </div>
        <p className="gp-set">Switches to prep {lead} min before any call with prep. <Link href="/settings#prep">Change in Settings ›</Link></p>
      </div>
    </div>
  );
}
