"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { answerStuck, getSpread, hideNews, runSpread } from "./actions/tasks";
import { Icon } from "./icons";
import { ItemPanel } from "./itempanel";
import { PopMenu } from "./popmenu";
import { DayMenu, openTask, sayTask } from "./tasks";
import { dayLabel, len, plusDays, todayYmd, weekdayShort } from "@/lib/tasktext";
import type { SpreadPlan, SpreadRow } from "@/lib/spread";
import type { TaskNews } from "@/lib/tasks";

export const SPREAD_COOKIE = "bm_spread";

/** Under the greeting when today can't hold what's on it. */
export function SpreadLine({ n, fits, evening }: { n: number; fits: number; evening: boolean }) {
  const [open, setOpen] = useState(false);
  const [hid, setHid] = useState(false);
  if (hid) return null;
  return (
    <div className="sp-line">
      <span>{evening ? `${n} tasks are still on today.` : `${n} tasks are on today. There's room for ${fits || "none of them"}.`}</span>
      <button type="button" onClick={() => setOpen(true)}>Spread them out ›</button>
      {open ? <SpreadPanel onClose={() => setOpen(false)} onLeave={() => { document.cookie = `${SPREAD_COOKIE}=${todayYmd()};path=/;samesite=lax;max-age=86400`; setOpen(false); setHid(true); }} /> : null}
    </div>
  );
}

type Group = "today" | "later" | "claude" | "read" | "stale" | "none";
const TITLE: Record<Group, string> = { today: "Today", later: "Over the next week", claude: "Claude could do these", read: "To read", stale: "Probably out of date", none: "No day yet" };
const groupOf = (r: SpreadRow, today: string): Group => (r.bucket === "claude" ? "claude" : r.bucket === "stale" ? "stale" : r.bucket === "read" ? "read" : r.day === today ? "today" : r.day ? "later" : "none");

/** Everything on today, sorted, before anything moves. Change any row, then move them all at once. */
function SpreadPanel({ onClose, onLeave }: { onClose: () => void; onLeave: () => void }) {
  const router = useRouter();
  const [p, setP] = useState<SpreadPlan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState<Partial<Record<Group, boolean>>>({});
  const [give, setGive] = useState<string[]>([]);
  const [busy, start] = useTransition();
  useEffect(() => { let on = true; getSpread().then((r) => on && setP(r)).catch(() => on && setErr("Couldn't sort your list just now. Try again in a minute.")); return () => { on = false; }; }, []);
  const today = todayYmd();

  const go = () => start(async () => {
    if (!p) return;
    const r = await runSpread(p.rows.map((x) => ({ id: x.id, to: give.includes(x.id) ? "claude" as const : x.bucket === "stale" ? "gone" as const : "day" as const, day: x.day }))).catch(() => null);
    if (!r) { setErr("Couldn't move them. Nothing changed."); return; }
    onClose();
    sayTask({ line: `${r.moved} moved${r.given ? `, ${r.given} given to Claude` : ""}`, batch: r.batch });
    router.refresh();
  });
  const set = (id: string, patch: Partial<SpreadRow>) => setP((q) => q && { ...q, rows: q.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) });

  if (!p) return (
    <ItemPanel onClose={onClose} title={err ? "That didn't work" : "Sorting today's list…"} label="Spread out today's tasks"><p className="tk-quiet">{err ?? "I'm checking how much room each day has, and what can wait. About 20 seconds."}</p></ItemPanel>
  );
  const groups = (["today", "later", "claude", "read", "stale", "none"] as Group[]).map((g) => ({ g, rows: p.rows.filter((r) => groupOf(r, today) === g) }));
  for (const x of groups) if (x.g === "later") x.rows.sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : 0));
  const hours = (m: number) => (m < 50 ? `${m} minutes` : `${Math.round(m / 60)} ${Math.round(m / 60) === 1 ? "hour" : "hours"}`);
  const nToday = groups[0].rows.length;
  const moving = p.rows.filter((r) => give.includes(r.id) || r.bucket === "stale" || r.day !== today).length;
  return (
    <ItemPanel onClose={onClose} label="Spread out today's tasks"
      title={p.evening ? `${p.n} tasks are still on today` : `Today has room for ${nToday} of these ${p.n}`}
      lede={`You have ${p.openMin >= 15 ? `about ${hours(p.openMin)}` : "no time"} open today and ${hours(p.taskMin)} of tasks. Here's where I'd put them.`}
      footer={<><button type="button" className="tk-go" disabled={busy || !moving} onClick={go}>{busy ? "Moving…" : `Move ${moving}`}</button><button type="button" className="tk-plain" disabled={busy} onClick={onLeave}>Leave it as it is</button><span className="sp" /><span className="hint">Undo any of it later</span></>}>
      {groups.map(({ g, rows }) => rows.length ? (
        <section key={g} className={`tk-s sp-g spg-${g}`}>
          <div className="sp-h"><b>{TITLE[g]}</b><i>{rows.length}</i>
            {g === "claude" ? <small>{give.length ? `${give.length} picked` : "Tick the ones to give it"}</small> : g === "none" ? <small>I&apos;ll bring them back when they fit</small> : g === "read" ? <small>Kept with no day</small> : g === "stale" ? <small>Let go</small> : null}
          </div>
          {(all[g] || g === "claude" ? rows : rows.slice(0, g === "none" || g === "read" ? 2 : 3)).map((r) => (
            <SortRow key={r.id} r={r} today={today} picked={g === "claude" ? give.includes(r.id) : null} onPick={() => setGive((s) => (s.includes(r.id) ? s.filter((x) => x !== r.id) : s.length >= 8 ? s : [...s, r.id]))} onSet={(x) => { set(r.id, x); setGive((s) => s.filter((y) => y !== r.id)); }} />
          ))}
          {g !== "claude" && rows.length > (g === "none" || g === "read" ? 2 : 3) ? <button type="button" className="sp-more" onClick={() => setAll({ ...all, [g]: !all[g] })}>{all[g] ? "Show fewer" : `${rows.length - (g === "none" || g === "read" ? 2 : 3)} more`}</button> : null}
        </section>
      ) : null)}
      {err ? <p className="bm-err" role="alert">{err}</p> : null}
    </ItemPanel>
  );
}

