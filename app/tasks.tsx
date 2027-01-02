"use client";

import "./tasks.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { setMode } from "./actions";
import { blockTime } from "./actions/blocks";
import { dayChoices, doneTask, editTask, letGo, makeSmaller, meetingsAhead, moveTask, reopen, taskDetail, undoTasks, type DayChoice, type Moved, type TaskDetail } from "./actions/tasks";
import { Icon } from "./icons";
import { ItemPanel } from "./itempanel";
import { runUndo, setUndo } from "./keys";
import { PopMenu } from "./popmenu";
import { HandOffMenu } from "./taskhand";
import { matchedTo, movedBy } from "./actions/goals";
import { GoalIcon, GoalRing } from "./goaltag";
import { useTie } from "./goalpick";
import type { GoalTagT, Ring } from "@/lib/goalline";
import { dayInLine, dayLabel, len, nextMonday, parseRepeat, shortDate, todayYmd } from "@/lib/tasktext";

/**
 * Tasks, wherever they show up (mocks in replace-sunsama/, Jan 1 2027). One panel for a task (day, time, steps, notes,
 * repeats, goal), one Day menu, and one line after a move with Undo. There is no tasks page: rows on home, Block it,
 * Calendar and the ask box all open these.
 */

const TZ = "America/Los_Angeles";
const hm = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ (AM|PM)$/, "");

export const isTaskKey = (k: string | null | undefined): k is string => !!k?.startsWith("task:");
/** Open a task in the right panel, from anywhere. */
export function openTask(key: string, title?: string, row?: "goal") { window.dispatchEvent(new CustomEvent("bm-task", { detail: { key, title: title ?? "", row } })); }

export type Said = { line: string; title?: string; batch?: string | null; undo?: () => Promise<unknown> | void; slot?: Moved["slot"]; task?: { key: string; title: string; minutes: number };
  /** A task just added: say which goal it went with, once that's worked out. */ match?: string;
  /** What checking it off moved. */ moved?: { name: string; icon: string; ring: Ring; line: string } };
/** The line after a change: what happened, a block to hold when there's a gap for it, and Undo. */
export function sayTask(s: Said) { window.dispatchEvent(new CustomEvent("bm-task-said", { detail: s })); }
const sayMoved = (m: Moved | null) => { if (m) sayTask({ line: m.line, title: m.title, batch: m.batch, slot: m.slot, task: { key: m.key, title: m.title, minutes: m.minutes } }); };

