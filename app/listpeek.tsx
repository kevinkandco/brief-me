"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { chooseWork, pickSet } from "./actions";
import { HandLink, claudeState, type BlockRow } from "./focusblock";
import type { PickT } from "./focuspick";
import type { TaskHand } from "@/lib/taskhand";
import type { ClaudeNow } from "@/lib/claudeline";
import "./listpeek.css";

/**
 * Focus, your list on the left (Paper "Pick Focus tasks from the left (Dec 15)", Pa1Q). Kevin: the long list shouldn't
 * drop down under the title; it sits on the left like the meetings peek sits on the right, light and compact. Picking
 * still happens in the main view: the chips under the title are the set you're working on, and + Add here drops a task
 * into them. Every row says where it stands, so what Claude is on (or finished) is one glance away.
 */

const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

/** The hidden fields pickSet reads for one task. */
export function TaskFields({ t, block, op }: { t: PickT; block: string | null; op: "add" | "remove" }) {
  return (
    <>
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="block" value={block ?? ""} />
      <input type="hidden" name="key" value={t.key} />
      <input type="hidden" name="title" value={t.title} />
      <input type="hidden" name="url" value={t.url ?? ""} />
      <input type="hidden" name="source" value={t.source ?? ""} />
      <input type="hidden" name="minutes" value={t.minutes ?? ""} />
    </>
  );
}

/** A few words for where one of Claude's tasks stands, for the right edge of a row. */
function claudeWord(h: TaskHand, cnow: ClaudeNow | null): { word: string; tone: string } {
  const q = cnow?.needs.find((x) => x.loop_id === h.loop_id && x.kind === "question");
  if (q) return { word: "1 question", tone: "ask" };
  if (h.tone === "working") {
    const step = h.line.match(/step \d+ of \d+/)?.[0];
    return { word: h.line.startsWith("Claude starts") ? "starting" : step ?? "working", tone: "working" };
  }
  if (h.tone === "ready") return { word: "ready", tone: "ask" };
  if (h.tone === "failed") return { word: "couldn't finish", tone: "ask" };
  return { word: "done", tone: "done" };
}

/** The set you're working on, as chips under the title. Tap yours to switch to it, × to drop it, + Add to open the list. */
export function PickedChips({ rows, curKey, block, until, onAdd, onPeek }: { rows: BlockRow[]; curKey: string | null; block: string | null; until: string | null; onAdd: () => void; onPeek: (key: string) => void }) {
  const open = rows.filter((r) => r.who === "you" && !r.done);
  const total = open.reduce((s, r) => s + (r.task.minutes ?? 0), 0);
  const left = until ? Math.round((new Date(until).getTime() - Date.now()) / 60_000) : null;
  const short = (t: string) => (t.length > 30 ? `${t.slice(0, 29)}…` : t);
  return (
    <div className="fpk">
      <div className="fpk-chips">
        {rows.map((r) => {
          const now = r.who === "you" && !r.done && r.task.key === curKey;
          if (r.who === "claude" && !r.done && r.hand) {
            const s = claudeState(r);
            return (
              <button type="button" key={r.task.key} className={`fpk-c c t-${s.tone}`} onClick={() => onPeek(r.task.key)} title={`${r.task.title} · ${s.sub}`}>
                <i aria-hidden>✦</i>{short(r.task.title)}<small>{s.tone === "working" ? "Claude" : s.tone === "question" ? "question" : s.tone === "ready" ? "ready" : "Claude"}</small>
              </button>
            );
          }
          if (r.done) return <span key={r.task.key} className="fpk-c done" title={r.task.title}><i aria-hidden>✓</i>{short(r.task.title)}</span>;
          if (r.who === "person") return <span key={r.task.key} className="fpk-c" title={r.hand?.line ?? r.task.title}><i className="fpk-d" aria-hidden />{short(r.task.title)}<small>{r.hand?.line.split(" · ")[0]}</small></span>;
          return (
            <span key={r.task.key} className={`fpk-c${now ? " now" : ""}`}>
              {now ? <span className="fpk-cb" title={r.task.title}><i className="fpk-d" aria-hidden />{short(r.task.title)}{r.task.minutes ? <small>{mins(r.task.minutes)}</small> : null}</span> : (
                <form action={chooseWork}>
                  <input type="hidden" name="op" value="pick" /><input type="hidden" name="title" value={r.task.title} /><input type="hidden" name="key" value={r.task.key} />
                  <input type="hidden" name="source" value={r.task.source ?? ""} /><input type="hidden" name="url" value={r.task.url ?? ""} />
                  {r.task.own ? <input type="hidden" name="own" value="1" /> : null}
                  <button type="submit" className="fpk-cb" title={`Switch to ${r.task.title}`}><i className="fpk-d" aria-hidden />{short(r.task.title)}{r.task.minutes ? <small>{mins(r.task.minutes)}</small> : null}</button>
                </form>
              )}
              {!now && rows.length > 1 ? (
                <form action={pickSet}><TaskFields t={r.task} block={block} op="remove" /><button type="submit" className="fpk-x" aria-label={`Take ${r.task.title} out of this set`}>×</button></form>
              ) : null}
            </span>
          );
        })}
        <button type="button" className="fpk-c add" onClick={onAdd} aria-label="Add from your list (L)">+ Add</button>
      </div>
      {total || left ? (
        <p className="fpk-sum">
          {total ? `About ${mins(total)}` : ""}{total && left && left > 0 ? ` of your ${mins(left)}` : !total && left && left > 0 ? `${mins(left)} left` : ""}
          {rows.length < 2 ? " · add more from your list" : ""}
        </p>
      ) : null}
    </div>
  );
}

