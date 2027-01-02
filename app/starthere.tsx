"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { setMode, startMarkAction } from "./actions";
import { blockTime } from "./actions/blocks";
import { markFresh } from "./blockmenu";
import { Icon } from "./icons";
import { GoalMark } from "./goaltag";
import { PopMenu } from "./popmenu";
import { DayMenu, isTaskKey, openTask } from "./tasks";
import { TaskHandoff, TaskResultPanel, type HandKind } from "./taskhand";
import { IDEAS_COOKIE, at, len, slotStarts, span, todayAt, type Slot } from "@/lib/ideatime";
import type { StartPoint } from "@/lib/starthere";
import "./starthere.css";

/** now = when a focus started now would end (null: no room before your next call). */
type Times = { now: number | null; slots: Slot[] };
type Later = { label: string; sub: string; at: string | null };
/** A time you chose under ▾. start null = now. end = where the open stretch stops, when we know it. */
type Choice = { start: number | null; minutes: number; end: number | null };

const SWAPS = "bm_idea_swaps";

/**
 * A few ideas for right now on home (Paper "Start here, smaller", Pa2E round 2). Two or three rows, each one line
 * with how long and why. They're suggestions: the button takes one as is, ▾ changes when and how long, swaps it,
 * hands it off or skips it, and "Not now" folds them all to one line until this free stretch is over.
 */