/** One of these in the layout: the open task, and the line after a move. */
export function TaskHost() {
  const [open, setOpen] = useState<{ key: string; title: string; row?: "goal" } | null>(null);
  const [tie, setTie] = useState<{ n: number; key: string; title: string; tag: GoalTagT | null } | null>(null);
  const [said, setSaid] = useState<(Said & { n: number }) | null>(null);
  const [hover, setHover] = useState(false);
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  const n = useRef(0);

  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<{ key: string; title: string; row?: "goal" }>).detail);
    const say = (e: Event) => {
      const s = (e as CustomEvent<Said>).detail, me = ++n.current;
      setErr(null); setTie(null); setSaid({ ...s, n: me });
      if (s.match) void matchedTo(s.match).then((r) => { if (r && n.current === me) setTie({ n: me, key: s.match!, title: s.title ?? "", tag: r.tag }); }).catch(() => null);
    };
    window.addEventListener("bm-task", on);
    window.addEventListener("bm-task-said", say);
    return () => { window.removeEventListener("bm-task", on); window.removeEventListener("bm-task-said", say); };
  }, []);

  const undo = useCallback((s: Said) => start(async () => {
    setSaid(null);
    if (s.batch) await undoTasks(s.batch); else await s.undo?.();
    window.dispatchEvent(new Event("bm-task-changed"));
    router.refresh();
  }), [router]);
  useEffect(() => { if (said && (said.batch || said.undo)) setUndo(() => undo(said)); }, [said, undo]);
  useEffect(() => {
    if (!said || hover || busy) return;
    const t = window.setTimeout(() => setSaid(null), 10_000);
    return () => window.clearTimeout(t);
  }, [said, hover, busy]);

  const hold = (s: Said) => start(async () => {
    const r = await blockTime({ mode: "focus", start: new Date(s.slot!.start).toISOString(), end: new Date(s.slot!.end).toISOString(), title: null, tasks: [{ key: s.task!.key, title: s.task!.title, url: null, minutes: s.task!.minutes, source: null }] });
    if (!r.ok) { setErr("error" in r ? r.error : "Couldn't block it"); return; }
    setSaid({ line: `Blocked ${hm(s.slot!.start)}–${hm(s.slot!.end)}`, title: s.title, n: ++n.current });
    router.refresh();
  });

  return (
    <>
      {open ? <TaskPanel key={`${open.key}${open.row ?? ""}`} k={open.key} title={open.title} first={open.row} onClose={() => setOpen(null)} /> : null}
      {said?.moved && !err ? (
        <div className="toast tk-moved" role="status" key={said.n} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
          <FillRing icon={said.moved.icon} ring={said.moved.ring} />
          <span><b>{said.moved.line}</b><small>{said.moved.name}</small></span>
          <button type="button" disabled={busy} onClick={runUndo}>Undo</button>
        </div>
      ) : said ? (
        <div className="toast tk-toast" role="status" key={said.n} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
          <span>{err ?? `${said.line}.`}</span>
          {said.slot && said.task && !err ? <button type="button" disabled={busy} onClick={() => hold(said)}>{busy ? "Blocking…" : `Block ${hm(said.slot.start)}–${hm(said.slot.end)}`}</button> : null}
          {said.batch || said.undo ? <button type="button" disabled={busy} onClick={runUndo}>Undo</button> : null}
          {tie?.n === said.n && !err ? <span className="tk-tie">{tie.tag ? <><GoalIcon icon={tie.tag.icon} size={13} />{tie.tag.guess ? `Maybe ${tie.tag.name}` : tie.tag.name}</> : "Not for a goal"}<button type="button" onClick={() => openTask(tie.key, tie.title, "goal")}>Change</button></span> : null}
        </div>
      ) : null}
    </>
  );
}

/** The ring as it was, then with the part this filled. */
function FillRing({ icon, ring }: { icon: string; ring: Ring }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setOn(true), 120); return () => window.clearTimeout(t); }, []);
  return <GoalRing icon={icon} ring={on ? ring : { ...ring, d: Math.max(0, ring.d - 1) }} size={56} width={3.5} pic={22} />;
}

// ---- The Day menu --------------------------------------------------------------------------------------------

/** Where a menu opened from a button goes: under it, or above when there's no room, always on screen. */
export function useSpot(anchor: RefObject<HTMLElement | null>, w = 280, h = 360) {
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12));
    setAt(window.innerHeight - r.bottom < h && r.top > window.innerHeight - r.bottom ? { left, bottom: Math.max(12, window.innerHeight - r.top + 6) } : { left, top: r.bottom + 6 });
  }, [anchor, w, h]);
  return at;
}

