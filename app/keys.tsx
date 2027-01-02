"use client";
import { openPerson } from "./person";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ask, setTheme } from "./actions";
import { openDelegatePanel } from "./delegatehost";
import "./keys.css";

/**
 * Keyboard shortcuts for the whole app (Dec 11), modeled on Sunsama's: one letter jumps to a page, item keys act
 * on the row you hover or select (↑↓), ↵ opens it in the item panel, ? shows the list, ⌘K jumps anywhere or asks.
 *
 * How item keys reach an item: rows carry data-kr="<id>". A key first clicks a matching [data-k] button inside
 * the selected row (list pages), and otherwise sends a cancelable "bm-item-key" event that <Rows> claims for its
 * own items (or, with the item panel open, for the item in the panel).
 *
 * Nothing fires while typing, while a ⌘/Ctrl/Alt chord is held (except ⌘K and ⌘↵), or in one-by-one triage,
 * which has its own keys.
 */

export type ItemKey = "done" | "reply" | "later" | "waiting" | "dismiss" | "source" | "claude" | "send" | "open";
export type ItemKeyDetail = { id: string | null; k: ItemKey };

// ---- Undo: the last thing done from a list registers how to take it back; Z runs it once.
let undoFn: (() => void) | null = null;
export function setUndo(fn: (() => void) | null) { undoFn = fn; }
/** Take back the last thing, once. */
export function runUndo() { const f = undoFn; undoFn = null; f?.(); }

// ---- Selection (Sunsama's hover-or-select model)
let selId: string | null = null;
const rowsInDom = () => Array.from(document.querySelectorAll<HTMLElement>("[data-kr]")).filter((el) => el.offsetParent !== null && !el.classList.contains("leaving"));
function paint() {
  document.querySelectorAll(".kb-sel").forEach((el) => el.classList.remove("kb-sel"));
  if (!selId) return;
  document.querySelector(`[data-kr="${CSS.escape(selId)}"]`)?.classList.add("kb-sel");
}
/** Rows call this when one opens in the panel, so ↑↓ carry on from there after it closes. */
export function selectRow(id: string | null) { selId = id; if (typeof document !== "undefined") paint(); }

const typing = (t: EventTarget | null) => {
  const a = (t as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
  return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable);
};

// The map, in the cheat sheet's order. `k` is how the key is drawn.
type Short = { label: string; k: string[]; group: "Move around" | "On an item" | "Calendar" | "View" | "Mac app, from any app" };
export const SHORTCUTS: Short[] = [
  { group: "Move around", label: "Home", k: ["H"] },
  { group: "Move around", label: "Brief", k: ["B"] },
  { group: "Move around", label: "Needs you (in Focus or Away: note something)", k: ["N"] },
  { group: "Move around", label: "Waiting on", k: ["⇧", "W"] },
  { group: "Move around", label: "Goals", k: ["O"] },
  { group: "Move around", label: "Calendar", k: ["J"] },
  { group: "Move around", label: "Reading", k: ["⇧", "R"] },
  { group: "Move around", label: "In a newsletter: done, next one / keep for later", k: ["E", "L"] },
  { group: "Move around", label: "Go through one by one", k: ["T"] },
  { group: "Move around", label: "Focus", k: ["F"] },
  { group: "Move around", label: "Focus: previous / next task", k: ["←", "→"] },
  { group: "Move around", label: "In Focus or Away: read something", k: ["R"] },
  { group: "Move around", label: "Step away", k: ["K"] },
  { group: "Move around", label: "Play the brief", k: ["P"] },
  { group: "Move around", label: "Jump anywhere or ask", k: ["⌘", "K"] },
  { group: "On an item", label: "Select", k: ["↑", "↓"] },
  { group: "On an item", label: "Open it", k: ["↵"] },
  { group: "On an item", label: "Close", k: ["Esc"] },
  { group: "On an item", label: "Done", k: ["D"] },
  { group: "On an item", label: "On a task in a list: pick a day", k: ["D"] },
  { group: "On an item", label: "Reply or edit the draft", k: ["R"] },
  { group: "On an item", label: "Send", k: ["⌘", "↵"] },
  { group: "On an item", label: "Later", k: ["L"] },
  { group: "On an item", label: "Waiting on them", k: ["W"] },
  { group: "On an item", label: "In triage: forward the email", k: ["⇧", "F"] },
  { group: "On an item", label: "In triage: save for your next focus", k: ["F"] },
  { group: "On an item", label: "In triage: open or close the email", k: ["↵"] },
  { group: "On an item", label: "In a menu: move, then pick", k: ["↑", "↓", "↵"] },
  { group: "On an item", label: "Dismiss", k: ["X"] },
  { group: "On an item", label: "Open in Gmail or Slack", k: ["G"] },
  { group: "On an item", label: "Hand to Claude Code", k: ["A"] },
  { group: "On an item", label: "Undo", k: ["Z"] },
  { group: "Calendar", label: "Previous / next day", k: ["⇧", "←", "→"] },
  { group: "Calendar", label: "Back to today", k: ["⇧", "Space"] },
  { group: "View", label: "Show or hide the left nav", k: ["<"] },
  { group: "View", label: "Light or dark", k: ["⇧", "L"] },
  { group: "View", label: "This list", k: ["?"] },
  { group: "Mac app, from any app", label: "Bring up Brief Me", k: ["⌃", "⌥", "B"] },
];

