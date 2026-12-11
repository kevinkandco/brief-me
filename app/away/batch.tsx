"use client";

import { useEffect, useState } from "react";
import { awaySuggestAction } from "../actions";
import { TaskHandoff } from "../taskhand";
import type { AwaySuggest } from "@/lib/awaybatch";

/**
 * In the Step away sheet (Paper Pa1A, D): the few tasks Claude could move while you're out, ticked, each saying
 * what Claude will do and what comes back. Ticked ones go with the form as `handoff`; setMode starts them.
 */
export function ClaudeWhileAway({ backAt, onCount }: { backAt: string | null; onCount: (n: number) => void }) {
  const [s, setS] = useState<AwaySuggest | null | undefined>(undefined);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [plan, setPlan] = useState<string | null>(null);
  const [gone, setGone] = useState<Record<string, boolean>>({});
  // Whatever Claude needs before you go: one quick answer per task, and an optional note in your words.
  const [ans, setAns] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [noting, setNoting] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    awaySuggestAction().then((r) => live && setS(r)).catch(() => live && setS(null));
    return () => { live = false; };
  }, []);
  const picks = (s?.picks ?? []).filter((p) => !gone[p.key]);
  const on = picks.filter((p) => !off[p.key]);
  useEffect(() => { onCount(on.length); }, [on.length, onCount]);
  if (s === undefined) return <p className="cw-wait">Looking at today&apos;s list for what Claude could move while you&apos;re out…</p>;
  if (!s || !picks.length) return null;
  const n = picks.length;
  const open = plan ? picks.find((p) => p.key === plan) : null;
  return (
    <div className="cw">
      <div className="cw-h">
        <b>Claude could move {n === 1 ? "1 thing" : `${n} things`} while you&apos;re out</b>
        <small>From today&apos;s list. Claude does the legwork with what it can reach. Untick anything you&apos;d rather keep.</small>
      </div>
      {picks.map((p) => {
        const ticked = !off[p.key];
        return (
          <div key={p.key} className={`cw-r${ticked ? " on" : ""}`}>
            <button type="button" className="cw-c" role="checkbox" aria-checked={ticked} aria-label={`${ticked ? "Keep" : "Hand off"} ${p.title}`} onClick={() => setOff({ ...off, [p.key]: ticked })}>
              {ticked ? <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
            </button>
            <span className="cw-t">
              <b>{p.title}</b><small>{p.does}. Back: {p.back}.</small>
              {ticked && p.ask ? (
                <span className="cw-ask">
                  <span className="cw-q"><i aria-hidden>✦</i> {p.ask.q}</span>
                  <span className="cw-chips" role="radiogroup" aria-label={p.ask.q}>
                    {[...p.ask.options, "Leave it for me"].map((o) => (
                      <button key={o} type="button" role="radio" aria-checked={ans[p.key] === o} className={`cw-chip${ans[p.key] === o ? " on" : ""}`}
                        onClick={() => setAns({ ...ans, [p.key]: ans[p.key] === o ? "" : o })}>{o}</button>
                    ))}
                  </span>
                </span>
              ) : null}
              {ticked && (noting === p.key || note[p.key]) ? (
                <input className="cw-note" type="text" maxLength={600} placeholder="Note for Claude, in your words" value={note[p.key] ?? ""} autoFocus={noting === p.key}
                  onChange={(e) => setNote({ ...note, [p.key]: e.target.value })} onBlur={() => setNoting(null)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setNoting(null); } }} />
              ) : null}
            </span>
            <span className="cw-acts">
              {ticked && !note[p.key] && noting !== p.key ? <button type="button" className="cw-plan" onClick={() => setNoting(p.key)}>Note</button> : null}
              <button type="button" className="cw-plan" onClick={() => setPlan(p.key)}>Plan ›</button>
            </span>
            {ticked ? <input type="hidden" name="handoff" value={JSON.stringify({ key: p.key, title: p.title, source: p.source, url: p.url, minutes: p.minutes,
              answer: ans[p.key] && ans[p.key] !== "Leave it for me" ? `${p.ask?.q ?? ""} ${ans[p.key]}`.trim() : ans[p.key] === "Leave it for me" ? `${p.ask?.q ?? "That choice"}: Kevin will pick this himself, leave a placeholder` : null,
              note: note[p.key] ?? null })} /> : null}
          </div>
        );
      })}
      {s.left ? <div className="cw-r left"><span className="cw-c" aria-hidden /><span className="cw-t"><b>{s.left.title}</b><small>Left off: {s.left.why}</small></span></div> : null}
      {s.needYou ? <p className="cw-skip">Not suggested: {s.needYou} {s.needYou === 1 ? "task that needs" : "tasks that need"} you.</p> : null}
      {on.length ? (
        <p className="cw-promise">
          I&apos;ll watch {on.length === 1 ? "it" : on.length === 2 ? "both" : `all ${on.length}`}. If Claude gets stuck on something only you can answer, it skips that step, finishes the rest and leaves you the question in your brief. You only hear from me before {backAt ?? "you're back"} if it truly can&apos;t wait.
          When you&apos;re back, what came back is in your brief, with what to look at first.
        </p>
      ) : null}
      {open ? <TaskHandoff task={{ key: open.key.startsWith("task:") ? open.key : null, title: open.title, source: open.source, url: open.url, minutes: open.minutes }} kind="claude"
        onClose={() => setPlan(null)} onStarted={() => setGone({ ...gone, [open.key]: true })} /> : null}
    </div>
  );
}