/** "Day ▾": tomorrow, the best fit, the end of the week, next week, after a meeting, no day, a date, or let it go. */
export function DayMenu({ k, anchor, onClose, onPicked, view: first = "main" }: {
  k: string; anchor: RefObject<HTMLElement | null>; onClose: () => void; onPicked?: (m: Moved | null) => void; view?: "main" | "after";
}) {
  const router = useRouter();
  const at = useSpot(anchor);
  const [list, setList] = useState<DayChoice[] | null>(null);
  const [view, setView] = useState<"main" | "after">(first);
  const [meets, setMeets] = useState<Awaited<ReturnType<typeof meetingsAhead>> | null>(null);
  const [date, setDate] = useState(false);
  const [busy, start] = useTransition();
  useEffect(() => { let on = true; dayChoices(k).then((r) => on && setList(r)).catch(() => on && setList([])); return () => { on = false; }; }, [k]);
  useEffect(() => { if (view === "after" && !meets) meetingsAhead().then(setMeets).catch(() => setMeets([])); }, [view, meets]);
  const go = (to: { day: string | null; after?: { title: string; start: string; end: string } | null }) => start(async () => {
    const m = await moveTask(k, to).catch(() => null);
    onClose();
    if (!m) sayTask({ line: "Couldn't move it. Try again" }); else sayMoved(m);
    onPicked?.(m);
    window.dispatchEvent(new Event("bm-task-changed"));
    router.refresh();
  });
  const drop = () => start(async () => {
    const b = await letGo(k).catch(() => null);
    onClose();
    sayTask(b ? { line: "Let go", batch: b } : { line: "Couldn't let it go. Try again" });
    onPicked?.(null);
    window.dispatchEvent(new Event("bm-task-changed"));
    router.refresh();
  });
  if (!at) return null;
  return createPortal(
    <div className="tk-pop bl-keep" style={{ left: at.left, top: at.top, bottom: at.bottom }} onClick={(e) => e.stopPropagation()}>
      <PopMenu key={`${view}${list ? 1 : 0}${meets ? 1 : 0}`} className="tk-menu" label="Which day" busy={busy} onClose={onClose}>
        {view === "main" ? (
          <>
            {list ? list.map((c) => <button key={c.label} type="button" role="menuitem" disabled={busy} onClick={() => go({ day: c.day })}>{c.label}<small className={c.best ? "best" : ""}>{c.sub}</small></button>)
              : <span className="tk-wait">Checking your week…</span>}
            <hr />
            <button type="button" role="menuitem" disabled={busy} onClick={() => setView("after")}>After a meeting…</button>
            <button type="button" role="menuitem" disabled={busy} onClick={() => go({ day: null })}>No day<small>Comes back when it fits</small></button>
            {date ? <input type="date" className="tk-date" aria-label="Pick a date" autoFocus min={todayYmd()} onChange={(e) => { if (/^20\d\d-/.test(e.target.value)) go({ day: e.target.value }); }} />
              : <button type="button" role="menuitem" disabled={busy} onClick={() => setDate(true)}>Pick a date…</button>}
            <hr />
            <button type="button" role="menuitem" disabled={busy} onClick={drop}>Let it go</button>
          </>
        ) : (
          <>
            <span className="tk-ph">After</span>
            {!meets ? <span className="tk-wait">Checking your calendar…</span> : meets.length ? meets.map((m) => (
              <button key={m.start + m.title} type="button" role="menuitem" disabled={busy} onClick={() => go({ day: new Date(m.end).toLocaleDateString("en-CA", { timeZone: TZ }), after: { title: m.title, start: m.start, end: m.end } })}><span className="tk-o">{m.title}</span><small>{m.when}</small></button>
            )) : <span className="tk-wait">No meetings in the next week.</span>}
          </>
        )}
      </PopMenu>
    </div>, document.body);
}

