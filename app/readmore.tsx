"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { addIssueAction, alwaysQuietAction, dropIssueAction, openIssueAction } from "./actions/reading";
import type { Found, Issue } from "@/lib/readmore";
import "./readmore.css";

/**
 * More to read (Dec 22, Paper Pa20): add any issue by hand, everything from this week, past issues from one sender,
 * and a search across your newsletters. The same pieces sit in the Focus and Away card, on Reading, and at the end of
 * a newsletter. Adding never touches the mode you're in or what you're focusing on.
 */

const TZ = "America/Los_Angeles";
const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const daysAgo = (iso: string) => Math.round((Date.parse(ymd(new Date())) - Date.parse(ymd(new Date(iso)))) / 86_400_000);
export const thisWeek = (i: { at: string }) => Date.now() - Date.parse(i.at) < 7 * 86_400_000;
/** "Today", "Sunday", "Dec 8", "Dec 8, 2025". */
export function dayOf(iso: string) {
  const n = daysAgo(iso), d = new Date(iso);
  if (n <= 0) return "Today";
  if (n === 1) return "Yesterday";
  if (n < 7) return d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(ymd(d).slice(0, 4) !== ymd(new Date()).slice(0, 4) ? { year: "numeric" } : {}), timeZone: TZ });
}
export function byDay<T extends { at: string }>(items: T[]) {
  const out: { day: string; items: T[] }[] = [];
  for (const i of items) { const day = dayOf(i.at); if (out.at(-1)?.day === day) out.at(-1)!.items.push(i); else out.push({ day, items: [i] }); }
  return out;
}
/** How often they write, from the gaps between issues. Nothing when there's too little to tell. */
function pace(items: Issue[]) {
  const at = items.map((i) => Date.parse(i.at));
  if (at.length < 4) return null;
  const gap = at.slice(1).map((t, i) => (at[i] - t) / 86_400_000).sort((a, b) => a - b)[Math.floor((at.length - 1) / 2)];
  return gap < 1.6 ? "Writes most days" : gap < 5 ? "Writes a few times a week" : gap < 10 ? "Writes about every week" : gap < 19 ? "Writes about every two weeks" : gap < 45 ? "Writes about once a month" : "Writes now and then";
}

// ---- Asking for more ------------------------------------------------------------------------------------

const OOPS = "Couldn't reach Gmail. Try again in a minute.";
async function ask<T>(q: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`/read/more?${q}`, { signal });
  // Signed out, it answers with the sign-in page.
  const j = (r.headers.get("content-type") ?? "").includes("json") ? ((await r.json()) as T & { error?: string }) : null;
  if (!r.ok || !j) throw new Error(j?.error ?? OOPS);
  return j;
}
/** The last answers, so going back is instant. They're checked again each time. */
const kept = new Map<string, unknown>();
export function useMore<T>(q: string | null) {
  const [got, setGot] = useState<{ q: string; data: T | null; error: string | null } | null>(null);
  const [n, again] = useState(0);
  useEffect(() => {
    if (!q) return;
    const c = new AbortController();
    ask<T>(q, c.signal).then((data) => { if (kept.size > 30) kept.clear(); kept.set(q, data); setGot({ q, data, error: null }); })
      .catch((e: Error) => { if (!c.signal.aborted) setGot({ q, data: null, error: e instanceof TypeError ? OOPS : e.message }); });
    return () => c.abort();
  }, [q, n]);
  const mine = got?.q === q ? got : null;
  const data = mine?.data ?? (q ? (kept.get(q) as T | undefined) : undefined) ?? null;
  return { data, error: data ? null : mine?.error ?? null, retry: () => { setGot(null); again((x) => x + 1); } };
}

// ---- Adding ---------------------------------------------------------------------------------------------

type Pick = { thread: string; account: string | null; title: string };
export type Adds = ReturnType<typeof useAdds>;
/** + and Added, shown right away. The page behind catches up once you've stopped tapping. */
export function useAdds(after?: (thread: string) => Promise<unknown>) {
  const router = useRouter();
  const [set, setSet] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [say, setSay] = useState<{ text: string; undo: Pick | null } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(0);
  const latest = useRef({ refresh: router.refresh, after });
  useEffect(() => { latest.current = { refresh: router.refresh, after }; });
  const settle = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; if (!busy.current) latest.current.refresh(); }, 1200);
  }, []);
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); latest.current.refresh(); } }, []);
  useEffect(() => { if (!say) return; const t = setTimeout(() => setSay(null), 6000); return () => clearTimeout(t); }, [say]);

  const put = (t: string, on: boolean) => setSet((m) => new Map(m).set(t, on));
  const change = async (i: Pick, on: boolean) => {
    put(i.thread, on); busy.current++;
    const r = await (on ? addIssueAction({ thread: i.thread, account: i.account }) : dropIssueAction(i.thread)).catch(() => ({ ok: false as const, error: "That didn't go through. Try again in a minute." }));
    if (!r.ok) { put(i.thread, !on); setSay({ text: r.error, undo: null }); }
    else if (on) await latest.current.after?.(i.thread).catch(() => null);
    busy.current--; settle();
  };
  const isOn = (i: { thread: string; state: Issue["state"] }) => set.get(i.thread) ?? i.state === "next";
  /** × in Up next: gone from the list, with a way back. */
  const drop = (i: Pick) => { setSay({ text: "Taken off", undo: i }); change(i, false); };
  /** An old issue only lives in Gmail until you open it. */
  const open = async (i: Pick & { state: Issue["state"] }) => {
    if (opening) return;
    setOpening(i.thread);
    if (i.state === null && !set.get(i.thread)) {
      const r = await openIssueAction({ thread: i.thread, account: i.account }).catch(() => ({ ok: false as const, error: OOPS }));
      if (!r.ok) { setSay({ text: r.error, undo: null }); setOpening(null); return; }
    }
    router.push(`/read/${i.thread}`);
  };
  const toast = say ? createPortal(
    <div className="toast mr-toast" role="status">{say.text}{say.undo ? <button type="button" onClick={() => { const i = say.undo!; setSay(null); change(i, true); }}>Undo</button> : null}</div>, document.body) : null;
  return { isOn, dropped: (t: string) => set.get(t) === false, toggle: (i: Pick & { state: Issue["state"] }) => change(i, !isOn(i)), drop, open, opening, toast };
}

