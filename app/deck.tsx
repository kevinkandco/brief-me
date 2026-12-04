"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { grade, triage } from "./actions";

export type DeckItem = {
  id: string; title: string; kind: string; urgency: string; counterparty: string | null; source: string | null;
  source_url: string | null; why: string | null; summary: string | null; draft_text: string | null; due: string | null; age: string;
};
export type DeckCall = { id: string; type: string; summary: string; reason: string | null; when: string };

type Card = { t: "item"; item: DeckItem } | { t: "call"; call: DeckCall };

const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", calendar: "Calendar", notion: "Notion", asana: "Asana", claude: "Claude" };

/** One thing at a time. Every tap is recorded and teaches Brief Me; nothing is ever sent from here. */
export function Deck({ items, calls, focus }: { items: DeckItem[]; calls: DeckCall[]; focus?: string }) {
  const cards = useMemo<Card[]>(() => {
    const ordered = focus ? [...items].sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0)) : items;
    return [...ordered.map((item) => ({ t: "item" as const, item })), ...calls.map((call) => ({ t: "call" as const, call }))];
  }, [items, calls, focus]);
  const [i, setI] = useState(0);
  const [out, setOut] = useState(false);
  const [snz, setSnz] = useState(false);
  const [draft, setDraft] = useState(false);
  const [cleared, setCleared] = useState(0);
  const [learned, setLearned] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [, start] = useTransition();

  const card = cards[i];
  const next = useCallback((msg?: string) => {
    if (msg) { setToast(msg); setTimeout(() => setToast(null), 1500); }
    setOut(true);
    setTimeout(() => { setI((n) => n + 1); setOut(false); setSnz(false); setDraft(false); }, 180);
  }, []);

  const act = useCallback((action: string, snooze?: string) => {
    if (!card || card.t !== "item") return;
    if (action === "snooze" && !snooze) { setSnz((v) => !v); return; }
    if (action !== "keep") {
      setCleared((n) => n + 1);
      if (action === "not_important") setLearned((n) => n + 1);
      start(async () => { await triage(card.item.id, action, snooze); });
    }
    next(action === "not_important" ? "Got it. I'll learn from that." : action === "snooze" ? "Snoozed" : action === "keep" ? undefined : "Done");
  }, [card, next]);

  const rate = useCallback((value: "right" | "wrong") => {
    if (!card || card.t !== "call") return;
    if (value === "wrong") setLearned((n) => n + 1);
    start(async () => { await grade(card.call.id, value); });
    next("Thanks. That tunes the next call.");
  }, [card, next]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || !card) return;
      const k = e.key.toLowerCase();
      if (card.t === "item") {
        if (k === "d") act("done");
        else if (k === "s") act("snooze");
        else if (k === "x") act("not_important");
        else if (k === "r" && card.item.draft_text) setDraft((v) => !v);
        else if (k === "a" && card.item.draft_text) act("approve_draft");
        else if (k === "arrowright" || k === "j") act("keep");
        else if (snz && ["1", "2", "3"].includes(k)) act("snooze", ["tonight", "tomorrow", "next_week"][+k - 1]);
      } else {
        if (k === "y") rate("right");
        else if (k === "n") rate("wrong");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, act, rate, snz]);

  if (!card) {
    return (
      <div style={{ padding: "34px 0 10px" }}>
        <div className="label" style={{ marginTop: 0 }}>{cards.length ? "All clear" : "Nothing needs you"}</div>
        <h2 style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-.03em", margin: "0 0 6px" }}>{cards.length ? `Cleared ${cleared}.` : "Go do something else."}</h2>
        <p className="sub">
          {cards.length && learned ? `Learned ${learned} new ${learned === 1 ? "thing" : "things"} about what matters to you.` : "I'll keep watch and only interrupt if something can't wait."}
        </p>
      </div>
    );
  }

  const upNext = cards.slice(i + 1, i + 4);
  return (
    <div>
      <div className="label">
        {card.t === "item" ? "Needs you" : "Grade my call"}
        <span className="prog">{cards.length <= 12 ? cards.map((_, n) => <i key={n} className={n <= i ? "on" : ""} />) : <i className="on" style={{ flex: `0 0 ${Math.round(((i + 1) / cards.length) * 100)}%` }} />}</span>
        <span className="n">{i + 1}/{cards.length}</span>
      </div>

      {card.t === "item" ? (
        <div className="card item-card" style={{ transition: "opacity .18s, transform .18s", opacity: out ? 0 : 1, transform: out ? "translateX(20px)" : "none" }}>
          <div className="meta">
            <span>{SRC[card.item.source ?? ""] ?? card.item.source ?? "Item"} · {card.item.age}</span>
            <span className={`tag ${card.item.urgency === "now" || card.item.due ? "now" : ""}`}>{card.item.due ? `Due ${card.item.due}` : card.item.urgency === "now" ? "Now" : card.item.kind === "prep" ? "Prep" : card.item.urgency === "later" ? "Later" : "Today"}</span>
          </div>
          <h2>{card.item.title}</h2>
          {card.item.counterparty ? <div className="person"><span className="av">{initials(card.item.counterparty)}</span>{card.item.counterparty}</div> : null}
          {card.item.summary ? <p className="summary">{card.item.summary}</p> : null}
          {card.item.why ? <p className="why"><b>Why this: </b>{card.item.why}</p> : null}
          {card.item.draft_text ? (
            <button type="button" className="draftcta" onClick={() => setDraft((v) => !v)}>
              <span className="h">Draft · in your Gmail</span>
              {draft ? <pre>{card.item.draft_text}</pre> : <p>{card.item.draft_text}</p>}
            </button>
          ) : null}
          {card.item.source_url ? <a className="src" href={card.item.source_url} target="_blank" rel="noreferrer">Open in {SRC[card.item.source ?? ""] ?? "source"} ↗</a> : null}
        </div>
      ) : (
        <div className="card item-card" style={{ transition: "opacity .18s", opacity: out ? 0 : 1 }}>
          <div className="meta"><span>{card.call.type === "draft" ? "I drafted a reply" : card.call.type === "notified" ? "I interrupted you" : "I would have interrupted you"} · {card.call.when}</span></div>
          <h2>{card.call.summary}</h2>
          {card.call.reason ? <p className="why">{card.call.reason}</p> : null}
        </div>
      )}

      <div className="acts">
        {card.t === "item" ? (
          <>
            <button className="primary big" onClick={() => act(card.item.draft_text ? "approve_draft" : "done")}>
              {card.item.draft_text ? <>Looks good, I&apos;ll send it <kbd>A</kbd></> : <>Done <kbd>D</kbd></>}
            </button>
            <div className="three">
              {card.item.draft_text ? <button onClick={() => act("done")}>Done <kbd>D</kbd></button> : null}
              <button onClick={() => act("snooze")}>Later <kbd>S</kbd></button>
              <button onClick={() => act("not_important")}>Not for me <kbd>X</kbd></button>
              <button onClick={() => act("keep")}>Skip <kbd>J</kbd></button>
            </div>
            {snz ? (
              <div className="snooze">
                <button onClick={() => act("snooze", "tonight")}>Tonight, 6 PM <kbd>1</kbd></button>
                <button onClick={() => act("snooze", "tomorrow")}>Tomorrow, 9 AM <kbd>2</kbd></button>
                <button onClick={() => act("snooze", "next_week")}>Monday <kbd>3</kbd></button>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <button className="primary big" onClick={() => rate("right")}>Right call <kbd>Y</kbd></button>
            <div className="three">
              <button onClick={() => rate("wrong")}>{card.call.type === "draft" ? "Not my voice" : "Didn't need me"} <kbd>N</kbd></button>
              <button onClick={() => next()}>Skip</button>
            </div>
          </>
        )}
        <div className="hint">Every tap teaches me what matters to you.</div>
      </div>

      {upNext.length ? (
        <>
          <div className="label">Up next</div>
          <ul className="rows">
            {upNext.map((c) => (
              <li className="row" key={c.t === "item" ? c.item.id : c.call.id}>
                <div className="main"><div className="t">{c.t === "item" ? c.item.title : `Grade: ${c.call.summary}`}</div></div>
                {c.t === "item" ? <span className={`when ${c.item.urgency === "now" || c.item.due ? "now" : ""}`}>{c.item.due ?? (c.item.urgency === "now" ? "Now" : c.item.urgency === "later" ? "Later" : "Today")}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}