/** The "Day ▾" button on a task row. D on the row opens it too. */
export function DayButton({ k, label = "Day", className = "" }: { k: string; label?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  if (!isTaskKey(k)) return null;
  return (
    <>
      <button ref={ref} type="button" data-k="day" className={`tk-day${open ? " on" : ""} ${className}`} aria-haspopup="menu" aria-expanded={open} title="Move it to another day (D)" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{label} <Icon name="chev" size={11} /></button>
      {open ? <DayMenu k={k} anchor={ref} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

// ---- The circle -----------------------------------------------------------------------------------------------

/** Tick it off, here and in the task tool it came from. */
export function useDone(k: string, title: string, was = false) {
  const router = useRouter();
  const [done, setDone] = useState(was);
  const [busy, start] = useTransition();
  useEffect(() => setDone(was), [was]);
  const toggle = () => start(async () => {
    const next = !done;
    setDone(next);
    if (next) {
      const r = await doneTask(k, title).catch(() => null);
      if (!r) { setDone(false); sayTask({ line: "Couldn't check it off. Try again" }); return; }
      const src = r.source;
      const undo = async () => { await reopen(k, title, src); };
      sayTask({ line: "Done", undo, moved: (await movedBy(k).catch(() => null)) ?? undefined });
    } else await reopen(k, title, null).catch(() => null);
    window.dispatchEvent(new Event("bm-task-changed"));
    router.refresh();
  });
  return { done, busy, toggle };
}
export function DoneCircle({ k, title, done: was }: { k: string; title: string; done?: boolean }) {
  const { done, busy, toggle } = useDone(k, title, was);
  return <button type="button" className={`tk-c${done ? " on" : ""}`} role="checkbox" aria-checked={done} aria-label={`${done ? "Not done" : "Done"}: ${title}`} disabled={busy} onClick={(e) => { e.stopPropagation(); toggle(); }}>{done ? <Icon name="check" size={11} /> : null}</button>;
}

// ---- The panel ---------------------------------------------------------------------------------------------------

const REPEATS = ["every day", "every weekday", "every week", "every 2 weeks", "every month"];

function TaskPanel({ k, title, first, onClose }: { k: string; title: string; /** The row to have open. */ first?: "goal"; onClose: () => void }) {
  const router = useRouter();
  const [d, setD] = useState<TaskDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, start] = useTransition();
  const [making, setMaking] = useState(false);
  const [row, setRow] = useState<"notes" | "repeats" | "goal" | "time" | null>(first ?? null);
  const { busy: tying, tie } = useTie(k);
  const [step, setStep] = useState("");
  const [after, setAfter] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const afterRef = useRef<HTMLButtonElement>(null);
  const load = useCallback(() => taskDetail(k).then((r) => { if (r) setD(r); else setGone(true); }).catch(() => setGone(true)), [k]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const on = () => void load(); window.addEventListener("bm-task-changed", on); return () => window.removeEventListener("bm-task-changed", on); }, [load]);
  const t = d?.task;
  const fin = useDone(k, t?.title ?? title, t?.status === "done");

  // D in the panel checks it off, like every other item.
  const tog = useRef(fin.toggle);
  useEffect(() => { tog.current = fin.toggle; });
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent<{ k: string }>).detail.k === "done") { e.preventDefault(); tog.current(); } };
    window.addEventListener("bm-item-key", on);
    return () => window.removeEventListener("bm-item-key", on);
  }, []);

  const edit = (patch: Parameters<typeof editTask>[1]) => {
    if (!d) return;
    setErr(null);
    setD({ ...d, task: { ...d.task, ...(patch as Partial<TaskDetail["task"]>) } });
    start(async () => { if (!(await editTask(k, patch).catch(() => false))) setErr("That didn't save. Try again."); await load(); router.refresh(); });
  };
  const move = (day: string | null) => start(async () => { const m = await moveTask(k, { day }).catch(() => null); if (!m) setErr("Couldn't move it. Try again."); else sayMoved(m); await load(); router.refresh(); });
  const block = () => start(async () => {
    if (!d?.slot || !t) return;
    const r = await blockTime({ mode: "focus", start: new Date(d.slot.start).toISOString(), end: new Date(d.slot.end).toISOString(), title: null, tasks: [{ key: k, title: t.title, url: t.url, minutes: t.minutes, source: null }] });
    if (!r.ok) { setErr("error" in r ? r.error : "Couldn't block it"); return; }
    sayTask({ line: `Blocked ${dayInLine(t.day && t.day > todayYmd() ? t.day : todayYmd())} ${hm(d.slot.start)}–${hm(d.slot.end)}` });
    await load(); router.refresh();
  });
  const smaller = async () => {
    setMaking(true); setErr(null);
    const s = await makeSmaller(k).catch(() => null);
    setMaking(false);
    if (!s) setErr("Couldn't split it up just now."); else if (d) setD({ ...d, task: { ...d.task, steps: s } });
    router.refresh();
  };

  if (!d || !t) return (
    <ItemPanel onClose={onClose} eyebrow="Task" title={title || "Task"} label={title || "Task"}>
      <p className="tk-quiet">{gone ? "This one isn't on your list anymore." : "Opening…"}</p>
    </ItemPanel>
  );

  const today = todayYmd();
  const need = d.likely?.minutes ?? t.minutes ?? 30;
  const cur = d.days.find((x) => x.ymd === t.day);
  const fit = d.firstFit;
  const monday = nextMonday();
  const line = t.status === "done" ? "Done." : [
    d.likely ? `It will likely take ${len(need)}.` : null,
    t.after_event ? `Comes up after ${t.after_event.title}.` : null,
    !t.day ? "No day yet. I'll bring it back when it fits a gap." : t.day > (d.days.at(-1)?.ymd ?? today) ? `It's on ${shortDate(t.day)}.`
      : fit && cur?.room === "full" ? `${dayLabel(fit)} is the first day with ${d.likely || need >= 60 ? "that much room" : "room"}.` : cur && cur.room !== "full" ? `${dayLabel(cur.ymd)} has room.` : null,
  ].filter(Boolean).join(" ");
  const focusMin = t.minutes ?? 30;
  const notes = t.notes?.trim() ?? "";
  const nLines = notes ? notes.split(/\n+/).length : 0;
  const hasLink = /https?:\/\//.test(notes);
  const link = t.url ?? t.page_url;

  return (
    <ItemPanel onClose={onClose} eyebrow={`Task${t.area ? ` · ${t.area}` : ""}`} label={t.title}
      title={<EditTitle value={t.title} onSave={(v) => edit({ title: v })} />}
      openHref={link} openLabel={t.url ? "Open link" : "Open in Notion"}
      footer={
        <>
          <form action={setMode}>
            <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value={focusMin} />
            <input type="hidden" name="work_title" value={t.title} /><input type="hidden" name="work_key" value={k} /><input type="hidden" name="work_source" value={d.source ?? ""} /><input type="hidden" name="work_url" value={t.url ?? ""} />
            <button type="submit" className="tk-go" disabled={fin.done}>Focus for {len(focusMin)}</button>
          </form>
          {d.slot && !fin.done ? <button type="button" className="tk-b" disabled={busy} title={`Hold ${hm(d.slot.start)}–${hm(d.slot.end)} on your calendar`} onClick={block}>Block<span className="tk-at">&nbsp;{hm(d.slot.start)}–{hm(d.slot.end)}</span></button> : null}
          {!fin.done ? <span className="tk-hand"><HandOffMenu task={{ key: k, title: t.title, source: d.source, url: t.url, minutes: t.minutes }} /></span> : null}
          <span className="sp" />
          <button type="button" className={`tk-b tk-fin${fin.done ? " on" : ""}`} disabled={fin.busy} onClick={fin.toggle}>{fin.done ? "Not done" : "Done"}</button>
        </>
      }>
      <section className="tk-s">
        <div className="tk-h"><span>Day</span><small>Room left each day</small></div>
        <div className="tk-days" role="group" aria-label="Move to a day">
          {d.days.map((x) => (
            <button key={x.ymd} type="button" disabled={busy} aria-pressed={x.ymd === t.day} aria-label={`${dayLabel(x.ymd)}, ${x.room}`} className={`${x.ymd === t.day ? "on" : ""}${x.ymd === fit && cur?.room === "full" ? " fit" : ""}${x.room === "full" ? " full" : ""}`} onClick={() => x.ymd !== t.day && move(x.ymd)}>
              <span>{x.wd}</span><b>{x.date}</b><i aria-hidden><u style={{ width: `${Math.round(x.load * 100)}%` }} /></i><small>{x.room}</small>
            </button>
          ))}
        </div>
        {line ? <p className="tk-line">{line}</p> : null}
        <div className="tk-chips">
          {fit && fit !== t.day ? <button type="button" className={cur?.room === "full" || !t.day ? "pri" : ""} disabled={busy} onClick={() => move(fit)}>Move to {dayInLine(fit)}</button> : null}
          {monday !== t.day && monday !== fit ? <button type="button" disabled={busy} onClick={() => move(monday)}>Next week</button> : null}
          {t.day ? <button type="button" disabled={busy} onClick={() => move(null)}>No day</button> : null}
          <button ref={afterRef} type="button" disabled={busy} aria-haspopup="menu" aria-expanded={after} onClick={() => setAfter(!after)}>After a meeting…</button>
        </div>
        {after ? <DayMenu k={k} anchor={afterRef} view="after" onClose={() => setAfter(false)} /> : null}
      </section>

      <section className="tk-s">
        <div className="tk-h"><span>Time</span>
          <button type="button" className="tk-t" onClick={() => setRow(row === "time" ? null : "time")}>{t.minutes ? `${len(t.minutes)} planned` : "No estimate"}{t.spent ? ` · ${len(t.spent)} in Focus` : ""}</button>
        </div>
        {d.likely && row !== "time" ? (
          <div className="tk-two"><p>Your last {d.likely.n === 3 ? "three" : d.likely.n} {t.area} tasks took about {d.likely.times} times what you planned.</p><button type="button" className="tk-b sm" disabled={busy} onClick={() => edit({ minutes: d.likely!.minutes })}>Use {len(d.likely.minutes)}</button></div>
        ) : null}
        {row === "time" ? (
          <div className="tk-time">
            <div className="tk-chips">{[...new Set([10, 15, 30, 45, 60, 90, 120, ...(t.minutes ? [t.minutes] : [])])].sort((a, b) => a - b).map((m) => <button key={m} type="button" className={m === t.minutes ? "pri" : ""} disabled={busy} onClick={() => edit({ minutes: m })}>{len(m)}</button>)}</div>
            {t.spent ? <FixTime spent={t.spent} onSave={(v) => edit({ spent: v })} /> : null}
          </div>
        ) : null}
      </section>

      <section className="tk-s">
        <div className="tk-h"><span>Steps</span><button type="button" className="tk-t green" disabled={making} onClick={() => void smaller()}>{making ? "Splitting it up…" : t.steps.length ? "Make these smaller" : "Split it up for me"}</button></div>
        {t.steps.map((s, i) => (
          <div key={`${i}-${s.title}`} className={`tk-step${s.done ? " on" : ""}`}>
            <button type="button" className={`tk-c${s.done ? " on" : ""}`} role="checkbox" aria-checked={!!s.done} aria-label={s.title} onClick={() => edit({ steps: t.steps.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })}>{s.done ? <Icon name="check" size={11} /> : null}</button>
            <span>{s.title}</span>{s.minutes ? <small>{len(s.minutes)}</small> : null}
            <button type="button" className="tk-x" aria-label={`Remove ${s.title}`} onClick={() => edit({ steps: t.steps.filter((_, j) => j !== i) })}><Icon name="x" size={11} /></button>
          </div>
        ))}
        <form className="tk-add" onSubmit={(e) => { e.preventDefault(); if (step.trim()) { edit({ steps: [...t.steps, { title: step.trim() }] }); setStep(""); } }}>
          <input value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a step" aria-label="Add a step" maxLength={200} />
        </form>
      </section>

      <Row label="Notes" value={notes ? `${nLines} ${nLines === 1 ? "line" : "lines"}${hasLink ? " and a link" : ""}` : "None"} open={row === "notes"} onToggle={() => setRow(row === "notes" ? null : "notes")}>
        <Notes value={notes} onSave={(v) => edit({ notes: v })} />
      </Row>
      <Row label="Repeats" value={t.repeats ? `${t.repeats.replace(/^\w/, (c) => c.toUpperCase())}${t.skipped ? ` · ${shortDate(t.skipped)} was skipped` : ""}` : "Never"} open={row === "repeats"} onToggle={() => setRow(row === "repeats" ? null : "repeats")}>
        <div className="tk-chips">
          <button type="button" className={t.repeats ? "" : "pri"} disabled={busy} onClick={() => edit({ repeats: null })}>Never</button>
          {REPEATS.map((r) => <button key={r} type="button" className={t.repeats === r ? "pri" : ""} disabled={busy} onClick={() => edit({ repeats: r })}>{r.replace(/^\w/, (c) => c.toUpperCase())}</button>)}
        </div>
        <Words value={REPEATS.includes(t.repeats ?? "") ? "" : t.repeats ?? ""} placeholder="Or say it: every Tuesday and Thursday" ok={(v) => !v || !!parseRepeat(v)} onSave={(v) => edit({ repeats: v || null })} />
        <p className="tk-quiet">{d.repeatsNext ? `Next one: ${dayLabel(d.repeatsNext)}. ` : ""}Only one copy is ever open. Miss one and the next takes its place.</p>
      </Row>
      <Row label="Goal" value={d.tag ? (d.tag.guess ? `My guess: ${d.tag.name}` : d.tag.name) : "None"} icon={d.tag ? d.tag.icon : null} open={row === "goal"} onToggle={() => setRow(row === "goal" ? null : "goal")}>
        {d.tag?.guess ? <p className="tk-quiet">I wasn&apos;t sure, so it doesn&apos;t count yet. Pick one and I&apos;ll remember.</p> : null}
        <div className="tk-chips tk-goals">
          {d.goals.map((g) => { const on = d.tag?.id === g.id; return <button key={g.id} type="button" aria-pressed={on && !d.tag?.guess} className={on ? (d.tag?.guess ? "guess" : "pri") : ""} disabled={busy || tying} onClick={() => tie(g.id)}><GoalIcon icon={g.icon} size={14} />{g.name}</button>; })}
          <button type="button" aria-pressed={!d.tag} className={d.tag ? "" : "pri"} disabled={busy || tying} onClick={() => tie(null)}>Not for a goal</button>
        </div>
        {d.areas.length ? (
          <label className="tk-area">Area<select value={t.area ?? ""} disabled={busy} onChange={(e) => edit({ area: e.target.value || null })}><option value="">None</option>{[...new Set([...(t.area ? [t.area] : []), ...d.areas])].map((a) => <option key={a}>{a}</option>)}</select></label>
        ) : null}
      </Row>
      {err ? <p className="bm-err" role="alert">{err}</p> : null}
    </ItemPanel>
  );
}