const PAGES: Record<string, string> = { h: "/", b: "/brief", n: "/needs", o: "/goals", j: "/calendar" };
const ITEM: Record<string, ItemKey> = { d: "done", c: "done", r: "reply", l: "later", w: "waiting", x: "dismiss", g: "source", a: "claude" };
const OFF = /^\/(login|landing|k\/)/;

function click(sel: string) {
  const el = document.querySelector<HTMLElement>(sel);
  if (el && el.offsetParent !== null) { el.click(); return true; }
  return false;
}

export function Keys() {
  const router = useRouter();
  const path = usePathname();
  const [sheet, setSheet] = useState(false);
  const [bar, setBar] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Re-mark the selection after each page change; rows re-render under it.
  useEffect(() => { selId = null; paint(); }, [path]);

  useEffect(() => {
    if (OFF.test(path)) return;
    // Hover selects, like Sunsama. Only real mouse moves count, so scrolling under a still pointer doesn't.
    let lx = -1, ly = -1;
    const onMove = (e: MouseEvent) => {
      if (e.clientX === lx && e.clientY === ly) return;
      lx = e.clientX; ly = e.clientY;
      const row = (e.target as HTMLElement | null)?.closest?.("[data-kr]") as HTMLElement | null;
      if (row && row.dataset.kr !== selId) { selId = row.dataset.kr!; paint(); }
    };
    const say = (m: string) => { setToast(m); window.setTimeout(() => setToast(null), 1600); };

    const itemKey = (k: ItemKey) => {
      // With the panel open, its item is the one acted on.
      if (document.body.classList.contains("has-ipanel")) {
        window.dispatchEvent(new CustomEvent<ItemKeyDetail>("bm-item-key", { detail: { id: null, k }, cancelable: true }));
        return true;
      }
      const row = selId ? document.querySelector<HTMLElement>(`[data-kr="${CSS.escape(selId)}"]`) : null;
      if (!row) return false;
      // When the row leaves (done, waiting…), the selection moves to the one that takes its place.
      const at = rowsInDom().indexOf(row);
      window.setTimeout(() => {
        const still = selId ? document.querySelector<HTMLElement>(`[data-kr="${CSS.escape(selId)}"]`) : null;
        if (still && still.offsetParent !== null && !still.classList.contains("leaving")) return;
        const rows = rowsInDom();
        if (rows.length) { selId = rows[Math.min(at, rows.length - 1)].dataset.kr!; paint(); }
      }, 800);
      const btn = row.querySelector<HTMLElement>(`[data-k="${k}"]`);
      if (btn) { btn.click(); return true; }
      const claimed = !window.dispatchEvent(new CustomEvent<ItemKeyDetail>("bm-item-key", { detail: { id: selId, k }, cancelable: true }));
      if (claimed) return true;
      // A list row whose panel isn't mounted yet (Needs you): open it, then hand the key to the panel.
      const open = row.querySelector<HTMLElement>('[data-k="open"][aria-haspopup="dialog"]');
      if (open && k !== "open") {
        open.click();
        window.setTimeout(() => window.dispatchEvent(new CustomEvent<ItemKeyDetail>("bm-item-key", { detail: { id: null, k }, cancelable: true })), 120);
        return true;
      }
      return false;
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      // ⌘K works everywhere, even in a text box.
      if (mod && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setSheet(false); setBar((b) => !b); return; }
      if (sheet || bar) return; // they handle their own keys
      if (mod && e.key === "Enter") {
        if (typing(e.target)) return; // the reply box handles its own ⌘↵
        if (document.body.classList.contains("has-ipanel")) { e.preventDefault(); itemKey("send"); }
        return;
      }
      if (mod || e.altKey || typing(e.target)) return;
      if (document.querySelector(".triage")) return; // one-by-one has its own keys
      if (document.querySelector(".ss-scrim, .tri-pop, .hc-sheet, .tr-panel, [role=dialog][aria-modal=true]")) return; // a menu or sheet is up
      const key = e.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;

      if (key === "?") { e.preventDefault(); setSheet(true); return; }
      // Calendar: ⇧← / ⇧→ step a day (or week), ⇧Space back to today.
      if (e.shiftKey && path.startsWith("/calendar")) {
        if (key === "ArrowLeft" && click('[data-k="cal-prev"]')) { e.preventDefault(); return; }
        if (key === "ArrowRight" && click('[data-k="cal-next"]')) { e.preventDefault(); return; }
        if (key === " " && click('[data-k="cal-today"]')) { e.preventDefault(); return; }
      }
      if (e.shiftKey && lower === "w") { e.preventDefault(); router.push("/waiting"); return; }
      if (e.shiftKey && lower === "r") { e.preventDefault(); router.push("/read"); return; }
      if (e.shiftKey && lower === "l") {
        e.preventDefault();
        const dark = document.documentElement.getAttribute("data-theme") === "dark";
        document.documentElement.setAttribute("data-theme", dark ? "light" : "dark");
        const f = new FormData(); f.set("theme", dark ? "light" : "dark");
        setTheme(f).catch(() => null);
        return;
      }
      if (key === "<") { if (click(".rl-pin")) e.preventDefault(); return; }
      if (e.shiftKey) return;
      // Focus: ← / → flip to the previous / next task, same as the arrows beside the title.
      if (key === "ArrowLeft" && click('[data-k="ft-prev"]')) { e.preventDefault(); return; }
      if (key === "ArrowRight" && click('[data-k="ft-next"]')) { e.preventDefault(); return; }

      if (key === "ArrowDown" || key === "ArrowUp") {
        if (document.body.classList.contains("has-ipanel")) return; // the panel steps through its own list
        const rows = rowsInDom();
        if (!rows.length) return;
        e.preventDefault();
        const at = rows.findIndex((r) => r.dataset.kr === selId);
        const next = at < 0 ? (key === "ArrowDown" ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, at + (key === "ArrowDown" ? 1 : -1)));
        selId = rows[next].dataset.kr!; paint();
        rows[next].scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }
      if (key === "Enter") {
        if (!selId || document.body.classList.contains("has-ipanel")) return;
        const a = document.activeElement as HTMLElement | null;
        if (a && a !== document.body && (a.tagName === "BUTTON" || a.tagName === "A")) return; // Enter on a focused button keeps its meaning
        if (itemKey("open")) e.preventDefault();
        return;
      }
      if (lower === "z") {
        if (undoFn) { e.preventDefault(); runUndo(); }
        else say("Nothing to undo");
        return;
      }
      if (PAGES[lower]) { e.preventDefault(); if (path !== PAGES[lower]) router.push(PAGES[lower]); return; }
      if (lower === "t") { e.preventDefault(); router.push("/triage?one"); return; }
      if (lower === "f" || lower === "k") {
        e.preventDefault();
        const mode = lower === "f" ? "focus" : "away";
        const claimed = !window.dispatchEvent(new CustomEvent("bm-stepaway", { detail: { mode }, cancelable: true }));
        if (!claimed) router.push(`/away?mode=${mode}`);
        return;
      }
      if (lower === "p") {
        e.preventDefault();
        if (!click(".orb.solid") && !click(".lp-play") && !click(".listen .play") && !click(".b-listen .play")) router.push("/brief");
        return;
      }
      if (lower === "l" && document.querySelector(".lpk")) return; // Focus: L opens the task list
      // On a task row, D picks a day (Jan 1 2027). Ticking the circle, or D in the panel, checks it off.
      if (lower === "d" && !document.body.classList.contains("has-ipanel") && selId) {
        const day = document.querySelector<HTMLElement>(`[data-kr="${CSS.escape(selId)}"] [data-k="day"]`);
        if (day) { e.preventDefault(); day.click(); return; }
      }
      if (ITEM[lower]) { if (itemKey(ITEM[lower])) e.preventDefault(); }
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("keydown", onKey); };
  }, [path, router, sheet, bar]);

  if (OFF.test(path)) return null;
  return (
    <>
      {sheet ? <Sheet onClose={() => setSheet(false)} /> : null}
      {bar ? <Bar onClose={() => setBar(false)} go={(href) => { setBar(false); router.push(href); }} /> : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </>
  );
}

