"use client";

import { useEffect, useState } from "react";
import { Logo } from "./icons";

export function Waitlist({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setState("busy");
    try {
      const r = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, from: id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Something went wrong. Try again in a minute.");
      setState("done");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Something went wrong.");
      setState("error");
    }
  }
  if (state === "done")
    return <p className="lp-done">You&apos;re on the list. I&apos;ll email you when there&apos;s room.</p>;
  return (
    <form className="lp-form" onSubmit={submit}>
      <label htmlFor={`wl-${id}`} className="lp-sr">Email</label>
      <input id={`wl-${id}`} name="email" type="email" required placeholder="you@work.com" autoComplete="email" />
      <button type="submit" disabled={state === "busy"}>{state === "busy" ? "Joining…" : "Join the waitlist"}</button>
      {state === "error" ? <p className="lp-err" role="alert">{msg}</p> : null}
    </form>
  );
}

/* ---------- Hero: Brief Me reading each message as it comes in ---------- */

type Kind = "out" | "brief" | "now";
const INCOMING: { src: string; who: string; what: string; verdict: string; kind: Kind }[] = [
  { src: "Notion", who: "Sam", what: "Edited the roadmap page", verdict: "Kept out", kind: "out" },
  { src: "GitHub", who: "GitHub", what: "PR #41: all checks passed", verdict: "4:30 brief", kind: "brief" },
  { src: "Gmail", who: "Figma", what: "Your invoice for December", verdict: "Filed", kind: "out" },
  { src: "Slack", who: "#random", what: "lunch?", verdict: "Kept out", kind: "out" },
  { src: "Gmail", who: "Uber", what: "Your Tuesday receipt", verdict: "Filed", kind: "out" },
  { src: "Slack", who: "Maya", what: "can you look at this when you get a sec", verdict: "4:30 brief", kind: "brief" },
  { src: "Linear", who: "Linear", what: "4 issues moved to In review", verdict: "Kept out", kind: "out" },
  { src: "Gmail", who: "The Download", what: "AI agents edition", verdict: "Filed", kind: "out" },
  { src: "Claude", who: "Claude Code", what: "Finished: fix sign-in redirect", verdict: "4:30 brief", kind: "brief" },
  { src: "Google Calendar", who: "Dana", what: "Moved Thursday sync to 3:30", verdict: "4:30 brief", kind: "brief" },
  { src: "Gmail", who: "Acme Legal", what: "Renewal: signature needed by 3 PM", verdict: "Needs you", kind: "now" },
];
const N = INCOMING.length;
const FIRST = 6; // the first 3 are already sorted when the loop starts
const LAST = N * 2 + 5; // 2 steps per message, then hold on the alert

function useSteps(last: number, ms: number, first = 0) {
  const [step, setStep] = useState(last);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setStep(first);
    const t = setInterval(() => setStep((s) => (s >= last ? first : s + 1)), ms);
    return () => clearInterval(t);
  }, [last, ms, first]);
  return step;
}

export function Scanner() {
  const step = useSteps(LAST, 1100, FIRST);
  const shown = Math.min(N, Math.ceil(step / 2) || 0);
  const judged = Math.min(N, Math.floor(step / 2));
  const alert = judged === N;
  const rows = INCOMING.slice(0, Math.max(shown, 0)).map((m, i) => ({ ...m, i })).reverse().slice(0, 6);
  return (
    <div className="lp-scan" aria-hidden>
      <div className="lp-scan-h">
        <span><i className="lp-live" />Watching</span>
        <span>{203 + shown} read today</span>
      </div>
      <ul className="lp-scan-list">
        {rows.map((m) => {
          const done = m.i < judged;
          return (
            <li key={m.i} className={`${done ? m.kind : "reading"}${m.i === shown - 1 ? " fresh" : ""}`}>
              <i><Logo name={m.src} /></i>
              <b>{m.who}</b>
              <span>{m.what}</span>
              <em>{done ? m.verdict : "Reading…"}</em>
            </li>
          );
        })}
      </ul>
      <div className="lp-scan-quiet" style={{ opacity: alert ? 0 : 1 }}>Nothing needs you right now. Next brief at 4:30.</div>
      <div className={`lp-hit${alert ? " on" : ""}`}>
        <div className="lp-hit-tag">Needs you now</div>
        <p>Acme&apos;s renewal: legal needs your signature by 3 PM, or the $84k contract lapses.</p>
        <small>Why now: it&apos;s due in 40 minutes, and you told me renewals come first.</small>
      </div>
    </div>
  );
}

/* ---------- The live brief ---------- */

export function LiveBrief() {
  const step = useSteps(12, 1600);
  const handled = 198 + step;
  const min = 29 + step;
  return (
    <div className="lp-brief" aria-hidden>
      <div className="lp-brief-h">
        <b>Your brief</b>
        <span><i className="lp-live" />Updated 2:{String(min).padStart(2, "0")} PM</span>
      </div>
      <div className="lp-brief-sec now">
        <div className="lp-brief-k">Needs you · 1</div>
        <div className="lp-brief-item">
          <p>Sign Acme&apos;s renewal before 3 PM</p>
          <small>Due in 40 minutes. You said renewals come first.</small>
        </div>
      </div>
      <div className="lp-brief-sec">
        <div className="lp-brief-k">For 4:30 · 3</div>
        <div className="lp-brief-item"><p>Maya wants your eyes on the Q1 plan</p><small>Reply drafted</small></div>
        <div className="lp-brief-item"><p>Dana moved Thursday&apos;s sync to 3:30</p></div>
        <div className="lp-brief-item"><p>Claude Code fixed the sign-in redirect</p><small>Ready for review</small></div>
      </div>
      <div className="lp-brief-sec quiet">
        <div className="lp-brief-k">Handled · <span key={handled} className="lp-tickup">{handled}</span></div>
        <p className="lp-brief-q">Newsletters, receipts and status updates, filed with a label.</p>
      </div>
      <div className="lp-brief-play">
        <span className="lp-play"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>
        Listen · 3 min
      </div>
    </div>
  );
}