function Row({ label, value, icon, open, onToggle, children }: { icon?: string | null; label: string; value: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={`tk-row${open ? " on" : ""}`}>
      <button type="button" aria-expanded={open} onClick={onToggle}><span>{label}</span><small>{icon ? <GoalIcon icon={icon} size={14} /> : null}{value}</small><Icon name="chev" size={13} /></button>
      {open ? <div className="tk-row-b">{children}</div> : null}
    </section>
  );
}

/** The title reads as a title until you click it. */
function EditTitle({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [on, setOn] = useState(false);
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const save = () => { setOn(false); if (v.trim() && v.trim() !== value) onSave(v.trim()); else setV(value); };
  if (!on) return <button type="button" className="tk-title" title="Rename" onClick={() => setOn(true)}>{value}</button>;
  return <textarea className="tk-title" aria-label="Task name" autoFocus rows={2} maxLength={300} value={v} onChange={(e) => setV(e.target.value.replace(/\n/g, " "))} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") { e.stopPropagation(); setV(value); setOn(false); } }} />;
}

function Notes({ value, onSave }: { value: string; onSave: (v: string | null) => void }) {
  const [v, setV] = useState(value);
  const last = useRef({ v, value, onSave });
  last.current = { v, value, onSave };
  // Folding the row or closing the panel mid-sentence keeps what you typed.
  useEffect(() => () => { const l = last.current; if (l.v !== l.value) l.onSave(l.v.trim() || null); }, []);
  const links = [...new Set(v.match(/https?:\/\/[^\s)>\]]+/g) ?? [])].slice(0, 5);
  return (
    <>
      <textarea className="tk-notes" aria-label="Notes" placeholder="Anything worth keeping with it" rows={Math.min(14, Math.max(3, v.split("\n").length + 1))} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== value) onSave(v.trim() || null); }} />
      {links.map((l) => <a key={l} className="tk-link" href={l} target="_blank" rel="noreferrer">{l.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)} ↗</a>)}
    </>
  );
}

