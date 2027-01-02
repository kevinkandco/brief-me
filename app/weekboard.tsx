"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { moveTask } from "./actions/tasks";
import { DayButton, DoneCircle, openTask, sayTask } from "./tasks";
import { GoalPick } from "./goalpick";
import { ThemeChip } from "./themechip";
import type { GoalTagT } from "@/lib/goalline";
import { len } from "@/lib/tasktext";

/**
 * Calendar › Week (mock E): a column a day with its meetings, its tasks and how much of the open time they take.
 * Drag a task to another day, or press D on it. On a phone the days stack.
 */
export type BoardTask = { id: string; title: string; minutes: number | null; done: boolean; /** The goal it moves, or my guess. */ goal?: GoalTagT | null };
export type BoardDay = {
  ymd: string; wd: string; date: string; href: string; today: boolean; past: boolean;
  open: number; planned: number;
  /** What the day is for (an all-day "Theme: …" on the calendar), and whether one can be set. */
  theme: { name: string; recurring: boolean; tone: string | null } | null; canTheme: boolean;
  events: { key: string; time: string; title: string; href: string; past: boolean; free: boolean; block: boolean; prep: boolean }[];
  tasks: BoardTask[];
};

const WD: Record<string, string> = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
/** A packed day shows this many until you ask for the rest. */
const COL = 8;
export function WeekBoard({ days, noDay, goals = [] }: { days: BoardDay[]; noDay: BoardTask[]; goals?: GoalTagT[] }) {
  const router = useRouter();
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [none, setNone] = useState(false);
  const [whole, setWhole] = useState<string | null>(null);
  const [, start] = useTransition();
  const all = useRef(new Map<string, BoardTask>());
  all.current = new Map([...days.flatMap((d) => d.tasks), ...noDay].map((t) => [t.id, t]));
  // The server's own list takes over once it has the change.
  useEffect(() => setMoved({}), [days]);
  const home = (id: string) => days.find((d) => d.tasks.some((t) => t.id === id))?.ymd ?? "none";
  const at = (id: string) => moved[id] ?? home(id);
  const list = (ymd: string) => [...all.current.values()].filter((t) => at(t.id) === ymd);
  const drop = (id: string, ymd: string) => {
    setDrag(null); setOver(null);
    if (at(id) === ymd) return;
    setMoved((m) => ({ ...m, [id]: ymd }));
    start(async () => {
      const m = await moveTask(`task:${id}`, { day: ymd === "none" ? null : ymd }).catch(() => null);
      if (!m) { setMoved((x) => { const y = { ...x }; delete y[id]; return y; }); sayTask({ line: "Couldn't move it. Try again" }); return; }
      sayTask({ line: m.line, title: m.title, batch: m.batch, slot: m.slot, task: { key: m.key, title: m.title, minutes: m.minutes } });
      router.refresh();
    });
  };
  const zone = (ymd: string, ok: boolean) => ok ? {
    onDragOver: (e: React.DragEvent) => { if (drag) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== ymd) setOver(ymd); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain") || drag; if (id && all.current.has(id)) drop(id, ymd); },
  } : {};
  const card = (t: BoardTask, past = false) => (
    <li key={t.id} className={`wb-t${t.done ? " done" : ""}${drag === t.id ? " drag" : ""}`} data-kr={`task:${t.id}`} draggable={!t.done && !past}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; setDrag(t.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
      <DoneCircle k={`task:${t.id}`} title={t.title} done={t.done} />
      <button type="button" className="wb-tt" data-k="open" title={t.title} onClick={() => openTask(`task:${t.id}`, t.title)}>{t.title}</button>
      {t.minutes ? <small>{len(t.minutes)}</small> : null}
      {goals.length && (t.goal || !t.done) ? <GoalPick k={`task:${t.id}`} title={t.title} tag={t.goal ?? null} goals={goals} className={t.goal ? "" : "un"} /> : null}
      {!t.done ? <DayButton k={`task:${t.id}`} /> : null}
    </li>
  );
  return (
    <>
      <div className="wb" style={{ ["--n" as string]: days.length }}>
        {days.map((d) => {
          const tasks = list(d.ymd).sort((a, b) => Number(a.done) - Number(b.done));
          const shown = whole === d.ymd || tasks.length <= COL + 2 ? tasks : tasks.slice(0, COL);
          const planned = d.planned + tasks.filter((t) => !t.done && home(t.id) !== d.ymd).reduce((s, t) => s + (t.minutes ?? 30), 0) - d.tasks.filter((t) => !t.done && at(t.id) !== d.ymd).reduce((s, t) => s + (t.minutes ?? 30), 0);
          const full = d.open ? planned / d.open : planned ? 2 : 0;
          return (
            <section key={d.ymd} className={`wb-d${d.today ? " today" : ""}${d.past ? " past" : ""}${over === d.ymd ? " over" : ""}`} aria-label={`${d.wd} ${d.date}`} {...zone(d.ymd, !d.past)}>
              <Link href={d.href} className="wb-h"><b>{d.wd}</b> {d.date}</Link>
              <ThemeChip day={d.ymd} label={WD[d.wd] ?? d.wd} theme={d.theme} tone={d.theme?.tone ?? null} goals={goals} canWrite={d.canTheme} />
              {d.past ? null : (
                <>
                  <i className={`wb-bar${full > 1 ? " full" : ""}`} aria-hidden><u style={{ width: `${Math.min(100, Math.round(full * 100))}%` }} /></i>
                  <p className="wb-o">{d.open < 15 ? (planned ? `${len(planned)} of tasks, nothing open` : "Nothing open") : planned ? `${len(planned)} of ${len(d.open)} open` : `${len(d.open)} open`}</p>
                </>
              )}
              {d.events.length ? <ul className="wb-e">{d.events.map((e) => <li key={e.key} className={`${e.past ? "past" : ""}${e.free ? " free" : ""}${e.block ? " block" : ""}`}><Link href={e.href} scroll={false} title={e.title}><span>{e.time}</span><em>{e.title}</em>{e.prep ? <i className="wb-p" title="Prep ready" /> : null}</Link></li>)}</ul> : null}
              <ul className="wb-l">
                {shown.map((t) => card(t, d.past))}
                {tasks.length > COL + 2 ? <li><button type="button" className="sp-more" onClick={() => setWhole(whole === d.ymd ? null : d.ymd)}>{whole === d.ymd ? "Show fewer" : `${tasks.length - COL} more`}</button></li> : null}
                {over === d.ymd && drag && at(drag) !== d.ymd ? <li className="wb-gap" aria-hidden /> : null}
              </ul>
            </section>
          );
        })}
      </div>
      <div className={`wb-foot${over === "none" ? " over" : ""}`} {...zone("none", true)}>
        {noDay.length || list("none").length ? <button type="button" className="wb-none" aria-expanded={none} onClick={() => setNone(!none)}>{list("none").length} with no day {none ? "▾" : "›"}</button> : null}
        {noDay.length ? <span>I bring these back when one fits a gap.</span> : null}
        <span className="wb-hint">Drag a task to another day, or press D on it</span>
      </div>
      {none ? <ul className="wb-l wb-nl">{list("none").map((t) => card(t))}</ul> : null}
    </>
  );
}

/** The day's tasks on Calendar › Day (mock G), under its meetings. */
export function DayTasks({ tasks, label, total, goals = [] }: { goals?: GoalTagT[]; tasks: BoardTask[]; label: string; total: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, 8);
  return (
    <section className="lg dt">
      <div className="lg-h"><span>{label}</span>{total ? <small>{len(total)}</small> : null}</div>
      <ul className="lg-list">
        {shown.map((t) => (
          <li key={t.id} className={`dt-r${t.done ? " done" : ""}`} data-kr={`task:${t.id}`}>
            <DoneCircle k={`task:${t.id}`} title={t.title} done={t.done} />
            <button type="button" className="dt-t" data-k="open" onClick={() => openTask(`task:${t.id}`, t.title)}>{t.title}</button>
            {!t.done ? <DayButton k={`task:${t.id}`} /> : null}
            <small>{t.minutes ? len(t.minutes) : ""}</small>
            {goals.length ? <GoalPick k={`task:${t.id}`} title={t.title} tag={t.goal ?? null} goals={goals} className={t.goal ? "" : "un"} /> : null}
          </li>
        ))}
      </ul>
      {tasks.length > 8 ? <button type="button" className="sp-more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `${tasks.length - 8} more`}</button> : null}
    </section>
  );
}