function SortRow({ r, today, picked, onPick, onSet }: { r: SpreadRow; today: string; picked: boolean | null; onPick: () => void; onSet: (x: Partial<SpreadRow>) => void }) {
  const [open, setOpen] = useState(false);
  const days = Array.from({ length: 7 }, (_, i) => plusDays(today, i));
  const when = r.bucket === "stale" ? r.why ?? "Out of date" : [r.day && r.day !== today ? weekdayShort(r.day) : null, r.minutes ? len(r.minutes) : null].filter(Boolean).join(" · ");
  const pick = (x: Partial<SpreadRow>) => { setOpen(false); onSet(x); };
  return (
    <div className="sp-r">
      {picked !== null ? <button type="button" className={`tk-c sq${picked ? " on" : ""}`} role="checkbox" aria-checked={picked} aria-label={`Give Claude: ${r.title}`} onClick={onPick}>{picked ? <Icon name="check" size={11} /> : null}</button> : null}
      <button type="button" className="sp-t" title={r.title} onClick={() => openTask(r.key, r.title)}>{r.title}</button>
      <span className="sp-w">
        <button type="button" aria-haspopup="menu" aria-expanded={open} title="Put it somewhere else" onClick={() => setOpen(!open)}>{when || "Change"} <Icon name="chev" size={10} /></button>
        {open ? (
          <PopMenu className="tk-menu sp-menu" label={`Where ${r.title} goes`} onClose={() => setOpen(false)} scroll>
            {days.map((d) => <button key={d} type="button" role="menuitemradio" aria-checked={r.bucket !== "stale" && r.day === d} onClick={() => pick({ bucket: "you", day: d })}>{dayLabel(d)}</button>)}
            <button type="button" role="menuitemradio" aria-checked={r.bucket !== "stale" && !r.day} onClick={() => pick({ bucket: "you", day: null })}>No day</button>
            <hr />
            <button type="button" role="menuitemradio" aria-checked={r.bucket === "stale"} onClick={() => pick({ bucket: "stale", day: null })}>Let it go</button>
          </PopMenu>
        ) : null}
      </span>
    </div>
  );
}

