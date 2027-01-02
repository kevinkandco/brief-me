"use client";

import "./blockit.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { blockTime } from "./actions/blocks";
import { Icon } from "./icons";
import { allReading, isReadKey } from "@/lib/readkey";
import { HandOffMenu, TaskHandLine } from "./taskhand";
import { DayButton, isTaskKey, openTask } from "./tasks";
import type { TaskHand } from "@/lib/taskhand";

/** One task you could put in a block. `pick` = the brief's (or task tool's) best fit. */
const canHand = (t: { key: string }) => t.key.startsWith("task:") || t.key.startsWith("loop:");
const handFor = (hands: Record<string, TaskHand> | undefined, t: { key: string; title: string }) => {
  if (!hands) return null;
  const id = t.key.startsWith("task:") ? t.key.slice(5) : null;
  return (id ? hands[`id:${id}`] : null) ?? hands[`t:${t.title.trim().toLowerCase()}`] ?? null;
};

export type ListTask = { key: string; title: string; minutes: number | null; url: string | null; source: string | null; project?: string | null; rolled?: number | null; pick?: boolean; /** No day yet, offered because it fits. */ noDay?: boolean };
export type BlockOption = { key: string; title: string; sub: string | null; minutes: number | null; url: string | null };
export type BlockSlot = { start: number; end: number; mode: "focus" | "away"; options?: BlockOption[] };
/** Where the list came from, for the header link ("21 open in Sunsama ↗"). */
export type ListFrom = { n: number; source: string | null; href: string | null };

const TZ = "America/Los_Angeles";
const hm = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ (AM|PM)$/, "");
const len = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const mins = (a: number, b: number) => Math.round((b - a) / 60_000);
const SOURCE_HOME: Record<string, string> = { Sunsama: "https://app.sunsama.com", Todoist: "https://todoist.com/app", Notion: "https://www.notion.so" };

/** Tell the row that a block was just made, so it can offer Undo for a few seconds. */
export const FRESH_KEY = "bm_fresh";
export function markFresh(id: string) {
  try { sessionStorage.setItem(FRESH_KEY, JSON.stringify({ id, at: Date.now() })); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(FRESH_KEY, { detail: id }));
}

/**
 * "Block it" (Paper Pa17, Dec 11). On desktop it opens ONE column on the page background, right of the home
 * column, with no box: your tasks grouped by what fits, circles to tick several, and a footer that blocks
 * them in one go. Clicking a title blocks that task alone. Under ~1200px (and on the phone) the same list
 * opens as a bottom sheet. Read only: the tasks stay in your task tool.
 */
export function BlockMenu({ slot, canWrite, label = "Block it", compact = false, tasks, from, replace, initial, open: openProp, onClose, hideButton = false, hands }: {
  slot: BlockSlot; canWrite: boolean; label?: string; compact?: boolean; tasks?: ListTask[]; from?: ListFrom | null;
  /** Where handed-off tasks stand (lib/taskhand taskHands), for the one line under each row. */
  hands?: Record<string, TaskHand>;
  /** Edit ▾ › Change tasks: swap this block for the new one. */
  replace?: string; initial?: string[]; open?: boolean; onClose?: () => void; hideButton?: boolean;
}) {
  const controlled = openProp !== undefined;
  const [openState, setOpen] = useState(false);
  const open = controlled ? !!openProp : openState;
  const close = useCallback(() => { if (controlled) onClose?.(); else setOpen(false); }, [controlled, onClose]);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const btn = useRef<HTMLButtonElement>(null);

  // Without a full list (Brief's day strip), fall back to the slot's suggested options.
  const list: ListTask[] = useMemo(() => tasks ?? (slot.options ?? []).map((o) => ({ key: o.key, title: o.title, minutes: o.minutes, url: o.url, source: null, pick: true })), [tasks, slot.options]);

  const hold = (mode: "focus" | "away", picked: ListTask[], whole = false) => start(async () => {
    setErr(null);
    const total = picked.reduce((a, t) => a + (t.minutes ?? 0), 0);
    // Tasks with estimates get just that long (at least 15 min), so the rest stays free. Over the stretch: end with it.
    const end = !whole && picked.length && (total >= 15 || (total && allReading(picked))) ? Math.min(slot.end, slot.start + Math.max(15, total) * 60_000) : slot.end;
    const r = await blockTime({
      mode, start: new Date(slot.start).toISOString(), end: new Date(end).toISOString(), title: picked[0]?.title ?? null,
      tasks: picked.map((t) => ({ key: t.key, title: t.title, url: t.url, minutes: t.minutes, source: t.source })), replace: replace ?? null,
    });
    if (!r.ok) { setErr("error" in r ? r.error : "Couldn't block it"); return; }
    markFresh(r.id);
    close();
  });

  return (
    <div className={`bm${compact ? " compact" : ""}`}>
      {hideButton ? null : (
        <button type="button" ref={btn} className={`bm-btn${open ? " on" : ""}`} aria-haspopup="dialog" aria-expanded={open} disabled={pending} onClick={() => (open ? close() : setOpen(true))}>
          {pending ? "Blocking…" : label} <Icon name="chev" size={12} />
        </button>
      )}
      {open ? <BlockList slot={slot} list={list} from={from ?? null} canWrite={canWrite} anchor={btn} pending={pending} err={err} onClose={close} onHold={hold} initial={initial} hands={hands} /> : null}
      {err && !open ? <span className="bm-err">{err}</span> : null}
    </div>
  );
}

