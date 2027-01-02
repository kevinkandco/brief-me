"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { tieTask, untieTask } from "../../actions/goals";
import { GoalIcon, GoalRing } from "../../goaltag";
import { lenOf, type GoalTagT, type Ring, type TaskLine } from "@/lib/goalline";

type G = GoalTagT & { ring: Ring };
type Was = Extract<Awaited<ReturnType<typeof tieTask>>, { ok: true }>["was"];
type Step = { i: number; gone: string[]; skip: boolean; goal: boolean; save: Promise<Was | null> };

/**
 * One task at a time: my guess first, then your other goals, or none. It moves on the moment you answer and saves
 * behind you. Keys: ↵ yes, 1 to 9 another goal, 0 none, A the whole area, S skip, Z undo.
 */
export function Sorter({ tasks: first, goals, back }: { tasks: TaskLine[]; goals: G[]; back: string }) {
  const router = useRouter();
  // The list as it was when this opened, so an answer saving behind doesn't shift it.
  const [tasks] = useState(first);
  const [i, setI] = useState(0);
  const [log, setLog] = useState<Step[]>([]);
  const [all, setAll] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const gone = new Set(log.flatMap((s) => s.gone));
  const t = tasks[i] ?? null;
  const next = (from: number, out: Set<string>) => { let n = from + 1; while (n < tasks.length && out.has(tasks[n].key)) n++; return n; };
  const guess = t ? goals.find((g) => g.id === t.goalId) ?? null : null;
  const others = goals.filter((g) => g.id !== guess?.id);
  const same = t?.area ? tasks.filter((x) => x.area === t.area && x.key !== t.key && !gone.has(x.key)) : [];

  const answer = (goal: string | null) => {
    if (!t) return;
    setErr(null);
    const out = [t.key, ...(all ? same.map((x) => x.key) : [])];
    const save = tieTask(t.key, goal, all && !!t.area).then((r) => { if (!r.ok) throw new Error(r.error); return r.was; }).catch(() => { setErr(`“${t.title}” didn't save. Undo and try again.`); return null; });
    setLog([...log, { i, gone: out, skip: false, goal: !!goal, save }]);
    setI(next(i, new Set([...gone, ...out]))); setAll(false);
  };
  const skip = () => { if (!t) return; setLog([...log, { i, gone: [], skip: true, goal: false, save: Promise.resolve(null) }]); setI(next(i, gone)); setAll(false); };
  const undo = () => {
    const last = log[log.length - 1];
    if (!last) return;
    setErr(null); setLog(log.slice(0, -1)); setI(last.i); setAll(false);
    void last.save.then((w) => (w ? untieTask(w) : null)).catch(() => setErr("Undo didn't save. Try again."));
  };
  const leave = () => { void Promise.all(log.map((s) => s.save)).finally(() => { router.push(back); router.refresh(); }); };

  const act = useRef({ answer, skip, undo, leave, guess, others, t });
  useEffect(() => { act.current = { answer, skip, undo, leave, guess, others, t }; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const a = act.current, k = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (k === "escape") { e.preventDefault(); a.leave(); return; }
      if (k === "z") { e.preventDefault(); a.undo(); return; }
      if (!a.t) { if (k === "enter" && !(e.target as HTMLElement).closest?.("a,button")) a.leave(); return; }
      if (k === "enter" && a.guess && !(e.target as HTMLElement).closest?.("a,button,input")) { e.preventDefault(); a.answer(a.guess.id); }
      else if (k === "0") { e.preventDefault(); a.answer(null); }
      else if (/^[1-9]$/.test(k) && a.others[Number(k) - 1]) { e.preventDefault(); a.answer(a.others[Number(k) - 1].id); }
      else if (k === "a" && a.t.area) { e.preventDefault(); setAll((x) => !x); }
      else if (k === "s") { e.preventDefault(); a.skip(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  if (!t) {
    const tied = log.filter((s) => s.goal).reduce((n, s) => n + s.gone.length, 0), none = log.filter((s) => !s.skip && !s.goal).reduce((n, s) => n + s.gone.length, 0), later = log.filter((s) => s.skip).length;
    return (
      <div className="gs gs-done">
        <h1>{log.length ? later === log.length ? "They'll wait here" : "All sorted" : "Nothing to sort"}</h1>
        <p>{log.length ? [tied ? `${tied} ${tied === 1 ? "moves" : "move"} a goal` : "", none ? `${none} ${none === 1 ? "isn't" : "aren't"} for one` : "", later ? `${later} skipped` : ""].filter(Boolean).join(", ") + "." : "Every task is either tied to a goal or not for one."}</p>
        {err ? <p className="gp-err" role="alert">{err}</p> : null}
        <div><button type="button" className="gp-b main" onClick={leave}>Back to Goals</button>{log.length ? <button type="button" className="gp-tx dim" onClick={undo}>Undo the last one</button> : null}</div>
      </div>
    );
  }
  const at = i + 1;
  return (
    <div className="gs">
      <div className="gs-top"><span className="tri-eb">Sort · {at} of {tasks.length}</span><Link href={back} onClick={(e) => { e.preventDefault(); leave(); }}>Exit</Link></div>
      <div className="tri-prog" aria-hidden>{tasks.slice(0, 24).map((x, n) => <i key={x.key} className={n < i || gone.has(x.key) ? "on" : ""} />)}</div>
      <div className="gs-card" key={t.key}>
        <p className="tri-eb">{["Task", t.area, t.minutes ? `${t.minutes < 60 ? `${t.minutes} min` : lenOf(t.minutes)}` : null].filter(Boolean).join(" · ")}</p>
        <h1>{t.title}</h1>
        <p className="gs-q">Which goal does this move?</p>
        {guess ? (
          <button type="button" className="gs-g" onClick={() => answer(guess.id)}>
            <GoalRing icon={guess.icon} ring={guess.ring} /><span><b>{guess.name}</b><small>My guess.{t.why ? ` ${t.why}` : ""}</small></span><i>Yes</i>
          </button>
        ) : null}
        <div className="gs-o">
          {others.map((g, n) => <button key={g.id} type="button" onClick={() => answer(g.id)}><GoalIcon icon={g.icon} size={18} width={1.7} /><span>{g.name}</span>{n < 9 ? <kbd>{n + 1}</kbd> : null}</button>)}
          <button type="button" className="no" onClick={() => answer(null)}><GoalIcon icon="home" size={18} width={1.7} /><span>Not for a goal</span><kbd>0</kbd></button>
        </div>
        <div className="gs-f">
          {t.area ? <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /><span>Do the same for everything in {t.area}</span></label> : <span />}
          <span>{log.length ? <button type="button" onClick={undo}>Undo</button> : null}<button type="button" onClick={skip}>Skip</button></span>
        </div>
        {err ? <p className="gp-err" role="alert">{err}</p> : null}
        <p className="tri-keys">↵ yes · {others.length ? `1–${Math.min(9, others.length)} another goal · ` : ""}0 not for a goal{t.area ? ` · A all of ${t.area}` : ""} · S skip{log.length ? " · Z undo" : ""}</p>
      </div>
    </div>
  );
}