/** One quiet line when something moved by itself, and one question when something keeps moving. Home and the brief. */
export function TaskNewsLines({ news }: { news: TaskNews }) {
  const router = useRouter();
  const [gone, setGone] = useState<string[]>([]);
  const [list, setList] = useState(false);
  const [one, setOne] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const change = useRef<HTMLButtonElement>(null);
  const { moved, stuck, spread } = news;
  const undo = (batch: string) => start(async () => { const { undoTasks } = await import("./actions/tasks"); await undoTasks(batch); router.refresh(); });
  const hide = (batch: string) => { setGone((g) => [...g, batch]); void hideNews(batch).then(() => router.refresh()); };
  const answer = (how: Parameters<typeof answerStuck>[1]) => start(async () => {
    setErr(null);
    const s = stuck!;
    const r = await answerStuck(s.id, how).catch(() => ({ ok: false, line: undefined, batch: undefined }));
    if (!r.ok) { setErr("That didn't work. Open it to try again."); return; }
    setGone((g) => [...g, s.id]);
    if (how === "smaller") openTask(`task:${s.id}`, s.title);
    else if (r.line) sayTask({ line: r.line, batch: r.batch });
    router.refresh();
  });
  return (
    <>
      {spread && !gone.includes(spread.batch) ? (
        <div className="tn"><p>{spread.line}</p><span className="tn-a"><button type="button" disabled={busy} onClick={() => undo(spread.batch)}>Undo</button><button type="button" className="x" aria-label="Hide" onClick={() => hide(spread.batch)}><Icon name="x" size={12} /></button></span></div>
      ) : null}
      {moved && !gone.includes(moved.batch) && !(spread && !gone.includes(spread.batch)) ? (
        <div className="tn">
          <p>{moved.line} <span>{moved.why}</span></p>
          <span className="tn-a">
            <button ref={change} type="button" aria-haspopup="menu" aria-expanded={list || !!one} onClick={() => (moved.tasks.length === 1 ? setOne(moved.tasks[0].id) : setList(!list))}>Change</button>
            <button type="button" disabled={busy} onClick={() => undo(moved.batch)}>Undo</button>
            <button type="button" className="x" aria-label="Hide" onClick={() => hide(moved.batch)}><Icon name="x" size={12} /></button>
            {list ? <PopMenu className="tk-menu tn-menu" label="Which one" onClose={() => setList(false)}>{moved.tasks.map((t) => <button key={t.id} type="button" role="menuitem" onClick={() => { setList(false); setOne(t.id); }}><span className="tk-o">{t.title}</span></button>)}</PopMenu> : null}
            {one ? <DayMenu k={`task:${one}`} anchor={change} onClose={() => setOne(null)} /> : null}
          </span>
        </div>
      ) : null}
      {stuck && !gone.includes(stuck.id) && !(moved && !gone.includes(moved.batch)) && !(spread && !gone.includes(spread.batch)) ? (
        <div className="tn q">
          <p>“<button type="button" className="tn-t" onClick={() => openTask(`task:${stuck.id}`, stuck.title)}>{stuck.title}</button>” has moved {stuck.moves === 3 ? "three" : stuck.moves} times. What&apos;s in the way?</p>
          <span className="tk-chips">
            <button type="button" disabled={busy} onClick={() => answer("smaller")}>{busy ? "One moment…" : "Make it smaller"}</button>
            <GiveClaude id={stuck.id} title={stuck.title} onDone={() => answer("claude")} disabled={busy} />
            <button type="button" disabled={busy} onClick={() => answer("noday")}>No day</button>
            <button type="button" disabled={busy} onClick={() => answer("gone")}>Let it go</button>
            <button type="button" className="quiet" disabled={busy} onClick={() => answer("keep")}>It&apos;s fine</button>
          </span>
          {err ? <p className="bm-err" role="alert">{err}</p> : null}
        </div>
      ) : null}
    </>
  );
}

function GiveClaude({ id, title, onDone, disabled }: { id: string; title: string; onDone: () => void; disabled: boolean }) {
  const [busy, start] = useTransition();
  return <button type="button" disabled={disabled || busy} onClick={() => start(async () => {
    const r = await runSpread([{ id, to: "claude" }]).catch(() => null);
    if (r?.given) { sayTask({ line: `Claude has “${title}” now` }); onDone(); } else sayTask({ line: "Claude couldn't start this one" });
  })}>{busy ? "Giving it…" : "Give to Claude"}</button>;
}