/** The title of an issue. Plain links, so they open in a new tab too once an issue is here. */
export function IssueLink({ i, adds, className, children }: { i: Issue; adds: Adds; className?: string; children: ReactNode }) {
  return (
    <a href={`/read/${i.thread}`} className={className} title={i.title} aria-busy={adds.opening === i.thread || undefined}
      onClick={(e) => { if (i.state !== null && (e.metaKey || e.ctrlKey || e.shiftKey)) return; e.preventDefault(); adds.open(i); }}>{children}</a>
  );
}
const Tick = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const Plus = () => <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden><path d="M12 4v16M4 12h16" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" /></svg>;

/** Round + in the card, "+ Add" on a page. Tap Added to take it back off. */
export function AddButton({ i, adds, pill = false, word = false, fixed = false }: { i: Issue; adds: Adds; pill?: boolean; word?: boolean; fixed?: boolean }) {
  const on = adds.isOn(i);
  return (
    <button type="button" className={`${pill ? "rm-pill" : "rm-add"}${on ? " on" : ""}`} aria-pressed={on} disabled={on && fixed} aria-label={on ? `${i.title} is in Up next. Take it off` : `Add ${i.title} to Up next`} title={on ? (fixed ? "In Up next" : "Take it off") : "Add to Up next"} onClick={() => adds.toggle(i)}>
      {pill ? (on ? "Added" : "+ Add") : on ? <>{word ? <span>Added</span> : null}<i><Tick /></i></> : <i><Plus /></i>}
    </button>
  );
}

// ---- One sender -------------------------------------------------------------------------------------------

