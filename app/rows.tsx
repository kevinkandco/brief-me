"use client";

import { useState, useTransition } from "react";
import { grade, triage } from "./actions";

export type RowItem = {
  id: string; title: string; kind: string; urgency: string; counterparty: string | null; source: string | null;
  source_url: string | null; why: string | null; summary: string | null; draft_text: string | null; due: string | null; age: string;
  context: { did?: string; decided?: string; needs?: string; next?: string; last_active?: string } | null;
};
export type RowCall = { id: string; type: string; summary: string; reason: string | null; when: string };

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", calendar: "Calendar", notion: "Notion", asana: "Asana", claude: "Claude" };
const prov = (it: RowItem) => [it.counterparty?.replace(/^Claude: /, ""), SRC[it.source ?? ""] ?? it.source, it.age].filter(Boolean).join(" · ");
const when = (it: RowItem) => it.due ?? (it.urgency === "now" ? "Now" : it.urgency === "later" ? "Later" : "Today");

/** Needs-you rows from the original design. Tap a row to open it in place; the circle marks it done. Every action teaches. */
export function Rows({ items, focus }: { items: RowItem[]; focus?: string }) {
  const [gone, setGone] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(focus ?? null);
  const [later, setLater] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [, start] = useTransition();

  const act = (it: RowItem, action: string, snooze?: string) => {
    setGone((g) => ({ ...g, [it.id]: action }));
    setOpen(null); setLater(null);
    const msg = action === "not_important" ? "Got it. I'll learn from that." : action === "snooze" ? "I'll bring it back" : "Done";
    setToast(msg); setTimeout(() => setToast(null), 1500);
    start(async () => { await triage(it.id, action, snooze); });
  };

  const live = items.filter((i) => !gone[i.id]);
  if (!live.length) {
    return <p className="sub" style={{ marginTop: 8 }}>{items.length ? `All clear. ${Object.keys(gone).length} done.` : "Nothing needs you. Go do something else."}</p>;
  }

  return (
    <ul className="rows needs">
      {live.map((it) => {
        const isOpen = open === it.id;
        return (
          <li key={it.id} className={`need ${isOpen ? "open" : ""}`}>
            <button className="tick" aria-label={`Mark "${it.title}" done`} onClick={() => act(it, it.draft_text ? "approve_draft" : "done")} />
            <div className="body">
              <button className="head" onClick={() => setOpen(isOpen ? null : it.id)} aria-expanded={isOpen}>
                <span className="t">{it.title}</span>
                <span className={`when ${it.urgency === "now" || it.due ? "now" : ""}`}>{when(it)}</span>
              </button>
              <div className="prov">{prov(it)}</div>
              {!isOpen && it.draft_text ? <span className="chip">Draft ready in Gmail</span> : null}
              {isOpen ? (
                <div className="more">
                  {it.context && (it.context.did || it.context.needs) ? (
                    <dl className="stands">
                      {it.context.did ? <><dt>Did</dt><dd>{it.context.did}</dd></> : null}
                      {it.context.decided ? <><dt>Decided</dt><dd>{it.context.decided}</dd></> : null}
                      {it.context.needs ? <><dt>Needs you</dt><dd>{it.context.needs}</dd></> : null}
                      {it.context.next ? <><dt>Next</dt><dd>{it.context.next}</dd></> : null}
                    </dl>
                  ) : (
                    <>
                      {it.summary ? <p>{it.summary}</p> : null}
                      {it.why ? <p className="why">{it.why}</p> : null}
                    </>
                  )}
                  {it.draft_text ? (
                    <div className="draft"><div className="h">Draft · in your Gmail</div><pre>{it.draft_text}</pre></div>
                  ) : null}
                  <div className="btns">
                    <button className="primary" onClick={() => act(it, it.draft_text ? "approve_draft" : "done")}>{it.draft_text ? "Sent it" : "Done"}</button>
                    <button onClick={() => setLater(later === it.id ? null : it.id)}>Later</button>
                    <button onClick={() => act(it, "not_important")}>Not for me</button>
                    {it.source_url ? <a className="src" href={it.source_url} target="_blank" rel="noreferrer">Open in {SRC[it.source ?? ""] ?? "source"} ↗</a> : null}
                  </div>
                  {later === it.id ? (
                    <div className="btns">
                      <button onClick={() => act(it, "snooze", "tonight")}>Tonight</button>
                      <button onClick={() => act(it, "snooze", "tomorrow")}>Tomorrow</button>
                      <button onClick={() => act(it, "snooze", "next_week")}>Monday</button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </ul>
  );
}

/** "Did I get it right?" from the original artboard 04: one tap per call. */
export function Calls({ calls }: { calls: RowCall[] }) {
  const [done, setDone] = useState<Record<string, true>>({});
  const [, start] = useTransition();
  const live = calls.filter((c) => !done[c.id]);
  if (!live.length) return null;
  return (
    <>
      <div className="label">Did I get it right?</div>
      {live.map((c) => (
        <div className="call" key={c.id}>
          <div className="prov">{c.type === "notified" ? "Interrupted you" : c.type === "draft" ? "Drafted" : "Would have interrupted"} · {c.when}</div>
          <div className="t">{c.summary}</div>
          {c.reason ? <p className="why">{c.reason}</p> : null}
          <div className="btns">
            <button onClick={() => { setDone((d) => ({ ...d, [c.id]: true })); start(async () => { await grade(c.id, "right"); }); }}>Right call</button>
            <button onClick={() => { setDone((d) => ({ ...d, [c.id]: true })); start(async () => { await grade(c.id, "wrong"); }); }}>{c.type === "draft" ? "Not my voice" : "Didn't need me"}</button>
          </div>
        </div>
      ))}
    </>
  );
}