function Words({ value, placeholder, ok, onSave }: { value: string; placeholder: string; ok: (v: string) => boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const bad = !!v.trim() && !ok(v.trim());
  return (
    <form className="tk-words" onSubmit={(e) => { e.preventDefault(); if (v.trim() && !bad) onSave(v.trim().toLowerCase().replace(/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/g, (x) => x[0].toUpperCase() + x.slice(1))); }}>
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label="How often" maxLength={80} />
      {v.trim() && v.trim().toLowerCase() !== value.toLowerCase() ? <button type="submit" disabled={bad}>{bad ? "Try “every Tuesday”" : "Use it"}</button> : null}
    </form>
  );
}

function FixTime({ spent, onSave }: { spent: number; onSave: (v: number) => void }) {
  const [v, setV] = useState<string | null>(null);
  if (v === null) return <button type="button" className="tk-t" onClick={() => setV(String(spent))}>Focus counted {len(spent)}. Fix the time</button>;
  return (
    <form className="tk-words" onSubmit={(e) => { e.preventDefault(); const n = Number(v); if (Number.isFinite(n) && n >= 0) { onSave(n); setV(null); } }}>
      <input type="number" min={0} max={6000} value={v} autoFocus aria-label="Minutes it took" onChange={(e) => setV(e.target.value)} /><span>minutes</span><button type="submit">Save</button>
    </form>
  );
}
