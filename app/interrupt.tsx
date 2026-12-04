"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { gradeInterrupt } from "./actions";

export type InterruptEv = { id: string; type: string; summary: string; reason: string | null; when: string; grade: "right" | "wrong" | null };

const WHY = [
  { k: "Could have waited for my next brief", lesson: (s: string) => `Could wait for the next brief, don't interrupt: ${s}` },
  { k: "Not important to me", lesson: (s: string) => `Not important enough to interrupt: ${s}` },
  { k: "I already knew", lesson: (s: string) => `Don't interrupt for things I already know about: ${s}` },
  { k: "Wrong time", lesson: (s: string) => `Right item, wrong time to interrupt: ${s}` },
];

/** The card Kevin lands on when his phone buzzed: why it broke through, and was it worth it. */
export function InterruptCard({ ev, mode, untilLabel }: { ev: InterruptEv; mode: string | null; untilLabel: string | null }) {
  const [graded, setGraded] = useState<"right" | "wrong" | null>(ev.grade);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shadow = ev.type === "would_interrupt";
  const send = (v: "right" | "wrong", n?: string | null) => {
    setGraded(v); setAsking(false); setNote(n ?? null);
    start(async () => { await gradeInterrupt(ev.id, v, n ?? null); });
  };
  const modeName = mode === "focus" ? "Focus" : mode === "offline" ? "Offline" : mode === "vacation" ? "Vacation" : mode === "away" ? "Away" : null;

  return (
    <section className={`intr${graded ? " done" : ""}`}>
      <div className="intr-top">
        <span className="intr-dot" />
        <span className="intr-eye">{shadow ? "I would have interrupted you" : "Why I interrupted you"}</span>
        <span className="intr-when">{ev.when}</span>
      </div>
      <h2 className="intr-what">{ev.summary}</h2>
      {ev.reason ? <p className="intr-why"><b>Why it couldn&apos;t wait:</b> {ev.reason}</p> : null}

      {!graded && !asking ? (
        <div className="intr-grade">
          <span className="q">{shadow ? "Should I have?" : "Was it worth breaking through?"}</span>
          <div className="btns">
            <button type="button" className="yes" disabled={pending} onClick={() => send("right")}>Worth it</button>
            <button type="button" className="no" disabled={pending} onClick={() => setAsking(true)}>Could have waited</button>
          </div>
        </div>
      ) : null}

      {asking ? (
        <div className="intr-grade">
          <span className="q">What should I learn?</span>
          <div className="chips">
            {WHY.map((w) => <button key={w.k} type="button" onClick={() => send("wrong", w.lesson(ev.summary))}>{w.k}</button>)}
            <button type="button" className="ghost" onClick={() => send("wrong")}>Just this once</button>
          </div>
        </div>
      ) : null}

      {graded ? (
        <p className="intr-thanks">
          {graded === "right"
            ? "Got it. I'll keep breaking through for things like this."
            : note ? "Got it. I'll hold things like this for your next brief." : "Noted. I'll weigh this next time."}
        </p>
      ) : null}

      {modeName ? (
        <div className="intr-foot">
          <span>You&apos;re still in {modeName}{untilLabel ? ` until ${untilLabel}` : ""}. Handle this, then go back.</span>
          <Link href="/" className="intr-back">Back to {modeName} →</Link>
        </div>
      ) : null}
    </section>
  );
}