export function StartHere({ points, pool, times, free, later, away, awayFor }: {
  points: StartPoint[]; pool: StartPoint[]; times: Times; free: string | null; later: Later; away: boolean; awayFor: number;
}) {
  const [folded, setFolded] = useState(away);
  useEffect(() => setFolded(away), [away]);
  // What you swapped in, by the idea it replaced. Kept in this browser; it lapses once the task is off your list.
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  useEffect(() => { try { setSwaps(JSON.parse(localStorage.getItem(SWAPS) ?? "{}")); } catch { /* private mode */ } }, []);
  if (!points.length) return null;

  const fold = (yes: boolean) => {
    document.cookie = `${IDEAS_COOKIE}=${yes ? "away" : ""};path=/;samesite=lax;max-age=${yes ? awayFor : 0}`;
    setFolded(yes);
  };
  const swap = (from: string, to: string | null) => {
    const next = { ...swaps };
    if (to) next[from] = to; else delete next[from];
    // Only the ideas on screen now, so old ones don't pile up.
    for (const k of Object.keys(next)) if (!points.some((p) => p.key === k)) delete next[k];
    setSwaps(next);
    try { localStorage.setItem(SWAPS, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const shown = points.map((p) => ({ was: p, p: pool.find((x) => x.key === swaps[p.key]) ?? p }));
  const others = pool.filter((x) => !shown.some((s) => s.p.key === x.key));

  if (folded) return (
    <section className="sh" aria-label="Ideas for now">
      <div className="sh-h"><span>{free ?? "Nothing you have to start now"}</span><button type="button" className="sh-link" onClick={() => fold(false)}>{points.length} {points.length === 1 ? "idea" : "ideas"} ›</button></div>
    </section>
  );
  return (
    <section className="sh" aria-label="Ideas for now">
      <div className="sh-h"><span>{free ? `${free}. You could:` : "If you like, you could:"}</span><button type="button" className="sh-link" onClick={() => fold(true)}>Not now</button></div>
      {shown.map(({ was, p }) => (
        <StartRow key={p.key} p={p} times={times} later={later} others={others} was={was.key === p.key ? null : was} onSwap={(to) => swap(was.key, to)} />
      ))}
    </section>
  );
}

function StartRow({ p, times, later, others, was, onSwap }: {
  p: StartPoint; times: Times; later: Later; others: StartPoint[]; was: StartPoint | null; onSwap: (to: string | null) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [result, setResult] = useState(false);
  const [hand, setHand] = useState<HandKind | null>(null);
  const [day, setDay] = useState(false);
  const act = useRef<HTMLDivElement>(null);
  const [pending, go] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const pick = () => void startMarkAction({ key: p.key, title: p.title, kind: p.kind, choice: "picked" }).catch(() => null);
  const a = p.action;
  const f = p.focus;

  const block = (start: number, end: number) => go(async () => {
    setErr(null);
    pick();
    // Marks from triage aren't put in the block: a focus with nothing in it starts on them by itself.
    const tasks = f && p.kind !== "marked" ? [{ key: f.key, title: f.title, url: f.url, minutes: p.minutes, source: f.source }] : null;
    const r = await blockTime({ mode: "focus", start: new Date(start).toISOString(), end: new Date(end).toISOString(), title: null, tasks });
    if (!r.ok) { setErr("error" in r ? r.error : "Couldn't block it"); return; }
    markFresh(r.id);
    setChoice(null);
    router.refresh();
  });
  const focusForm = (label: string, time: ReactNode) => f ? (
    <form action={setMode}>
      <input type="hidden" name="mode" value="focus" />
      {time}
      <input type="hidden" name="work_title" value={f.title} />
      <input type="hidden" name="work_key" value={f.key} />
      <input type="hidden" name="work_source" value={f.source ?? ""} />
      <input type="hidden" name="work_url" value={f.url ?? ""} />
      <input type="hidden" name="start_key" value={p.key} />
      <input type="hidden" name="start_kind" value={p.kind} />
      <button type="submit" className="sh-go">{label}</button>
    </form>
  ) : null;

  const main = () => {
    if (choice && f) {
      if (choice.start === null) return focusForm(`Focus ${len(choice.minutes)}`, <input type="hidden" name="minutes" value={choice.minutes} />);
      const start = choice.start, end = start + choice.minutes * 60_000;
      return <button type="button" className="sh-go" disabled={pending} onClick={() => block(start, end)}>{pending ? "Blocking…" : `Block ${span(start, end)}`}</button>;
    }
    if (a.type === "focus") return focusForm(a.label, a.minutes ? <input type="hidden" name="minutes" value={a.minutes} /> : <input type="hidden" name="until_iso" value={a.untilIso} />);
    if (a.type === "block") return <button type="button" className="sh-go" disabled={pending} onClick={() => block(Date.parse(a.start), Date.parse(a.end))}>{pending ? "Blocking…" : a.label}</button>;
    if (a.type === "result") return <button type="button" className="sh-go" onClick={() => { pick(); setResult(true); }}>{a.label}</button>;
    // A task opens here, in its panel, not in the tool it came from.
    if (p.task && isTaskKey(p.task.key)) return <button type="button" className="sh-go" onClick={() => { pick(); openTask(p.task!.key, p.title); }}>{a.label}</button>;
    return /^https?:/.test(a.href)
      ? <a className="sh-go" href={a.href} target="_blank" rel="noreferrer" onClick={pick}>{a.label} ↗</a>
      : <Link className="sh-go" href={a.href} scroll={false} onClick={pick}>{a.label}</Link>;
  };

  return (
    <div className={`sh-r k-${p.kind}`}>
      <div className="sh-body">
        <span className="sh-t">{p.task && isTaskKey(p.task.key) ? <button type="button" className="sh-tt sh-open" title={p.title} onClick={() => openTask(p.task!.key, p.title)}>{p.title}</button> : <span className="sh-tt" title={p.title}>{p.title}</span>}{p.more ? <span className="sh-more">+{p.more} more</span> : null}</span>
        <span className={`sh-d${p.goal ? " g" : ""}`} title={p.why}>{p.goal ? <>{p.minutes ? <span>{len(p.minutes)}</span> : null}<GoalMark {...p.goal} /></> : <>{p.minutes ? `${len(p.minutes)} · ` : ""}<span className="sh-w">{p.why}</span></>}</span>
        {err ? <span className="sh-err" role="alert">{err}</span> : null}
      </div>
      <div className="sh-act" ref={act}>
        <div className={`sh-split${open ? " on" : ""}`}>
          {main()}
          <button type="button" className="sh-v" aria-label={`Change or skip: ${p.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chev" size={13} /></button>
        </div>
        {open ? (
          <AdjustMenu p={p} times={times} later={later} others={others} was={was} choice={choice} onChoice={setChoice}
            onSwap={(to) => { setOpen(false); onSwap(to); }} onHand={(k) => { setOpen(false); setHand(k); }} onDay={() => { setOpen(false); setDay(true); }} onClose={() => setOpen(false)} />
        ) : null}
        {day && p.task ? <DayMenu k={p.task.key} anchor={act} onClose={() => setDay(false)} /> : null}
      </div>
      {result && a.type === "result" ? <TaskResultPanel loopId={a.loopId} task={{ title: p.title, source: null, url: null }} onClose={() => setResult(false)} /> : null}
      {hand && p.task ? <TaskHandoff task={p.task} kind={hand} context="From the ideas on home" onClose={() => setHand(null)} /> : null}
    </div>
  );
}

const LENGTHS = [15, 30, 45, 60];

/** ▾ beside a button: when, how long, swap, hand off, skip. Picking a time changes the button; nothing starts until you press it. */
function AdjustMenu({ p, times, later, others, was, choice, onChoice, onSwap, onHand, onDay, onClose }: {
  p: StartPoint; times: Times; later: Later; others: StartPoint[]; was: StartPoint | null; choice: Choice | null;
  onChoice: (c: Choice | null) => void; onSwap: (to: string | null) => void; onHand: (k: HandKind) => void; onDay: () => void; onClose: () => void;
}) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<"main" | "swap" | "skip" | "why">("main");
  const [other, setOther] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const [why, setWhy] = useState("");
  const [pending, start] = useTransition();
  const [now] = useState(() => Date.now());
  // Each page of the menu starts on its first line, so the arrow keys carry on.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    box.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, [view]);

  const a = p.action;
  const slots = slotStarts(times.slots, now);
  if (a.type === "block" && !slots.some((s) => s.start === Date.parse(a.start))) {
    const start0 = Date.parse(a.start);
    slots.unshift({ start: start0, end: times.slots.find((s) => s.start <= start0 && s.end > start0)?.end ?? Date.parse(a.end) });
  }
  // What the button does now, as a choice, so the menu can show it as picked.
  const cur: Choice | null = choice
    ?? (a.type === "block" ? { start: Date.parse(a.start), minutes: Math.round((Date.parse(a.end) - Date.parse(a.start)) / 60_000), end: slots.find((s) => s.start === Date.parse(a.start))?.end ?? null }
      : a.type === "focus" ? { start: null, minutes: 0, end: Date.parse(a.untilIso) } : null);
  const room = (c: { start: number | null; end: number | null }) => (c.end === null ? Infinity : Math.floor((c.end - (c.start ?? now)) / 60_000));
  // A new time keeps the length you had, or the task's own, as far as it fits.
  const move = (startAt: number | null, end: number | null) => {
    setLate(false);
    const want = cur?.minutes || Math.max(15, Math.ceil((p.minutes ?? 30) / 15) * 15);
    onChoice({ start: startAt, end, minutes: Math.max(5, Math.min(want, room({ start: startAt, end }))) });
  };
  const pickOther = (v: string) => {
    setOther(v);
    const t = todayAt(v, now);
    if (t === null) return;
    if (t <= now) { setLate(true); return; }
    move(t, null);
  };
  const lengths = cur ? [...new Set([...LENGTHS, ...(cur.minutes ? [cur.minutes] : [])])].sort((x, y) => x - y).filter((m) => m <= room(cur) || m === cur.minutes) : [];
  const chip = (label: string, on: boolean, act: () => void) => <button key={label} type="button" role="menuitemradio" aria-checked={on} className="sh-chip" onClick={act}>{label}</button>;
  const skip = (how: "later" | "done" | "week" | "wrong", note?: string) => start(async () => {
    await startMarkAction({ key: p.key, title: p.title, kind: p.kind, choice: how, note: note ?? null, laterUntil: how === "later" ? later.at : null });
    onClose();
    router.refresh();
  });
  const canDone = /^(resume:)?(task|loop|goal):/.test(p.key);
  const canTime = !!p.focus && (times.now !== null || slots.length > 0);
  const canSwap = others.length > 0 || !!was;

  return (
    <PopMenu className="sh-menu" label={`Change or skip ${p.title}`} busy={pending} scroll onClose={onClose}>
      <div className="sh-pane" ref={box}>
        {view === "main" ? (
          <>
            {canTime ? (
              <div className="sh-set" role="group" aria-label="When">
                <span className="sh-ph">When</span>
                <span className="sh-chips">
                  {times.now !== null ? chip("Now", !!cur && cur.start === null, () => { setOther(null); move(null, times.now); }) : null}
                  {slots.map((s) => chip(at(s.start), other === null && cur?.start === s.start, () => { setOther(null); move(s.start, s.end); }))}
                  {other === null ? chip("Other", false, () => setOther("")) : <input type="time" className="sh-time" aria-label="Another time today" autoFocus value={other} onChange={(e) => pickOther(e.target.value)} />}
                </span>
                {late ? <span className="sh-err">That time has passed today</span> : null}
              </div>
            ) : null}
            {canTime && cur ? (
              <div className="sh-set" role="group" aria-label="How long">
                <span className="sh-ph">How long</span>
                <span className="sh-chips">
                  {lengths.map((m) => chip(m === 60 ? "1 hr" : len(m), cur.minutes === m, () => onChoice({ ...cur, minutes: m })))}
                  {a.type === "focus" && cur.start === null ? chip(a.label.replace("Focus till", "Till"), cur.minutes === 0, () => onChoice(null)) : null}
                </span>
              </div>
            ) : null}
            {canTime ? <hr /> : null}
            {p.task && isTaskKey(p.task.key) ? <button type="button" role="menuitem" onClick={onDay}>Another day<small>›</small></button> : null}
            {canSwap ? <button type="button" role="menuitem" onClick={() => setView("swap")}>Swap for something else<small>›</small></button> : null}
            {p.task ? (
              <>
                <button type="button" role="menuitem" onClick={() => onHand("claude")}>Hand to Claude…</button>
                <button type="button" role="menuitem" onClick={() => onHand("person")}>Hand to a person…</button>
              </>
            ) : null}
            <button type="button" role="menuitem" onClick={() => setView("skip")}>Skip this one<small>›</small></button>
          </>
        ) : view === "swap" ? (
          <>
            <span className="sh-ph">Swap for</span>
            {was ? <button type="button" role="menuitem" onClick={() => onSwap(null)}><span className="sh-o">{was.title}</span><small>Put back</small></button> : null}
            {others.map((o) => <button key={o.key} type="button" role="menuitem" onClick={() => onSwap(o.key)}><span className="sh-o">{o.title}</span>{o.minutes ? <small>{len(o.minutes)}</small> : null}</button>)}
          </>
        ) : view === "skip" ? (
          <>
            <span className="sh-ph">I&apos;ll learn from why</span>
            <button type="button" role="menuitem" disabled={pending} onClick={() => skip("later")}>{later.label}<small>{later.sub}</small></button>
            {canDone ? <button type="button" role="menuitem" disabled={pending} onClick={() => skip("done")}>Already did it<small>Checks it off</small></button> : null}
            <button type="button" role="menuitem" disabled={pending} onClick={() => skip("week")}>Not this week<small>Back on Monday</small></button>
            <button type="button" role="menuitem" disabled={pending} onClick={() => setView("why")}>Wrong pick<small>›</small></button>
          </>
        ) : (
          <form className="sh-why" onSubmit={(e) => { e.preventDefault(); skip("wrong", why); }}>
            <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why? e.g. that's Ana's now" aria-label="Why it's a wrong pick" maxLength={200} />
            <button type="submit" disabled={pending}>{why.trim() ? "Tell Brief Me" : "Just hide it"}</button>
          </form>
        )}
      </div>
    </PopMenu>
  );
}
