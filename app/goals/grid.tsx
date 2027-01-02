"use client";

import { Fragment, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { setMode } from "../actions";
import { blockTime, unblock } from "../actions/blocks";
import { dropSitAction, putSitAction } from "../actions/goals";
import { GoalRing } from "../goaltag";
import { PopMenu } from "../popmenu";
import { sayTask, useSpot } from "../tasks";
import { cap, everyWords, type DayCell, type GoalRowT, type WeekCol } from "@/lib/goalline";

/**
 * The week, goal by goal (Paper "Goals as habits (Jan 1)", round 3). Filled: it counted. Outlined: it's on your
 * calendar. Dashed: a time that would fit, and one tap holds it. Nothing says what you missed.
 */
const TZ = "America/Los_Angeles";
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ [AP]M/, "");
const WEEKDAY: Record<string, string> = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
const Mark = ({ d, s = 12 }: { d: "tick" | "plus"; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden><path d={d === "tick" ? "M5 12.5l4.5 4.5L19 7.5" : "M12 6v12M6 12h12"} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
export { Mark };

/** Hold an open time on the calendar. It shows as held right away; Undo takes it back off. */
export function useHold() {
  const router = useRouter();
  const [busy, go] = useTransition();
  const [held, setHeld] = useState<string | null>(null);
  const hold = (c: DayCell, today: string) => c.slot && go(async () => {
    setHeld(c.ymd);
    const min = Math.round((Date.parse(c.slot!.end) - Date.parse(c.slot!.start)) / 60_000);
    const r = await blockTime({ mode: "focus", start: c.slot!.start, end: c.slot!.end, title: null, task_key: c.key, tasks: [{ key: c.key!, title: c.title!, url: null, minutes: min, source: null }] }).catch(() => null);
    if (!r?.ok) { setHeld(null); sayTask({ line: (r && "error" in r ? r.error : "Couldn't block it").replace(/\.$/, "") }); return; }
    const day = c.ymd === today ? "today" : new Date(`${c.ymd}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
    sayTask({ line: `Blocked ${day}, ${time(c.slot!.start)} to ${time(c.slot!.end)}`, undo: async () => { await unblock(r.id); setHeld(null); } });
    router.refresh();
  });
  return { busy, held, hold };
}

/** What counted that day and where I got it from, and a way to say it didn't. */
export function DayFacts({ goal, c, anchor, onClose }: { goal: string; c: DayCell; anchor: React.RefObject<HTMLElement | null>; onClose: () => void }) {
  const at = useSpot(anchor, 280, 200);
  const router = useRouter();
  const [busy, go] = useTransition();
  if (!at) return null;
  const off = (id: string) => go(async () => {
    const r = await dropSitAction(goal, id).catch(() => null);
    onClose();
    if (!r?.ok || !r.r) { sayTask({ line: "That didn't save. Try again" }); return; }
    const was = r.r;
    sayTask({ line: "It doesn't count now", undo: () => putSitAction(goal, was) });
    router.refresh();
  });
  return createPortal(
    <div className="tk-pop bl-keep" style={{ left: at.left, top: at.top, bottom: at.bottom }}>
      <PopMenu className="gw-facts" label="What counted" busy={busy} onClose={onClose}>
        {(c.items ?? []).map((i, n) => (
          <Fragment key={i.id || n}>
            {n ? <hr /> : null}
            <p><b>{i.line}</b><span>{i.sub}</span></p>
            {i.id ? <button type="button" role="menuitem" disabled={busy} onClick={() => off(i.id)}>This didn&apos;t count</button> : <Link role="menuitem" href="/calendar?view=week">See it on your calendar</Link>}
          </Fragment>
        ))}
      </PopMenu>
    </div>, document.body);
}

function Cell({ g, c, col, today }: { g: GoalRowT; c: DayCell; col: WeekCol; today: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { busy, held, hold } = useHold();
  const day = WEEKDAY[col.wd] ?? col.wd;
  if (c.state === "open" && held !== c.ymd) return <button type="button" className="gw-b open" disabled={busy} title={`Block ${time(c.slot!.start)} to ${time(c.slot!.end)}`} aria-label={`${g.name}, ${day}: block ${time(c.slot!.start)} to ${time(c.slot!.end)}`} onClick={() => hold(c, today)}><Mark d="plus" />{c.label}</button>;
  const state = c.state === "open" ? "set" : c.state;
  const words = state === "done" ? `${c.label === "Done" || c.label === "Free" ? c.label : `${c.label} done`}` : `on your calendar at ${c.label}`;
  if (!c.items?.length) return <span className={`gw-b ${state}`} aria-label={`${day}: ${words}`}>{state === "done" ? <Mark d="tick" /> : null}{c.label}</span>;
  return (
    <>
      <button ref={ref} type="button" className={`gw-b ${state}`} aria-haspopup="menu" aria-expanded={open} aria-label={`${g.name}, ${day}: ${words}`} onClick={() => setOpen(!open)}>{state === "done" ? <Mark d="tick" /> : null}{c.label}</button>
      {open ? <DayFacts goal={g.id} c={c} anchor={ref} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const under = (g: GoalRowT, stale: boolean) => g.off ? "Off until Monday" : g.quietSince ? `Quiet since ${g.quietSince}` : g.rhythm ? cap(everyWords(g.rhythm)) : g.thisWeek ? cap(g.thisWeek) : stale ? "Working out this week" : g.by ? cap(g.by) : "Nothing set this week";

export function WeekGrid({ rows, cols, stale, cur, onOpen }: { rows: GoalRowT[]; cols: WeekCol[]; stale: boolean; cur: string | null; onOpen: (id: string) => void }) {
  const today = cols.find((c) => c.today)?.ymd ?? "";
  const at = cols.findIndex((c) => c.today);
  const groups = [["To finish", rows.filter((g) => !g.rhythm)], ["To keep up", rows.filter((g) => g.rhythm)]].filter(([, l]) => l.length) as [string, GoalRowT[]][];
  const row = (g: GoalRowT) => {
    const sub = under(g, stale), quiet = !!g.quietSince && !g.off;
    return (
      <div key={g.id} className={`gw-r${cur === g.id ? " on" : ""}${g.off ? " off" : ""}`} onClick={(e) => { if (!(e.target as HTMLElement).closest("button,a,form,.tri-pop")) onOpen(g.id); }}>
        <GoalRing icon={g.icon} ring={g.ring} />
        <button type="button" className="gw-n" aria-expanded={cur === g.id} onClick={() => onOpen(g.id)}><b>{g.name}</b><small className={quiet ? "quiet" : ""}>{sub}</small></button>
        <div className="gw-days">{cols.map((col) => { const c = g.cells.find((x) => x.ymd === col.ymd); return <div key={col.ymd}>{c ? <Cell g={g} c={c} col={col} today={today} /> : null}</div>; })}</div>
        {quiet && !g.rhythm ? (
          <form action={setMode} className="gw-m">
            <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value={10} />
            <input type="hidden" name="work_title" value={g.steps.find((s) => !s.done_at)?.title ?? g.name} /><input type="hidden" name="work_key" value={`goal:${g.id}:${g.steps.find((s) => !s.done_at)?.id ?? "open"}`} />
            <button type="submit" className="gp-b">Do 10 min</button>
          </form>
        ) : <span className="gw-m">{g.metric ? <><b>{g.ring.unit ? `${g.ring.d} of ${g.ring.n}` : g.metric}</b>{g.ring.unit ? <span> {g.ring.unit}</span> : null}</> : null}</span>}
      </div>
    );
  };
  return (
    <div className="gw-box"><div className="gw" style={{ ["--t" as string]: at }}>
      {at >= 0 ? <i className="gw-today" aria-hidden /> : null}
      {groups.map(([name, list], i) => (
        <section key={name} aria-label={name}>
          <div className={`gw-h${i ? " next" : ""}`}><h2>{name}</h2>{i ? null : <div className="gw-days">{cols.map((c) => <span key={c.ymd} className={c.today ? "today" : ""} aria-current={c.today ? "date" : undefined}><b>{c.wd}</b> <i>{c.date}</i></span>)}</div>}</div>
          {list.map(row)}
        </section>
      ))}
    </div></div>
  );
}
