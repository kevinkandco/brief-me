"use client";

import { useState, useTransition } from "react";
import { gradeBlindCall } from "./actions";
import type { BlindPair, Call } from "@/lib/firewall";

const LABEL: Record<Call, string> = {
  interrupt: "Interrupt now",
  dispatch: "An agent does it · you review at your next brief",
  next_meal: "Wait for your next brief",
  right_moment: "Hold it for a better moment",
  kept_out: "Keep it out",
};
const tz = "America/Los_Angeles";
const t = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
const when = (iso: string | null) => (iso ? ` · ${new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: tz })}` : "");

/** Blind grading (Paper: "B · Triage · Blind grade card"): which call was right, without knowing which system made it. */
export function BlindGrade({ first, total }: { first: BlindPair | null; total: number }) {
  const [pair, setPair] = useState<BlindPair | null>(first);
  const [reveal, setReveal] = useState<string | null>(null);
  const [n, setN] = useState(1);
  const [pending, start] = useTransition();
  if (!pair && !reveal) return null;

  const answer = (a: "a" | "b" | "both" | "neither" | "right" | "wrong") => {
    if (!pair) return;
    const cur = pair;
    start(async () => {
      const r = await gradeBlindCall(cur.run_id, cur.item_key, cur.a.system, a);
      setReveal(r.ok ? (r.same ? "We both made this call." : `${r.briefme === "a" ? "A" : "B"} was me. ${r.briefme === "a" ? "B" : "A"} was plain Claude.`) : "Saved.");
      setPair(r.next ?? null);
    });
  };
  const next = () => { setReveal(null); setN((x) => x + 1); };

  if (reveal) {
    return (
      <section className="blind" id="blind">
        <div className="b-eyebrow">Blind test</div>
        <p className="blind-reveal">{reveal}</p>
        {pair ? <button className="btn-line" onClick={next}>Next →</button> : <p className="sub">That&apos;s all for now. Your scorecard updates as you grade.</p>}
      </section>
    );
  }
  const p = pair!;
  const Side = ({ k, c }: { k: string; c: BlindPair["a"] }) => (
    <div className="blind-call">
      <span className="k">{k}</span>
      <div><div className="t">{LABEL[c.call]}{c.call === "right_moment" ? when(c.surface_at) : ""}</div>{c.reason ? <div className="r">{c.reason}</div> : null}</div>
    </div>
  );
  return (
    <section className="blind" id="blind">
      <div className="b-eyebrow">Blind test · {n} of {Math.max(total, n)}</div>
      <h2 className="blind-q">{p.same ? "Was this the right call?" : "Which call was right?"}</h2>
      <p className="sub">{p.same ? `Two systems saw this at ${t(p.at)} and made the same call.` : `Two systems saw the same thing at ${t(p.at)}. You don't know which is me.`}</p>
      <div className="blind-item">
        <div className="meta">{[p.item.source, p.item.from, p.item.at ? t(p.item.at) : null].filter(Boolean).join(" · ")}</div>
        <div className="t">{p.item.title}</div>
        {p.item.summary ? <div className="s">{p.item.summary}</div> : null}
      </div>
      {p.same ? <Side k="✓" c={p.a} /> : <><Side k="A" c={p.a} /><Side k="B" c={p.b} /></>}
      <div className="blind-btns">
        {p.same ? (
          <div className="row"><button className="solid" disabled={pending} onClick={() => answer("right")}>Right call</button><button className="solid" disabled={pending} onClick={() => answer("wrong")}>Wrong call</button></div>
        ) : (
          <>
            <div className="row"><button className="solid" disabled={pending} onClick={() => answer("a")}>A was right</button><button className="solid" disabled={pending} onClick={() => answer("b")}>B was right</button></div>
            <div className="row"><button disabled={pending} onClick={() => answer("both")}>Both fine</button><button disabled={pending} onClick={() => answer("neither")}>Neither</button></div>
          </>
        )}
      </div>
    </section>
  );
}
