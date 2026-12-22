"use client";

import "./blockit.css";
import "./blockpanel.css";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ItemPanel, PanelFacts, PanelSection } from "./itempanel";
import { BlockMenu, type ListFrom, type ListTask } from "./blockmenu";
import { HandOffMenu, TaskHandLine, TaskHandoff } from "./taskhand";
import { blockTasksAction, endBlockAction, moveBlockAction, startNow, switchBlockAction, unblock } from "./actions/blocks";
import { chooseWork } from "./actions";
import { allReading, isReadKey } from "@/lib/readkey";
import type { TaskHand } from "@/lib/taskhand";

// Same lookup as lib/taskhand handFor (that file reads the database, so it stays on the server).
const handFor = (hands: Record<string, TaskHand>, key: string, title: string) => {
  const id = key.startsWith("task:") ? key.slice(5) : null;
  return (id ? hands[`id:${id}`] : null) ?? hands[`t:${title.trim().toLowerCase()}`] ?? null;
};

/**
 * A Focus or Away block in the shared right panel (Paper Pa18 E–G, Dec 11). Before it starts: what's in it,
 * in order (drag, ✕, add from your list, hand one to Claude), what Brief Me does while you're in it, and
 * Start now · Change time ▾ · ···. While it runs: progress, tick tasks off (written back to the task tool),
 * what's been held so far, and Open Focus · +15 min · End now.
 */

const TZ = "America/Los_Angeles";
export type BlockTaskP = { key: string; title: string; minutes: number | null; url: string | null; source: string | null };
export type PanelBlock = {
  id: string; mode: "focus" | "away"; start: number; end: number; title: string | null; tasks: BlockTaskP[];
  onCalendar: boolean;
  /** Its mode is on right now (not just its time). */
  on: boolean;
  /** What comes right after: "25 free minutes, then Away at 2:30". */
  after: string | null;
  /** Open stretches later today this block could move to. */
  stretches: { start: number; end: number }[];
};
export type BlockShared = {
  /** Task keys and lowercase titles ticked off in Focus. */
  done: string[];
  /** "6 new things and 14 kept out so far", while a block runs. */
  heldSoFar: string | null;
  hands: Record<string, TaskHand>;
  tasks: ListTask[]; from: ListFrom | null; canWrite: boolean;
};

const hm = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const ampm = (ms: number) => hm(ms).replace(/\s?[AP]M$/, "");
const range = (s: number, e: number) => {
  const a = hm(s), b = hm(e);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
};
const len = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const mins = (a: number, b: number) => Math.round((b - a) / 60_000);
const tool = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : null);
const titleOf = (b: PanelBlock) => {
  if (b.mode === "away") return b.title && !b.tasks.length ? `Away: ${b.title}` : "Away, off your phone";
  if (allReading(b.tasks)) return b.tasks.length > 1 ? `Reading, ${b.tasks.length} newsletters` : `Reading: ${b.tasks[0].title}`;
  if (b.tasks.length > 1) return `Focus, ${b.tasks.length} tasks`;
  if (b.tasks.length === 1) return `Focus: ${b.tasks[0].title}`;
  return b.title ? `Focus: ${b.title}` : "Focus";
};

function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", off); window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  return { open, setOpen, ref };
}