type Page = { items: Issue[]; more: boolean; always: boolean };
export type Who = { sender: string; name: string };
/** Everything one newsletter has sent you. Rows in the card, or in the right panel on a page. */
export function SenderIssues({ who, adds, look, fixed = false, onPace, onAlways }: { who: Who; adds: Adds; look: "card" | "panel"; fixed?: boolean; onPace?: (p: string | null) => void; onAlways?: (on: boolean) => void }) {
  const { data, error, retry } = useMore<Page>(`from=${encodeURIComponent(who.sender)}`);
  const [older, setOlder] = useState<{ items: Issue[]; more: boolean }>({ items: [], more: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [flip, setFlip] = useState<boolean | null>(null);
  const always = flip ?? data?.always ?? false;
  const speed = data ? pace(data.items) : null;
  useEffect(() => { onPace?.(speed); }, [speed, onPace]);

  const seen = new Set<string>();
  const items = [...(data?.items ?? []), ...older.items].filter((i) => !seen.has(i.thread) && seen.add(i.thread));
  const more = !!data?.more && older.more;
  const next = async () => {
    const last = items.at(-1);
    if (!last || busy) return;
    setBusy(true); setErr(null);
    try { const p = await ask<Page>(`from=${encodeURIComponent(who.sender)}&before=${encodeURIComponent(last.at)}`); setOlder((o) => ({ items: [...o.items, ...p.items], more: p.more && p.items.length > 0 })); }
    catch (e) { setErr(e instanceof TypeError ? OOPS : (e as Error).message); }
    setBusy(false);
  };
  const setAlways = async () => {
    const on = !always;
    setFlip(on); setErr(null);
    const r = await alwaysQuietAction(who.sender, who.name, on).catch(() => ({ ok: false as const, error: "That didn't go through. Try again in a minute." }));
    if (!r.ok) { setFlip(!on); setErr(r.error); } else { onAlways?.(on); kept.delete(`from=${encodeURIComponent(who.sender)}`); }
  };

  const row = (i: Issue) => {
    const read = i.state === "done" ? "Read" : null;
    return look === "card" ? (
      <div key={i.thread} className="lpk-r rdk-r rm-r">
        <span className="rdk-t"><IssueLink i={i} adds={adds} className="rm-l"><b>{i.title}</b></IssueLink><span>{[dayOf(i.at), read].filter(Boolean).join(" · ")}</span></span>
        <small>{i.minutes ? `${i.minutes}m` : ""}</small>
        <AddButton i={i} adds={adds} />
      </div>
    ) : (
      <li key={i.thread} className="rm-p">
        <span className="rm-pt"><IssueLink i={i} adds={adds} className="rm-l"><b>{i.title}</b></IssueLink><span>{[dayOf(i.at), i.minutes ? `${i.minutes} min` : null, read].filter(Boolean).join(" · ")}</span></span>
        <AddButton i={i} adds={adds} pill fixed={fixed} />
      </li>
    );
  };
  const group = (h: string, l: Issue[]) => !l.length ? null : look === "card"
    ? <div className="lpk-g" key={h}><div className="lpk-h">{h}</div>{l.map(row)}</div>
    : <section className="rm-g" key={h}><h3 className="rm-h">{h}</h3><ul>{l.map(row)}</ul></section>;

  return (
    <div className={`rm-s in-${look}`}>
      <div className="rm-always">
        <span id="rm-always">Always add new issues</span>
        <button type="button" role="switch" aria-checked={always} aria-labelledby="rm-always" className="rm-sw" disabled={!data} onClick={setAlways}><i aria-hidden /></button>
      </div>
      {!data ? <Wait error={error} retry={retry} say="Looking through your mail…" />
        : !items.length ? <p className="rm-say">No past issues in your mail.</p>
        : <>{group("This week", items.filter(thisWeek))}{group(look === "card" ? "Earlier" : "Earlier issues", items.filter((i) => !thisWeek(i)))}</>}
      {err ? <p className="rm-say" role="alert">{err}</p> : null}
      {data && more ? <button type="button" className="rm-older" disabled={busy} onClick={next}>{busy ? "Looking…" : "Show older"}<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></button> : null}
    </div>
  );
}
export function Wait({ error, retry, say }: { error: string | null; retry: () => void; say: string }) {
  return error ? <p className="rm-say" role="alert">{error} <button type="button" onClick={retry}>Try again</button></p> : <p className="rm-say" role="status">{say}</p>;
}

// ---- Search ----------------------------------------------------------------------------------------------

/** The field. Esc clears it before it closes anything. */
export function SearchField({ value, onChange, onFocus, onEmptyEsc }: { value: string; onChange: (v: string) => void; onFocus?: () => void; onEmptyEsc?: () => void }) {
  const box = useRef<HTMLInputElement>(null);
  const [on, setOn] = useState(false);
  return (
    <div className="rm-find">
      <label className="rm-field">
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M20 20l-4.5-4.5M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        <input ref={box} value={value} onChange={(e) => onChange(e.target.value)} onFocus={() => { setOn(true); onFocus?.(); }} onBlur={() => setOn(false)}
          onKeyDown={(e) => { if (e.key !== "Escape") { if (e.key === "Enter") box.current?.blur(); return; } if (value) { e.stopPropagation(); onChange(""); } else if (onEmptyEsc) { e.stopPropagation(); onEmptyEsc(); } else box.current?.blur(); }}
          type="text" enterKeyHint="search" placeholder="Find any newsletter or topic" aria-label="Find any newsletter or topic" maxLength={80} autoComplete="off" autoCorrect="off" spellCheck={false} />
        {value ? <button type="button" className="rm-clear" aria-label="Clear" onClick={() => { onChange(""); box.current?.focus(); }}>×</button> : null}
      </label>
      {on || value ? <button type="button" className="rm-cancel" onPointerDown={(e) => e.preventDefault()} onClick={() => { onChange(""); box.current?.blur(); }}>Cancel</button> : null}
    </div>
  );
}
export const searching = (q: string) => q.trim().length > 1;
/** What a search found: titles and names first, by when they came, then the ones that only mention it. */
export function SearchResults({ q, row, group }: { q: string; row: (i: Issue) => ReactNode; group: (h: string, rows: ReactNode[]) => ReactNode }) {
  const words = q.trim().toLowerCase();
  const [slow, setSlow] = useState(words);
  useEffect(() => { const t = setTimeout(() => setSlow(words), 300); return () => clearTimeout(t); }, [words]);
  const { data, error, retry } = useMore<Found>(searching(slow) ? `q=${encodeURIComponent(slow)}` : null);
  if (!data || slow !== words) return <Wait error={slow === words ? error : null} retry={retry} say="Looking…" />;
  if (!data.hits.length && !data.mentions.length) return <p className="rm-say">No newsletters about “{q.trim()}”.</p>;
  const now = data.hits.filter(thisWeek), then = data.hits.filter((i) => !thisWeek(i));
  return (
    <>
      {now.length ? group("This week", now.map(row)) : null}
      {then.length ? group("Earlier", then.map(row)) : null}
      {data.mentions.length ? group(`Also mention “${q.trim()}”`, data.mentions.map(row)) : null}
      <p className="rm-say rm-only">Only newsletters show up here, never other mail.</p>
    </>
  );
}
