"use client";
import { useState, useTransition } from "react";
import { chooseWork } from "../actions";
import { stepDoneAction } from "../actions/goals";

/** What you were on. One tap corrects it either way. */
export function Finished({ now }: { now: { key: string | null; title: string; done: boolean; step: { goalId: string; stepId: string } | null } }) {
  const [done, setDone] = useState(now.done);
  const [busy, go] = useTransition();
  const flip = () => go(async () => {
    const to = !done;
    setDone(to);
    if (now.step) { const r = await stepDoneAction(now.step.goalId, now.step.stepId, to).catch(() => null); if (!r) setDone(!to); return; }
    const f = new FormData(); f.set("op", "done"); f.set("key", now.key ?? ""); f.set("title", now.title);
    await chooseWork(f).catch(() => setDone(!to));
  });
  return (
    <li>
      {done ? <svg className="fdn-k" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg> : <i className="fdn-c" aria-hidden />}
      <span className="t">{now.title}</span>
      {/* A task from your list is checked off where it lives, so that one isn't undone from here. */}
      {done && !now.step ? null : <button type="button" disabled={busy} onClick={flip}>{done ? "Not finished?" : "Finished it"}</button>}
    </li>
  );
}