type Place = { kind: "side"; left: number; top: number } | { kind: "sheet" };

function BlockList({ slot, list, from, canWrite, anchor, pending, err, onClose, onHold, initial, hands }: {
  hands?: Record<string, TaskHand>;
  slot: BlockSlot; list: ListTask[]; from: ListFrom | null; canWrite: boolean; anchor: React.RefObject<HTMLButtonElement | null>; pending: boolean; err: string | null;
  onClose: () => void; onHold: (mode: "focus" | "away", picked: ListTask[], whole?: boolean) => void; initial?: string[];
}) {
  const [place, setPlace] = useState<Place | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>(() => (initial ?? []).filter((k) => list.some((t) => t.key === k)));
  const panel = useRef<HTMLDivElement>(null);

  // Beside the home column when there's room for it, else a bottom sheet.
  useLayoutEffect(() => {
    const measure = () => {
      const col = document.querySelector(".calmhome") as HTMLElement | null;
      const w = window.innerWidth;
      if (col && w > 760 && window.matchMedia("(hover: hover)").matches) {
        const r = col.getBoundingClientRect();
        const left = r.right + 56;
        if (w - left >= 340 + 24) {
          const b = anchor.current?.getBoundingClientRect();
          const rest = document.querySelector(".h2-rest") as HTMLElement | null;
          const want = (rest?.getBoundingClientRect().top ?? b?.top ?? 200) - 8;
          const top = Math.max(72, Math.min(want, window.innerHeight - 490));
          setPlace({ kind: "side", left: left + window.scrollX, top: top + window.scrollY });
          return;
        }
      }
      setPlace({ kind: "sheet" });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [anchor]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      // A hand-off panel opened from a row lives outside the list: working in it keeps the list open.
      if ((t as HTMLElement).closest?.(".bl-keep, [role=dialog], .tr-scrim, .ip-root, .tk-toast")) return;
      onClose();
    };
    window.addEventListener("keydown", esc);
    document.addEventListener("mousedown", off);
    return () => { window.removeEventListener("keydown", esc); document.removeEventListener("mousedown", off); };
  }, [onClose, anchor]);

  // The sheet: lock the page behind it and close on a swipe down.
  const sheet = place?.kind === "sheet";
  useEffect(() => {
    if (!sheet) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [sheet]);
  const drag = useRef<number | null>(null);
  const [dy, setDy] = useState(0);

  const stretch = mins(slot.start, slot.end);
  const byKey = new Map(list.map((t) => [t.key, t]));
  const picked = sel.map((k) => byKey.get(k)).filter((t): t is ListTask => !!t);
  const total = picked.reduce((a, t) => a + (t.minutes ?? 0), 0);
  const left = stretch - total;
  const over = left < 0;
  const end = picked.length && (total >= 15 || (total && allReading(picked))) ? Math.min(slot.end, slot.start + Math.max(15, total) * 60_000) : slot.end;
  const range = (e: number) => `${hm(slot.start)}–${hm(e)}`;

  const needle = q.trim().toLowerCase();
  // Newsletters you picked sit together above your tasks, as one row until you want to choose.
  const reads = list.filter((t) => isReadKey(t.key));
  const [which, setWhich] = useState(false);
  const readMin = reads.reduce((n, t) => n + (t.minutes ?? 0), 0);
  const readOn = reads.filter((t) => sel.includes(t.key)).length;
  const toggleReads = () => setSel((s) => (readOn ? s.filter((k) => !isReadKey(k)) : [...s, ...reads.map((t) => t.key)].slice(0, 12)));
  const work = list.filter((t) => !isReadKey(t.key));
  const shown = needle ? list.filter((t) => t.title.toLowerCase().includes(needle) || (t.project ?? "").toLowerCase().includes(needle)) : work;
  const waiting = needle ? [] : shown.filter((t) => t.noDay);
  const best = needle ? [] : shown.filter((t) => t.pick && (!t.minutes || t.minutes <= stretch)).slice(0, 3);
  const others = shown.filter((t) => !best.includes(t) && !waiting.includes(t));
  // A ticked task sits with what fits; the rest is measured against what is left.
  const room = (t: ListTask) => (sel.includes(t.key) ? Infinity : Math.max(0, left));
  const fits = others.filter((t) => t.minutes && t.minutes <= room(t));
  const longer = others.filter((t) => t.minutes && t.minutes > room(t));
  const noEst = others.filter((t) => !t.minutes);
  const leftLabel = !picked.length ? "Fits this stretch" : left > 0 ? `Fits the ${len(left)} left` : "Picked";
  const groups: [string, ListTask[], string?][] = [
    ["Best fit for this stretch", best],
    [needle ? "Matches" : leftLabel, fits],
    [picked.length ? "Longer than what's left" : "Longer than this stretch", longer, "dim"],
    ["No estimate", noEst],
    ["No day yet, and it fits", waiting.filter((t) => (t.minutes ?? 30) <= room(t))],
  ];

  const toggle = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const mode = slot.mode;
  const primary = picked.length
    ? `Block ${range(end)}${picked.every((t) => isReadKey(t.key)) ? " to read" : picked.length > 1 ? ` for these ${picked.length}` : ""}`
    : mode === "away" ? `Away ${range(slot.end)}` : `Focus ${range(slot.end)}, no task`;
  const home = from?.source ? from.href ?? SOURCE_HOME[from.source] ?? null : null;

  if (!place) return null;
  const body = (
    <div ref={panel} role="dialog" aria-label={`Block ${range(slot.end)}`}
      className={`bl ${place.kind === "side" ? "bl-side" : "bl-sheet"}`}
      style={place.kind === "side" ? { left: place.left, top: place.top } : dy ? { transform: `translateY(${dy}px)` } : undefined}>
      {place.kind === "sheet" ? (
        <div className="bl-grab" aria-hidden
          onTouchStart={(e) => { drag.current = e.touches[0].clientY; }}
          onTouchMove={(e) => { if (drag.current != null) setDy(Math.max(0, e.touches[0].clientY - drag.current)); }}
          onTouchEnd={() => { if (dy > 80) onClose(); setDy(0); drag.current = null; }}><i /></div>
      ) : null}
      <div className="bl-h">
        <span className="bl-e">Block {range(slot.end)}</span>
        {from && from.n ? (home ? <a className="bl-src" href={home} target="_blank" rel="noreferrer">{from.n} open in {from.source} ↗</a> : <span className="bl-src">{from.n} on today&apos;s list</span>) : null}
        {place.kind === "sheet" ? <button type="button" className="bl-x" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button> : null}
      </div>
      {work.length > 6 ? (
        <label className="bl-q"><Icon name="search" size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task on today's list" aria-label="Find a task" /></label>
      ) : null}
      <div className="bl-scroll">
        {reads.length && !needle ? (
          <div className="bl-g">
            <div className="bl-gl bl-read">Reading</div>
            <div className={`bl-r${readOn ? " on" : ""}`}>
              <button type="button" className="bl-c" role="checkbox" aria-checked={readOn === reads.length ? true : readOn ? "mixed" : false} aria-label="Read the newsletters you picked" onClick={toggleReads}>{readOn ? <Icon name="check" size={11} /> : null}</button>
              <button type="button" className="bl-t" disabled={pending} title="Block time for these" onClick={() => onHold("focus", (readOn ? reads.filter((t) => sel.includes(t.key)) : reads).slice(0, 12))}>{reads.length === 1 ? `Read ${reads[0].title}` : `Read ${readOn && readOn < reads.length ? `${readOn} of ${reads.length}` : reads.length} newsletters`}</button>
              {reads.length > 1 ? <button type="button" className="bl-which" aria-expanded={which} onClick={() => setWhich(!which)}>{which ? "Hide" : "Pick which"}</button> : null}
              <span className="bl-m">{readMin ? len(readMin) : ""}</span>
            </div>
            {reads.length > 1 && !which ? <p className="bl-rs">{reads.slice(0, 2).map((t) => t.title).join(", ")}{reads.length > 2 ? ` +${reads.length - 2}` : ""}</p> : null}
            {which ? reads.map((t) => {
              const on = sel.includes(t.key);
              return (
                <div key={t.key} className={`bl-r bl-in${on ? " on" : ""}`}>
                  <button type="button" className="bl-c" role="checkbox" aria-checked={on} aria-label={`${on ? "Untick" : "Tick"} ${t.title}`} onClick={() => toggle(t.key)}>{on ? <Icon name="check" size={11} /> : null}</button>
                  <button type="button" className="bl-t" onClick={() => toggle(t.key)}>{t.title}</button>
                  <span className="bl-m">{t.minutes ? len(t.minutes) : ""}</span>
                </div>
              );
            }) : null}
          </div>
        ) : null}
        {groups.map(([name, rows, dim]) => rows.length ? (
          <div key={name} className={`bl-g${dim ? " dim" : ""}`}>
            <div className="bl-gl">{name}</div>
            {rows.map((t) => {
              const on = sel.includes(t.key);
              const sub = [t.project, t.source].filter(Boolean).join(" · ");
              return (
                <div key={t.key} className="bl-rw">
                <div className={`bl-r${on ? " on" : ""}`} data-kr={t.key}>
                  <button type="button" className="bl-c" role="checkbox" aria-checked={on} aria-label={`${on ? "Untick" : "Tick"} ${t.title}`} onClick={() => toggle(t.key)}>{on ? <Icon name="check" size={11} /> : null}</button>
                  <button type="button" className="bl-t" title={`Block ${t.minutes ? len(t.minutes) : "this stretch"} for this one${sub ? ` · ${sub}` : ""}`} disabled={pending} onClick={() => onHold("focus", [t])}>{t.title}</button>
                  {t.rolled && t.rolled >= 2 ? <span className="bl-old">{t.rolled} days</span> : null}
                  <DayButton k={t.key} />
                  {canHand(t) && !handFor(hands, t) ? (
                    <HandOffMenu variant="dots" task={{ key: t.key, title: t.title, source: t.source, url: t.url, minutes: t.minutes }}
                      extra={<>{isTaskKey(t.key) ? <button type="button" role="menuitem" onClick={() => openTask(t.key, t.title)}><span>Open the task</span></button> : null}{t.url ? <a role="menuitem" href={t.url} target="_blank" rel="noreferrer"><span>Open in {t.source ? t.source.charAt(0).toUpperCase() + t.source.slice(1) : "your list"} ↗</span></a> : null}</>} />
                  ) : null}
                  <span className="bl-m">{t.minutes ? len(t.minutes) : ""}</span>
                </div>
                {handFor(hands, t) ? <TaskHandLine hand={handFor(hands, t)!} task={{ key: t.key, title: t.title, source: t.source, url: t.url, minutes: t.minutes }} /> : null}
                </div>
              );
            })}
          </div>
        ) : null)}
        {!shown.length && (needle || !reads.length) ? <p className="bl-none">{needle ? "Nothing on today's list matches." : "Nothing on today's list. Block it without a task below."}</p> : null}
      </div>
      <div className="bl-foot">
        {picked.length ? (
          <div className={`bl-tray${over ? " over" : ""}`}>
            <span>{picked.length} picked</span>
            <i className="bl-bar" aria-hidden><b style={{ width: `${Math.min(100, (total / Math.max(1, stretch)) * 100)}%` }} /></i>
            <span className="bl-sum">{len(total)} / {len(stretch)}</span>
          </div>
        ) : null}
        {over ? <p className="bl-over">{len(-left)} more than this stretch. Focus ends at {hm(slot.end)} and the rest stays on your list.</p> : null}
        <div className="bl-acts">
          <button type="button" className="bl-go" disabled={pending} onClick={() => onHold(picked.length ? "focus" : mode, picked)}>{pending ? "Blocking…" : primary}</button>
          {picked.length || mode === "away" ? <button type="button" className="bl-gh" disabled={pending} onClick={() => onHold("focus", [], true)}>Focus</button> : null}
          {mode === "focus" || picked.length ? <button type="button" className="bl-gh" disabled={pending} onClick={() => onHold("away", [], true)}>Away</button> : null}
        </div>
        <p className="bl-note">{canWrite && picked.length && picked.every((t) => isReadKey(t.key)) ? "On your calendar as “Reading”. The first one opens when it starts." : canWrite ? "Busy on your calendars. Starts by itself. Delete the event to cancel." : "Held here. Reconnect Google to put it on your calendar."}</p>
        {err ? <p className="bm-err">{err}</p> : null}
      </div>
    </div>
  );
  return createPortal(place.kind === "sheet" ? <div className="bl-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>{body}</div> : body, document.body);
}