const Keycaps = ({ k }: { k: string[] }) => <span className="ks-keys">{k.map((x, i) => <kbd key={i}>{x}</kbd>)}</span>;

/** The ? list: searchable, Esc closes. */
function Sheet({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const t = q.trim().toLowerCase();
  const shown = SHORTCUTS.filter((s) => !t || s.label.toLowerCase().includes(t) || s.k.join("").toLowerCase() === t);
  const groups = (["Move around", "On an item", "Calendar", "View", "Mac app, from any app"] as const).map((g) => ({ g, rows: shown.filter((s) => s.group === g) }));
  const cols = [groups.filter((x) => x.g === "Move around"), groups.filter((x) => x.g === "On an item"), groups.filter((x) => x.g !== "Move around" && x.g !== "On an item")];
  return (
    <div className="ks-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ks" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts"
        onKeyDown={(e) => { if (e.key === "Escape" || (e.key === "?" && !q)) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <div className="ks-hd">
          <h2>Keyboard shortcuts</h2>
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search shortcuts" />
        </div>
        {shown.length ? (
          <div className="ks-cols">
            {cols.map((c, i) => (
              <div key={i}>
                {c.filter((x) => x.rows.length).map((x) => (
                  <section key={x.g}>
                    <p className="ks-lab">{x.g}</p>
                    {x.rows.map((s) => <div className="ks-k" key={s.label}><span>{s.label}</span><Keycaps k={s.k} /></div>)}
                  </section>
                ))}
              </div>
            ))}
          </div>
        ) : <p className="ks-none">No shortcut for that yet.</p>}
        <div className="ks-ft">Item keys work on the row you hover or select. Keys rest while you type.</div>
      </div>
    </div>
  );
}

type Cmd = { label: string; k?: string[]; run: () => void };

/** ⌘K: jump to a page, run a shortcut by name, or ask Brief Me whatever you typed. */
function Bar({ onClose, go }: { onClose: () => void; go: (href: string) => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const press = (key: string, shiftKey = false) => { onClose(); window.setTimeout(() => window.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey })), 30); };
  const cmds: Cmd[] = useMemo(() => [
    { label: "Home", k: ["H"], run: () => go("/") },
    { label: "Brief", k: ["B"], run: () => go("/brief") },
    { label: "Needs you", k: ["N"], run: () => go("/needs") },
    { label: "Waiting on", k: ["⇧", "W"], run: () => go("/waiting") },
    { label: "Goals", k: ["O"], run: () => go("/goals") },
    { label: "Add a goal", run: () => go("/goals?add") },
    { label: "Calendar", k: ["J"], run: () => go("/calendar") },
    { label: "Reading", k: ["⇧", "R"], run: () => go("/read") },
    { label: "Go through one by one", k: ["T"], run: () => go("/triage?one") },
    { label: "Focus", k: ["F"], run: () => press("f") },
    { label: "Step away", k: ["K"], run: () => press("k") },
    { label: "Play the brief", k: ["P"], run: () => press("p") },
    { label: "What I know", run: () => go("/settings#rules") },
    { label: "What I learned", run: () => go("/learn") },
    { label: "Settings", run: () => go("/settings") },
    { label: "Light or dark", k: ["⇧", "L"], run: () => press("L", true) },
    { label: "Keyboard shortcuts", k: ["?"], run: () => press("?") },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], []);
  const t = q.trim().toLowerCase();
  const hits = t ? cmds.filter((c) => c.label.toLowerCase().includes(t)) : cmds;
  const rows: Cmd[] = t ? [...hits, { label: `Ask Brief Me: “${q.trim()}”`, run: () => { setAsking(true); setAnswer(null); ask(q.trim()).then((r) => { if ("person" in r && r.person) { openPerson({ name: r.person.name, email: r.person.email }); onClose(); return; } if ("delegate" in r && r.delegate) { openDelegatePanel(String(r.delegate)); onClose(); return; } setAnswer(r.ok && r.answer ? r.answer : r.error ?? "Couldn't answer that"); }).catch(() => setAnswer("Couldn't answer that")).finally(() => setAsking(false)); } }] : hits;
  const cur = Math.min(at, rows.length - 1);
  return (
    <div className="ks-scrim top" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="kb" role="dialog" aria-modal="true" aria-label="Jump anywhere or ask"
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(rows.length - 1, a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
          else if (e.key === "Enter" && rows[cur]) { e.preventDefault(); rows[cur].run(); }
        }}>
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); setAnswer(null); }} placeholder="Jump to a page, or ask anything" aria-label="Jump anywhere or ask" />
        {asking || answer ? (
          <div className="kb-a"><span className="spark" aria-hidden>✦</span><p>{asking ? "Thinking…" : answer}</p></div>
        ) : (
          <ul className="kb-list" role="listbox">
            {rows.map((c, i) => (
              <li key={c.label} role="option" aria-selected={i === cur} className={i === cur ? "on" : ""} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); c.run(); }}>
                <span>{c.label}</span>{c.k ? <Keycaps k={c.k} /> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