type Filter = "all" | "yours" | "claude";

/** The left edge strip, and the light list card that slides in from it. */
export function ListPeek({ open, setOpen, rows, list, more, source, hands, cnow, block, curKey, onOwn }: {
  open: boolean; setOpen: (v: boolean) => void; rows: BlockRow[]; list: PickT[]; more: number; source: string | null;
  hands: Record<string, TaskHand>; cnow: ClaudeNow | null; block: string | null; curKey: string | null; onOwn: () => void;
}) {
  const [hover, setHover] = useState(false);
  // Rendered on the body, like the right panels, so nothing in the Focus column can sit on top of it.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [filter, setFilter] = useState<Filter>("all");
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const on = open || hover;

  // L opens and closes the list; Esc closes it. Not while typing.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "l" && !e.shiftKey) { e.preventDefault(); setOpen(!open); setHover(false); }
      else if (e.key === "Escape" && open) { e.preventDefault(); setOpen(false); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, setOpen]);

  // Claude's tasks: everything handed to Claude from a task list, once each, still going first.
  const seen = new Set<string>();
  const claude = Object.values(hands).filter((h) => h.kind === "claude" && h.title && !seen.has(h.loop_id) && seen.add(h.loop_id));
  const order: Record<string, number> = { ask: 0, working: 1, done: 2 };
  const cl = claude.map((h) => ({ h, ...claudeWord(h, cnow) })).sort((a, b) => order[a.tone] - order[b.tone]);
  const clOpen = cl.filter((c) => c.tone !== "done").length;
  const handed = new Set(claude.map((h) => (h.title ?? "").trim().toLowerCase()));
  const inSet = new Set(rows.flatMap((r) => [r.task.key, r.task.title.toLowerCase()]));
  const restRows = list.filter((p) => !inSet.has(p.key) && !inSet.has(p.title.toLowerCase()) && !handed.has(p.title.trim().toLowerCase()));
  const mine = rows.filter((r) => r.who !== "claude" || r.done);
  const count = rows.length + restRows.length + more;

  const enter = () => { if (hide.current) clearTimeout(hide.current); setHover(true); };
  const leave = () => { hide.current = setTimeout(() => setHover(false), 250); };
  const show = (f: Filter) => filter === "all" || filter === f;

  if (!mounted) return null;
  return createPortal(
    <div className={`lpk${on ? " on" : ""}${open ? " pinned" : ""}`} onMouseEnter={enter} onMouseLeave={leave}>
      <button type="button" className="lpk-trig" aria-label="Your list (L)" aria-expanded={on} onClick={() => { setOpen(!open); setHover(false); }}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d={on ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <div className="lpk-card" role="dialog" aria-label="Your list">
        <div className="lpk-head">
          <span className="lpk-eb">{filter === "claude" ? "Claude · today" : `Today · ${count}`}</span>
          <span className="lpk-f">
            {(["all", "yours", "claude"] as Filter[]).map((f) => (
              <button key={f} type="button" className={`${filter === f ? "on" : ""}${f === "claude" ? " c" : ""}`} onClick={() => setFilter(f)} aria-pressed={filter === f}>
                {f === "all" ? "All" : f === "yours" ? "Yours" : `Claude${clOpen ? ` ${clOpen}` : ""}`}
              </button>
            ))}
            <button type="button" className="lpk-x" aria-label="Close (Esc)" onClick={() => { setOpen(false); setHover(false); }}>×</button>
          </span>
        </div>
        <div className="lpk-body">
          {show("yours") && rows.length > 1 ? (
            <div className="lpk-g">
              <div className="lpk-h set">{block ? "In this block" : "You picked"} · {rows.length}</div>
              {mine.map((r) => {
                const now = r.task.key === curKey && !r.done;
                return (
                  <div key={r.task.key} className={`lpk-r${now ? " now" : ""}${r.done ? " done" : ""}`}>
                    <i className={`lpk-d${r.done ? " ck" : now ? " full" : " set"}`} aria-hidden />
                    <span className="lpk-t">{r.task.title}</span>
                    <small>{r.done ? "done" : now ? "now" : r.who === "person" ? r.hand?.line.split(" · ")[0] : r.task.minutes ? mins(r.task.minutes) : ""}</small>
                  </div>
                );
              })}
            </div>
          ) : null}
          {show("claude") && cl.length ? (
            <div className="lpk-g">
              <div className="lpk-h c">Claude · {clOpen}{cl.length > clOpen ? ` + ${cl.length - clOpen} done` : ""}</div>
              {cl.map(({ h, word, tone }) => (
                <div key={h.loop_id} className={`lpk-r c t-${tone}`}>
                  {tone === "working" ? <i className="lpk-d pulse" aria-hidden /> : tone === "done" ? <i className="lpk-d ck" aria-hidden /> : <i className="lpk-spark" aria-hidden>✦</i>}
                  <HandLink hand={h} task={{ key: h.key, title: h.title!, why: null, source: null, url: null }} label={h.title!} className="lpk-t lpk-b" />
                  <small>{word}</small>
                </div>
              ))}
            </div>
          ) : null}
          {show("yours") && restRows.length ? (
            <div className="lpk-g">
              <div className="lpk-h">{rows.length > 1 ? "Rest of today" : "Today"} · {restRows.length + more}</div>
              {restRows.map((p) => (
                <form key={p.key} action={pickSet} className="lpk-r add">
                  <TaskFields t={p} block={block} op="add" />
                  <i className="lpk-d" aria-hidden />
                  <button type="submit" className="lpk-t lpk-b" title={`Add ${p.title} to what you're working on`}>{p.title}</button>
                  <small className="lpk-m">{p.minutes ? mins(p.minutes) : ""}</small>
                  <small className="lpk-add">+ Add</small>
                </form>
              ))}
              {more ? <p className="lpk-more">{more} more{source ? ` in ${source.charAt(0).toUpperCase()}${source.slice(1)}` : ""}</p> : null}
            </div>
          ) : null}
          {filter === "claude" && !cl.length ? <p className="lpk-more">Nothing handed to Claude today.</p> : null}
        </div>
        {filter !== "claude" ? (
          <div className="lpk-foot">
            <button type="button" onClick={() => { setOpen(false); setHover(false); onOwn(); }}>Write my own</button>
            <form action={chooseWork}><input type="hidden" name="op" value="none" /><button type="submit">No task, just focus</button></form>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
