"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { matchNow } from "../actions/goals";
import { GoalIcon, GoalRing } from "../goaltag";
import { GoalPick, GoalYes } from "../goalpick";
import { DoneCircle, openTask } from "../tasks";
import { lenOf, type GoalTagT, type Ring, type TaskLine } from "@/lib/goalline";

/**
 * What each of this week's tasks moves (Paper "Goals as habits (Jan 1)", round 3). Lines are as thick as the time the
 * task takes; a dashed one is my guess. On a phone it's the same list, grouped by goal, with no lines.
 */
type G = GoalTagT & { ring: Ring };
const RH = 45, GH = 92, W = 300, NONE = "none";
/** Chores show a few, so a long list stays about the goals. */
const FEW = 4;
const wide = (t: TaskLine) => Math.max(1.5, Math.min(14, (t.minutes ?? 30) / 5));

export function TaskFlow({ tasks, goals, waiting }: { tasks: TaskLine[]; goals: G[]; /** Some tasks haven't been looked at yet. */ waiting: boolean }) {
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [looking, setLooking] = useState(waiting);
  const asked = useRef(false);
  useEffect(() => { if (waiting && !asked.current) { asked.current = true; void matchNow().then((n) => { if (n) router.refresh(); }).catch(() => null).finally(() => setLooking(false)); } }, [waiting, router]);
  const by = (id: string | null) => tasks.filter((t) => t.goalId === id).sort((a, b) => Number(a.done) - Number(b.done) || Number(a.guess) - Number(b.guess));
  const none = by(null), some = all || none.length <= FEW + 1 ? none : none.slice(0, FEW);
  const groups = [...goals.map((g) => ({ g: g as G | null, list: by(g.id), shown: by(g.id) })).sort((a, b) => Number(!a.list.length) - Number(!b.list.length)), ...(none.length ? [{ g: null as G | null, list: none, shown: some }] : [])];
  const rest = none.length - some.length;
  const list = groups.flatMap((x) => x.shown.map((t) => ({ t, k: x.g?.id ?? NONE })));

  // Each goal sits level with its own tasks, then moves only as far as it must so none overlap.
  const H = Math.max(list.length * RH + (none.length > FEW + 1 ? RH : 0), groups.length * GH);
  const mid = groups.map((x) => { const ix = list.flatMap((r, i) => (r.k === (x.g?.id ?? NONE) ? [i] : [])); return ix.length ? RH * ((ix[0] + ix[ix.length - 1]) / 2 + 0.5) : 0; });
  const cy: number[] = [];
  mid.forEach((m, i) => { cy[i] = Math.max(m, i ? cy[i - 1] + GH : GH / 2); });
  for (let i = cy.length - 1, max = H - GH / 2; i >= 0; i--, max = cy[i + 1] - GH) cy[i] = Math.min(cy[i], max);

  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(W);
  useLayoutEffect(() => { const e = box.current; if (!e) return; const o = new ResizeObserver(() => setW(Math.max(80, e.clientWidth))); o.observe(e); return () => o.disconnect(); }, []);

  const count = (x: (typeof groups)[number]) => {
    const sure = x.list.filter((t) => !t.guess), g = x.list.length - sure.length, m = sure.reduce((s, t) => s + (t.minutes ?? 30), 0);
    return [sure.length ? `${sure.length} ${sure.length === 1 ? "task" : "tasks"}, ${m < 60 ? `${m} min` : lenOf(m)}` : "", g ? `${g}${sure.length ? "" : g === 1 ? " task" : " tasks"} to check` : ""].filter(Boolean).join(", ") || "No tasks this week";
  };
  const head = (x: (typeof groups)[number]) => <>{x.g ? <GoalRing icon={x.g.icon} ring={x.g.ring} /> : <span className="tf-home"><GoalIcon icon="home" size={20} /></span>}<span><b>{x.g?.name ?? "Not for a goal"}</b><small>{count(x)}</small></span></>;
  const tag = (t: TaskLine): GoalTagT | null => { const g = goals.find((x) => x.id === t.goalId); return g ? { id: g.id, name: g.name, tone: g.tone, icon: g.icon, guess: t.guess } : null; };
  let n = -1;
  return (
    <div className="gw-box">
      {looking ? <p className="tf-look" role="status">Matching your tasks to your goals…</p> : null}
      <div className="tf-h"><h2>This week</h2><h2>What it moves</h2></div>
      <div className="tf">
        <ul className="tf-l">
          {groups.map((x) => (
            <li key={x.g?.id ?? NONE} className={x.list.length ? "" : "bare"}>
              <div className="tf-gh">{head(x)}</div>
              <ul>{x.shown.map((t) => (
                <li key={t.key} className={`tf-r${t.done ? " done" : ""}${x.g ? "" : " no"}`} data-kr={t.key}>
                  <DoneCircle k={t.key} title={t.title} done={t.done} />
                  <button type="button" className="tf-t" data-k="open" onClick={() => openTask(t.key, t.title)}>{t.title}</button>
                  {t.guess && x.g ? <GoalYes k={t.key} title={t.title} tag={tag(t)!} goals={goals} /> : <GoalPick k={t.key} title={t.title} tag={tag(t)} settled goals={goals} />}
                  <small>{t.minutes ? lenOf(t.minutes) : ""}</small>
                </li>
              ))}
                {!x.g && none.length > FEW + 1 ? <li className="tf-r more"><button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${rest} more ${rest === 1 ? "task" : "tasks"}`}</button></li> : null}</ul>
            </li>
          ))}
        </ul>
        <div className="tf-mid" ref={box} aria-hidden>
          <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`}>
            {groups.map((x, gi) => {
              const sure = x.shown.filter((t) => !t.guess), tot = sure.reduce((s, t) => s + wide(t), 0), c = x.g ? "" : " no";
              let off = 0;
              return (
                <g key={x.g?.id ?? NONE} className={`tf-g${c}`}>
                  {x.shown.map((t) => {
                    const y0 = RH * (++n + 0.5), sw = t.guess ? 1.5 : wide(t);
                    const y1 = t.guess ? cy[gi] + (tot ? tot / 2 + 5 : 0) : cy[gi] - tot / 2 + off + sw / 2;
                    if (!t.guess) off += sw;
                    return <g key={t.key} className={t.done ? "done" : ""}><path d={`M4 ${y0}C${w * 0.45} ${y0} ${w * 0.55} ${y1.toFixed(1)} ${w - 7} ${y1.toFixed(1)}`} className={t.guess ? "g" : ""} strokeWidth={sw} />{t.guess ? null : <rect x="1" y={y0 - sw / 2} width="3" height={sw} rx="1" />}</g>;
                  })}
                  {tot ? <rect x={w - 7} y={cy[gi] - tot / 2} width="3" height={tot} rx="1" /> : null}
                </g>
              );
            })}
          </svg>
        </div>
        <ul className="tf-g2" style={{ height: H }}>{groups.map((x, i) => <li key={x.g?.id ?? NONE} className={`${x.g ? "" : "no"}${x.list.length ? "" : " bare"}`} style={{ top: cy[i] - GH / 2, height: GH }}>{x.g ? <a href={`/goals?open=${x.g.id}`}>{head(x)}</a> : head(x)}</li>)}</ul>
      </div>
    </div>
  );
}
