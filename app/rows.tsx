"use client";

import { useEffect, useState, useTransition } from "react";
import { grade, triage } from "./actions";

export type RowItem = {
  id: string; title: string; kind: string; urgency: string; counterparty: string | null; source: string | null;
  source_url: string | null; why: string | null; summary: string | null; draft_text: string | null; due: string | null; age: string;
  context: { did?: string; decided?: string; needs?: string; next?: string; last_active?: string; topic?: string } | null;
  /** Other items about the same thing, from any source (an email, a Notion comment, a Claude session). */
  linked?: { id: string; title: string; source: string | null; source_url: string | null; counterparty: string | null }[];
};
export type RowCall = { id: string; type: string; summary: string; reason: string | null; when: string };

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", calendar: "Calendar", notion: "Notion", asana: "Asana", claude: "Claude" };
const prov = (it: RowItem) => {
  const base = [it.counterparty?.replace(/^Claude: /, ""), SRC[it.source ?? ""] ?? it.source, it.age].filter(Boolean).join(" · ");
  if (!it.linked?.length) return base;
  const others = [...new Set(it.linked.map((l) => SRC[l.source ?? ""] ?? l.source).filter(Boolean))];
  return `${base} · also in ${others.join(", ")}`;
};

function Linked({ it }: { it: RowItem }) {
  if (!it.linked?.length) return null;
  return (
    <div className="linked">
      <div className="h">Connected{it.context?.topic ? ` · ${it.context.topic}` : ""}</div>
      {it.linked.map((l) => (
        <a key={l.id} href={l.source_url ?? "#"} target="_blank" rel="noreferrer">
          <span className="src-tag">{SRC[l.source ?? ""] ?? l.source}</span>{l.title}{l.counterparty ? <span className="who"> · {l.counterparty.replace(/^Claude: /, "")}</span> : null}
        </a>
      ))}
    </div>
  );
}
const when = (it: RowItem) => it.due ?? (it.urgency === "now" ? "Now" : it.urgency === "later" ? "Later" : "Today");

/** Needs-you rows from the original design. Tap a row to open it in place; the circle marks it done. Every action teaches. */
export function Rows({ items, focus, triage: startTriage, triageable = true }: { items: RowItem[]; focus?: string; triage?: boolean; triageable?: boolean }) {
  const [gone, setGone] = useState<Record<string, string>>({});
  const [oneByOne, setTriage] = useState(!!startTriage && items.length > 0);
  const [order, setOrder] = useState<string[]>(() => items.map((i) => i.id));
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
  const queue = order.map((id) => live.find((i) => i.id === id)).filter(Boolean) as RowItem[];
  const cur = queue[0];
  const skip = () => { if (cur) { setOrder((o) => [...o.filter((x) => x !== cur.id), cur.id]); setLater(null); } };

  useEffect(() => {
    if (!oneByOne || !cur) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") setTriage(false);
      else if (e.key === "e" || e.key === "d") act(cur, cur.draft_text ? "approve_draft" : "done");
      else if (e.key === "l") setLater((v) => (v ? null : cur.id));
      else if (e.key === "n") act(cur, "not_important");
      else if (e.key === "s" || e.key === "ArrowRight" || e.key === "j") skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (oneByOne) {
    const doneN = Object.keys(gone).length;
    const total = doneN + live.length;
    return (
      <div className="triage" role="dialog" aria-label="Triage">
        <div className="tri-top">
          <span className="prov">Triage · {cur ? `${doneN + 1} of ${total}` : `${doneN} done`}</span>
          <button className="tri-x" onClick={() => setTriage(false)}>Exit</button>
        </div>
        <div className="tri-prog">{Array.from({ length: total }).map((_, i) => <i key={i} className={i < doneN ? "on" : ""} />)}</div>
        {cur ? (
          <div className="tri-card" key={cur.id}>
            <div className="prov">{prov(cur)}</div>
            <h2>{cur.title}</h2>
            <span className={`when ${cur.urgency === "now" || cur.due ? "now" : ""}`}>{when(cur)}</span>
            {cur.context && (cur.context.did || cur.context.needs) ? (
              <dl className="stands">
                {cur.context.did ? <><dt>Did</dt><dd>{cur.context.did}</dd></> : null}
                {cur.context.decided ? <><dt>Decided</dt><dd>{cur.context.decided}</dd></> : null}
                {cur.context.needs ? <><dt>Needs you</dt><dd>{cur.context.needs}</dd></> : null}
                {cur.context.next ? <><dt>Next</dt><dd>{cur.context.next}</dd></> : null}
              </dl>
            ) : (
              <>
                {cur.summary ? <p>{cur.summary}</p> : null}
                {cur.why ? <p className="why">{cur.why}</p> : null}
              </>
            )}
            <Linked it={cur} />
            {cur.draft_text ? <div className="draft"><div className="h">Draft · in your Gmail</div><pre>{cur.draft_text}</pre></div> : null}
            {cur.source_url ? <a className="src" href={cur.source_url} target="_blank" rel="noreferrer">Open in {SRC[cur.source ?? ""] ?? "source"} ↗</a> : null}
            <div className="tri-btns">
              <button className="primary" onClick={() => act(cur, cur.draft_text ? "approve_draft" : "done")}>{cur.draft_text ? "Sent it" : "Done"}</button>
              <button onClick={() => setLater(later === cur.id ? null : cur.id)}>Later</button>
              <button onClick={() => act(cur, "not_important")}>Not for me</button>
            </div>
            {later === cur.id ? (
              <div className="tri-btns">
                <button onClick={() => act(cur, "snooze", "tonight")}>Tonight</button>
                <button onClick={() => act(cur, "snooze", "tomorrow")}>Tomorrow</button>
                <button onClick={() => act(cur, "snooze", "next_week")}>Monday</button>
              </div>
            ) : null}
            {queue.length > 1 ? <button className="tri-skip" onClick={skip}>Skip for now</button> : null}
            <div className="tri-keys">E done · L later · N not for me · S skip · Esc exit</div>
          </div>
        ) : (
          <div className="tri-card tri-end">
            <h2>All clear.</h2>
            <p>You went through {doneN}. Every call taught me something.</p>
            <button className="primary" onClick={() => setTriage(false)}>Back to your brief</button>
          </div>
        )}
        {toast ? <div className="toast" role="status">{toast}</div> : null}
      </div>
    );
  }

  if (!live.length) {
    return <p className="sub" style={{ marginTop: 8 }}>{items.length ? `All clear. ${Object.keys(gone).length} done.` : "Nothing needs you. Go do something else."}</p>;
  }

  return (
    <>
    {triageable && live.length > 1 ? <button className="tri-go" onClick={() => setTriage(true)}>Triage one by one →</button> : null}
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
                  <Linked it={it} />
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
    </>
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
