"use client";

import { useState, useTransition } from "react";
import { cleanupAct, inboxClearNow, inboxKeep, inboxRule } from "../actions";

export type InboxRow = { id: string; sender: string; who: string; subject: string; kind: string; kindKey: string; reason: string | null; url: string | null; when: string; by?: "kevin" | "brief_me" | null };
type Kind = "newsletter" | "notification" | "receipt" | "promo";
const KINDS: { key: Kind; label: string }[] = [
  { key: "newsletter", label: "Newsletters" }, { key: "notification", label: "Notices" }, { key: "receipt", label: "Receipts" }, { key: "promo", label: "Promos" },
];
const SHOW = 5;

/**
 * Inbox cleanup by rules (Paper: "Brief polish (Dec 7)", artboard H). Kevin turns on the kinds of bulk mail
 * I may move out of the inbox and only picks exceptions: senders to always keep. No per-email buttons.
 * Everything is archived (never deleted), filed under Brief Me/Cleared, and undoable for 7 days.
 */
export function Inbox({ mode, rules: initialRules, keep: initialKeep, suggested, archived, canArchive, reconnect, findUrls, undoDays }: {
  mode: "off" | "suggest" | "earn"; rules: Record<string, boolean>; keep: string[]; suggested: InboxRow[]; archived: InboxRow[];
  canArchive: boolean; reconnect: string[]; findUrls: { email: string | null; url: string }[]; undoDays: number;
}) {
  const [rules, setRules] = useState(initialRules);
  const [keep, setKeep] = useState(() => new Set(initialKeep));
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cleared, setCleared] = useState<number | null>(null);
  const [, start] = useTransition();
  const blocked = !canArchive && reconnect.length > 0;
  const applies = mode === "earn";

  const toggleRule = (k: Kind) => {
    const on = !rules[k];
    setRules((r) => ({ ...r, [k]: on }));
    start(async () => { const r = await inboxRule(k, on); if (!r.ok) { setErr(r.error ?? null); setRules((x) => ({ ...x, [k]: !on })); } });
  };
  const toggleKeep = (sender: string) => {
    const on = !keep.has(sender);
    setKeep((s) => { const n = new Set(s); if (on) n.add(sender); else n.delete(sender); return n; });
    start(async () => { const r = await inboxKeep(sender, on); if (!r.ok) setErr(r.error ?? null); });
  };
  const clearNow = () => start(async () => {
    const r = await inboxClearNow();
    if (!r.ok) setErr(r.error ?? null); else setCleared(r.n);
  });
  const undo = (id: string) => {
    setUndone((s) => new Set(s).add(id));
    start(async () => { const r = await cleanupAct([id], "undo"); if (r.error) setErr(r.error); });
  };

  // What the rules cover right now, by kind and by sender (most mail first).
  const live = suggested.filter((r) => !keep.has(r.sender));
  const count = (k: string) => [...suggested, ...archived].filter((r) => r.kindKey === k && !keep.has(r.sender)).length;
  const covered = live.filter((r) => rules[r.kindKey]);
  const senders = new Map<string, { sender: string; who: string; n: number; kind: string }>();
  for (const r of [...suggested, ...archived]) {
    const s = senders.get(r.sender) ?? { sender: r.sender, who: r.who, n: 0, kind: r.kind.toLowerCase() };
    s.n++; senders.set(r.sender, s);
  }
  const list = [...senders.values()].sort((a, b) => Number(keep.has(b.sender)) - Number(keep.has(a.sender)) || b.n - a.n);
  const shown = more ? list : list.slice(0, SHOW);
  const recent = archived.filter((a) => !undone.has(a.id) && !keep.has(a.sender));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  const state = mode === "suggest" ? "Only listing. Nothing moves unless you change it in Settings."
    : blocked ? "Off until you reconnect Gmail."
    : recent.length ? `On · cleared ${recent.length} in the last ${undoDays} days. Undo any of it.`
    : "On · nothing to clear right now.";

  return (
    <section className="ib">
      <details>
        <summary>
          <span className="ib-head"><span className="t">Inbox cleanup · {plural(live.length + recent.length, "bulk email")}</span><span className="chev" aria-hidden>›</span></span>
          <span className="ib-state">{state}</span>
        </summary>

        <p className="ib-lead">{applies ? "I move these out of your inbox for you:" : "Kinds of bulk mail I'd move out of your inbox:"}</p>
        <div className="ib-rules" role="group" aria-label="Kinds of mail to clear">
          {KINDS.map((k) => (
            <button key={k.key} type="button" className={`rule${rules[k.key] ? " on" : ""}`} aria-pressed={!!rules[k.key]} onClick={() => toggleRule(k.key)}>
              {rules[k.key] ? <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
              {k.label}<i>{count(k.key)}</i>
            </button>
          ))}
        </div>
        <p className="ib-note">Archived, never deleted. Filed under Brief Me/Cleared{findUrls[0] ? <> (<a href={findUrls[0].url} target="_blank" rel="noreferrer">see it in Gmail</a>)</> : null}, and you can undo any of it for {undoDays} days.</p>

        {list.length ? (
          <div className="ib-keep">
            <div className="ib-cap">Always keep in inbox · tap a sender</div>
            <ul>
              {shown.map((s) => (
                <li key={s.sender}>
                  <button type="button" onClick={() => toggleKeep(s.sender)} aria-pressed={keep.has(s.sender)} className={keep.has(s.sender) ? "on" : ""}>
                    <span className="who">{s.who}<i> · {plural(s.n, s.kind === "bulk mail" ? "email" : s.kind)}</i></span>
                    <span className="k">{keep.has(s.sender) ? "Keeping" : "Keep"}</span>
                  </button>
                </li>
              ))}
            </ul>
            {list.length > SHOW ? <button type="button" className="ib-more" onClick={() => setMore((m) => !m)}>{more ? "Show fewer" : `+ ${list.length - SHOW} more senders`}</button> : null}
          </div>
        ) : null}

        {applies && !blocked && covered.length && cleared === null ? (
          <p className="ib-todo">New bulk mail follows these rules on its own. <button type="button" className="undo strong" onClick={clearNow}>Clear the {covered.length} waiting now</button></p>
        ) : null}
        {cleared !== null ? <p className="ib-todo">Cleared {cleared}. They&apos;re under Brief Me/Cleared, and you can undo any of them below for {undoDays} days.</p> : null}
        {blocked && applies ? (
          <p className="ib-todo">Reconnect Gmail in <a href="/settings?live=1#inbox">Settings</a> and I&apos;ll take it from there. Google asks once more because archiving needs one extra permission.</p>
        ) : null}

        {recent.length ? (
          <details className="ib-done">
            <summary>Cleared in the last {undoDays} days ({recent.length})</summary>
            <ul>
              {recent.map((a) => (
                <li key={a.id}>
                  <a href={a.url ?? "#"} target="_blank" rel="noreferrer"><b>{a.who}</b> · {a.subject || "(no subject)"}</a>
                  <small>{a.when} · {a.by === "kevin" ? "you archived it" : `your ${a.kind.toLowerCase()} rule`} · <button type="button" className="undo" onClick={() => undo(a.id)}>Undo</button></small>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {err ? <p className="ib-note warn">{err}</p> : null}
      </details>
    </section>
  );
}
