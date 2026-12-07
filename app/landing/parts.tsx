"use client";

import { useEffect, useRef, useState } from "react";

const WAITING = [
  { who: "Maya", what: "Left comments on the Q1 plan" },
  { who: "Linear", what: "4 issues moved to review" },
  { who: "Stripe", what: "Weekly payout sent" },
];

/** The guard screen from the app, with hold to peek: the ring fills, Brief Me says why it's quiet, keep holding for titles, let go to go back. */
export function Peek() {
  const [stage, setStage] = useState<0 | 1 | 2 | 3>(0); // 0 idle, 1 filling, 2 verdict, 3 titles
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clear = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  const start = () => {
    clear();
    setStage(1);
    timers.current.push(setTimeout(() => setStage(2), 900));
    timers.current.push(setTimeout(() => setStage(3), 2600));
  };
  const stop = () => {
    clear();
    setStage(0);
  };
  useEffect(() => clear, []);

  return (
    <div className={`lp-guard s${stage}`}>
      <div className="lp-guard-top">
        <span className="lp-dot" />
        Focusing until 3:00 PM
      </div>
      <div className="lp-guard-mid">
        <div className="lp-guard-big">{stage >= 2 ? "Nothing needs you." : "Deep work."}</div>
        <p className="lp-guard-sub">
          {stage >= 2
            ? "I'm confident it can all wait until 3:00. Nothing is marked seen."
            : "Brief Me is keeping watch. You'll hear from me if it can't wait."}
        </p>
        <ul className="lp-peek-list" aria-hidden={stage < 3}>
          {WAITING.map((w) => (
            <li key={w.who}>
              <b>{w.who}</b>
              <span>{w.what}</span>
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="lp-hold"
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) start();
        }}
        onKeyUp={stop}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Hold to peek"
      >
        <svg viewBox="0 0 64 64" aria-hidden>
          <circle cx="32" cy="32" r="29" className="lp-ring-bg" />
          <circle cx="32" cy="32" r="29" className="lp-ring" />
        </svg>
        <span>{stage === 0 ? "Hold to peek" : stage === 3 ? "Let go to go back" : "Keep holding"}</span>
      </button>
    </div>
  );
}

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
