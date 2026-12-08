"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { draftNudge, saveDraft } from "../actions";
import { Rows, type RowItem } from "../rows";
import type { ComponentProps } from "react";

export type WaitRow = { id: string; who: string; what: string; age: string; url: string | null; days: number; badge?: string; person: boolean };

/** A drafted follow-up, shown in place. Save puts it in drafts; Brief Me never sends it. */
function Nudge({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saved" | "copied" | "error">("idle");
  const [pending, start] = useTransition();
  if (text === null) {
    return (
      <button type="button" className="nudge-btn" disabled={pending} onClick={() => start(async () => {
        const r = await draftNudge(id);
        if (r.ok && r.text) setText(r.text); else setState("error");
      })}>{pending ? "Writing…" : state === "error" ? "Couldn't draft" : "Nudge"}</button>
    );
  }
  return (
    <div className="nudge-box">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} />
      <div className="nudge-acts">
        <button type="button" className="link" disabled={pending} onClick={() => start(async () => { const r = await saveDraft(id, text); setState(r.ok ? "saved" : "error"); })}>{state === "saved" ? "Saved to drafts" : "Save to drafts"}</button>
        <button type="button" className="link quiet" onClick={() => { navigator.clipboard?.writeText(text).then(() => setState("copied")).catch(() => null); }}>{state === "copied" ? "Copied" : "Copy"}</button>
        <button type="button" className="link quiet" onClick={() => setText(null)}>Cancel</button>
      </div>
    </div>
  );
}

/** Waiting on others, compact: the first two, the rest one tap away. Stale people rows get a Nudge. */
export function WaitingList({ rows, show = 2 }: { rows: WaitRow[]; show?: number }) {
  const [all, setAll] = useState(false);
  const list = all ? rows : rows.slice(0, show);
  return (
    <ul className="cl">
      {list.map((w) => (
        <li key={w.id}>
          <div className="cl-row">
            {w.url ? <a className="t" href={w.url} target="_blank" rel="noreferrer">{w.badge ? <em className="badge new">{w.badge}</em> : null}{w.who.replace(/\s*<[^>]+>/, "")}: {w.what}</a>
              : <span className="t">{w.who}: {w.what}</span>}
            <span className="m">{w.age.replace(" ago", "")}{w.person && w.days >= 2 ? <> · <Nudge id={w.id} /></> : null}</span>
          </div>
        </li>
      ))}
      {rows.length > show ? (
        <li className="more"><button type="button" onClick={() => setAll((a) => !a)}><span>{all ? "Show less" : `${rows.length - show} more`}</span><span className="m">{all ? "" : "Show ›"}</span></button></li>
      ) : null}
    </ul>
  );
}

export type SlipRow = { id: string; title: string; why: string | null; days: number | null; tool: string | null };

/** Slipping, compact: title and how long it's been rolling. Tap one to open it right here and act on it. */
export function SlipList({ rows, items = [], rowsProps }: { rows: SlipRow[]; items?: RowItem[]; rowsProps?: Omit<ComponentProps<typeof Rows>, "items"> }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="cl">
      {rows.map((r) => {
        const item = items.find((i) => i.id === r.id);
        return (
          <li key={r.id} className={open === r.id ? "open" : undefined}>
            {item ? (
              <button type="button" className="cl-row" title={r.why ?? undefined} aria-expanded={open === r.id} onClick={() => setOpen((o) => (o === r.id ? null : r.id))}>
                <span className="t">{r.title}</span>
                <span className={`m${r.days && r.days >= 14 ? " warn" : ""}`}>{r.days ? `rolled ${r.days} ${r.days === 1 ? "day" : "days"}` : "going stale"}</span>
              </button>
            ) : (
              <Link className="cl-row" href={`/triage?item=${r.id}`} title={r.why ?? undefined}>
                <span className="t">{r.title}</span>
                <span className={`m${r.days && r.days >= 14 ? " warn" : ""}`}>{r.days ? `rolled ${r.days} ${r.days === 1 ? "day" : "days"}` : "going stale"}</span>
              </Link>
            )}
            {item && open === r.id ? <div className="cl-open"><Rows {...rowsProps} items={[item]} focus={item.id} /></div> : null}
          </li>
        );
      })}
    </ul>
  );
}