export function BlockPanel({ b, shared, nav, onClose }: {
  b: PanelBlock; shared: BlockShared; onClose: () => void;
  nav?: { pos: number; total: number; prev?: () => void; next?: () => void; label?: string };
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const [order, setOrder] = useState(b.tasks.map((t) => t.key));
  useEffect(() => setOrder(b.tasks.map((t) => t.key)), [b.id, b.tasks]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [pending, go] = useTransition();
  const time = useMenu();
  const more = useMenu();

  const running = b.on && b.start <= now && b.end > now;
  const missed = !running && b.start <= now && b.end > now;
  const focus = b.mode === "focus";
  const length = mins(b.start, b.end);
  const left = Math.max(0, mins(now, b.end));
  const inMin = mins(now, b.start);
  const tasks = order.map((k) => b.tasks.find((t) => t.key === k)).filter((t): t is BlockTaskP => !!t);
  const isDone = (t: BlockTaskP) => ticked.has(t.key) || shared.done.includes(t.key) || shared.done.includes(t.title.toLowerCase());
  const doneN = tasks.filter(isDone).length;
  const current = running ? tasks.find((t) => !isDone(t)) : undefined;
  const planned = tasks.reduce((a, t) => a + (t.minutes ?? 0), 0);
  const allTimed = tasks.length > 0 && tasks.every((t) => t.minutes);
  const fits = !allTimed ? null : planned === length ? "fits exactly" : planned < length ? `${len(length - planned)} to spare` : `runs over by ${len(planned - length)}`;
  const toolName = tool(tasks.find((t) => t.source && !isReadKey(t.key))?.source ?? null);

  const act = (f: () => Promise<{ ok: boolean; error?: string } | unknown>, after?: () => void) => go(async () => {
    setErr(null);
    const r = (await f()) as { ok?: boolean; error?: string } | undefined;
    if (r && r.ok === false) setErr(r.error ?? "Couldn't do that. Try again in a minute.");
    else { after?.(); router.refresh(); }
  });
  const saveOrder = (keys: string[]) => { setOrder(keys); act(() => blockTasksAction(b.id, keys)); };
  const move = (s: number, e: number) => { time.setOpen(false); act(() => moveBlockAction(b.id, s, e)); };
  const tick = (t: BlockTaskP) => {
    if (isDone(t)) return;
    setTicked((x) => new Set(x).add(t.key));
    const f = new FormData(); f.set("op", "done"); f.set("key", t.key); f.set("title", t.title);
    act(() => chooseWork(f));
  };

  // Change time ▾ (Pa18 F): the moves that make sense from here, said with their result.
  const moves: { label: string; small: string; s: number; e: number }[] = [];
  if (!running) {
    moves.push({ label: "Push back 15 min", small: range(b.start + 15 * 60_000, b.end + 15 * 60_000), s: b.start + 15 * 60_000, e: b.end + 15 * 60_000 });
    if (length >= 30) moves.push({ label: "Make it shorter", small: `until ${hm(b.end - 15 * 60_000)}`, s: b.start, e: b.end - 15 * 60_000 });
    moves.push({ label: "Make it longer", small: `until ${hm(b.end + 15 * 60_000)}`, s: b.start, e: b.end + 15 * 60_000 });
    for (const st of b.stretches.filter((x) => x.start >= b.end || x.end <= b.start).slice(0, 2)) {
      const e = Math.min(st.end, st.start + length * 60_000);
      moves.push({ label: `Move to the ${ampm(st.start)} stretch`, small: range(st.start, e), s: st.start, e });
    }
  }

  const eyebrow = running
    ? <><i className="bp-dot" aria-hidden />{focus ? "Focus" : "Away"} · on now · {len(left)} left</>
    : missed ? <>{focus ? "Focus" : "Away"} · not on right now · {len(left)} left</> : <>Auto {b.mode} · {inMin <= 0 ? "starting" : inMin < 60 ? `starts by itself in ${inMin} min` : `starts by itself at ${hm(b.start)}`}</>;
  const lede = [range(b.start, b.end), running && focus && tasks.length ? `${doneN} of ${tasks.length} done` : len(length), !running && b.onCalendar ? "busy on your calendar" : null].filter(Boolean).join(" · ");

  const footer = (
    <div className="pp-footbar bp-foot">
      {running ? (
        <>
          <Link className="bp-go" href="/">{focus ? (allReading(tasks) && tasks.length ? "Open Reading" : "Open Focus") : "Open Away"}</Link>
          <button type="button" className="bp-btn" disabled={pending} onClick={() => move(b.start, b.end + 15 * 60_000)}>+15 min</button>
          <button type="button" className="bp-btn" disabled={pending} onClick={() => go(async () => { await endBlockAction(b.id); })}>End now</button>
        </>
      ) : (
        <button type="button" className="bp-go" disabled={pending} onClick={() => act(() => startNow(b.id), () => { router.push("/"); router.refresh(); })}>{missed ? `Start ${focus ? "Focus" : "Away"} now` : "Start now"}</button>
      )}
      {moves.length ? (
        <div className="bp-mw" ref={time.ref}>
          <button type="button" className="bp-btn" aria-haspopup="menu" aria-expanded={time.open} disabled={pending} onClick={() => time.setOpen(!time.open)}>Change time <span aria-hidden>▾</span></button>
          {time.open ? (
            <div className="bp-menu" role="menu">
              {moves.map((m) => <button key={m.label} type="button" role="menuitem" className="h2-mi" onClick={() => move(m.s, m.e)}>{m.label}<small>{m.small}</small></button>)}
            </div>
          ) : null}
        </div>
      ) : null}
      {!running ? (
        <div className="bp-mw" ref={more.ref}>
          <button type="button" className="bp-btn bp-dots" aria-label="More" aria-haspopup="menu" aria-expanded={more.open} disabled={pending} onClick={() => more.setOpen(!more.open)}>···</button>
          {more.open ? (
            <div className="bp-menu" role="menu">
              <button type="button" role="menuitem" className="h2-mi" onClick={() => { more.setOpen(false); act(() => switchBlockAction(b.id)); }}>{focus ? "Make it Away" : "Make it Focus"}<small>{focus ? "Off your phone instead; tasks are kept" : "Work on something instead"}</small></button>
              <button type="button" role="menuitem" className="h2-mi danger" onClick={() => { more.setOpen(false); act(() => unblock(b.id), onClose); }}>Remove<small>Takes it off your calendars too</small></button>
            </div>
          ) : null}
        </div>
      ) : null}
      {err ? <span className="bm-err">{err}</span> : null}
    </div>
  );

  return (
    <ItemPanel onClose={onClose} label={titleOf(b)} nav={nav} eyebrow={eyebrow} tone={running ? "green" : undefined} title={titleOf(b)} lede={lede} footer={footer}>
      {running && focus && tasks.length ? <div className="bp-bar" aria-hidden><i style={{ width: `${Math.round((doneN / tasks.length) * 100)}%` }} /></div> : null}

      {focus ? (
        <PanelSection label={running ? "Your tasks" : tasks.length > 1 ? "In this block · in order" : "In this block"}
          aside={!running && tasks.length ? `${len(planned)} of ${len(length)}${fits ? ` · ${fits}` : ""}` : undefined}>
          {tasks.length ? (
            <ol className={`bp-tasks${running ? " run" : ""}`}>
              {tasks.map((t, i) => {
                const done = isDone(t);
                const hand = handFor(shared.hands, t.key, t.title);
                return (
                  <li key={t.key} className={`${done ? "done" : ""}${current?.key === t.key ? " now" : ""}${drag === i ? " drag" : ""}`}
                    draggable={!running && tasks.length > 1} onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => { if (drag !== null) e.preventDefault(); }}
                    onDrop={(e) => { e.preventDefault(); if (drag === null || drag === i) return; const k = [...order]; const [x] = k.splice(drag, 1); k.splice(i, 0, x); setDrag(null); saveOrder(k); }}>
                    <div className="bp-t">
                      {running ? (
                        <button type="button" className={`bp-ck${done ? " on" : ""}`} aria-label={done ? `${t.title} is done` : `Mark ${t.title} done`} disabled={done || pending} onClick={() => tick(t)}>{done ? "✓" : ""}</button>
                      ) : <><span className="bp-grip" aria-hidden>⋮⋮</span><span className="bp-n">{i + 1}</span></>}
                      {isReadKey(t.key) ? <Link className="bp-tt" href={t.url ?? "/read"}>{t.title}</Link> : t.url ? <a className="bp-tt" href={t.url} target="_blank" rel="noreferrer">{t.title}</a> : <span className="bp-tt">{t.title}</span>}
                      {current?.key === t.key ? <span className="bp-now">Now</span> : null}
                      {!running && t.source ? <span className="bp-src">{t.source}</span> : null}
                      {t.minutes ? <span className="bp-min">{len(t.minutes)}</span> : null}
                      {!done ? (
                        <span className="bp-hov">
                          {isReadKey(t.key) ? null : <><ClaudeHand t={t} context={`In your ${hm(b.start)} focus block`} />
                          <HandOffMenu task={t} variant="dots" context={`In your ${hm(b.start)} focus block`} /></>}
                          {!running ? <button type="button" className="bp-x" aria-label={`Take ${t.title} out of this block`} disabled={pending} onClick={() => saveOrder(order.filter((k) => k !== t.key))}>✕</button> : null}
                        </span>
                      ) : null}
                    </div>
                    {hand ? <div className="bp-hand"><TaskHandLine hand={hand} task={t} /></div> : null}
                  </li>
                );
              })}
            </ol>
          ) : <p className="ev-quiet">No task picked. Focus holds what can wait either way.</p>}
          {!running ? (
            <div className="bp-add">
              {shared.tasks.length ? <button type="button" className="bp-link" onClick={() => setAdding(true)}>+ Add from your list</button> : null}
              {tasks.length ? <span className="bp-hint">{allReading(tasks) ? "On hover: drag · ✕ remove" : "On hover: drag · ✦ hand to Claude · ✕ remove"}</span> : null}
            </div>
          ) : toolName ? <p className="bp-hint">Ticking one off also marks it done in {toolName}.</p> : null}
          {adding ? (
            <span className="bl-keep">
              <BlockMenu hideButton open onClose={() => setAdding(false)} slot={{ start: Math.max(b.start, Date.now()), end: b.end, mode: "focus" }}
                canWrite={shared.canWrite} tasks={shared.tasks} from={shared.from} replace={b.id} initial={tasks.map((t) => t.key)} hands={shared.hands} />
            </span>
          ) : null}
        </PanelSection>
      ) : !running ? (
        <PanelSection label={`At ${hm(b.start)}`}>
          <p className="bp-p">Brief Me switches to Away on its own. Your Mac shows the Away screen and your phone stays quiet. You don&apos;t need to do anything.</p>
        </PanelSection>
      ) : null}

      {running ? (
        <PanelSection label="Held so far" rule>
          <p className="bp-p">{shared.heldSoFar ?? "Nothing has come in yet."} It all waits for a short brief at {hm(b.end)}.</p>
        </PanelSection>
      ) : (
        <PanelSection label="While you're in it" rule>
          <PanelFacts rows={[
            ["I hold", focus ? `Email, Slack and anything that can wait. It lands in a short brief at ${hm(b.end)}.` : "Everything that can wait, including Slack and calls from people not on your list."],
            ["Gets through", `Only what can't wait: sign-in codes, the people you said always matter, and anything due before ${hm(b.end)}.`],
            [focus ? "After" : "When back", b.after ?? (focus ? "Nothing else is planned." : "A short welcome-back brief, audio ready.")],
          ]} />
        </PanelSection>
      )}
    </ItemPanel>
  );
}

/** "✦" on hover: straight to handing this task to Claude (the ··· beside it has both choices). */
function ClaudeHand({ t, context }: { t: BlockTaskP; context: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="bp-cl" title="Hand to Claude" aria-label={`Hand ${t.title} to Claude`} onClick={() => setOpen(true)}>✦</button>
      {open ? <TaskHandoff task={t} kind="claude" context={context} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Opens the panel from ?blk=<id> on home or Calendar, and closes back to the page. */
export function BlockFromQuery({ blocks, shared }: { blocks: PanelBlock[]; shared: BlockShared }) {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const id = sp.get("blk");
  const i = id ? blocks.findIndex((x) => x.id === id) : -1;
  if (i < 0) return null;
  const sel = id!.replace(/[^\w-]/g, "");
  const go = (k: string | null) => {
    const q = new URLSearchParams(sp.toString());
    q.delete("ev");
    if (k) q.set("blk", k); else q.delete("blk");
    const s = q.toString();
    router.replace(`${path}${s ? `?${s}` : ""}`, { scroll: false });
  };
  return (
    <>
      <style>{`[data-blk="${sel}"]>.lr-main,[data-blk="${sel}"].h2-r{background:var(--mint2);border-radius:8px}`}</style>
      <BlockPanel b={blocks[i]} shared={shared} onClose={() => go(null)}
        nav={blocks.length > 1 ? { pos: i + 1, total: blocks.length, label: "Blocks", prev: i > 0 ? () => go(blocks[i - 1].id) : undefined, next: i < blocks.length - 1 ? () => go(blocks[i + 1].id) : undefined } : undefined} />
    </>
  );
}
