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
      <div className="card" style={{ textAlign: "center", padding: "34px 20px" }}>
        <div className="eyebrow">{cards.length ? "All clear" : "Nothing needs you"}</div>
        <h2 style={{ fontSize: 22, margin: "10px 0 6px" }}>{cards.length ? `Cleared ${cleared}.` : "Go do something else."}</h2>
        <p className="fine" style={{ margin: 0 }}>
          {cards.length
            ? learned ? `Learned ${learned} new ${learned === 1 ? "thing" : "things"} about what matters to you.` : "I'll keep watch and only interrupt if something can't wait."
            : "I'll keep watch and only interrupt if something can't wait."}
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="label" style={{ marginTop: 26 }}>
        {card.t === "item" ? "Needs you" : "Grade my call"}
        <span className="n">{i + 1}/{cards.length}</span>
        <span className="more" style={{ color: "var(--faint)" }}>{cleared ? `${cleared} cleared` : ""}</span>
      </div>

      {card.t === "item" ? (
        <div className={`card item-card ${out ? "out" : ""}`} style={{ display: "flex", flexDirection: "column", gap: 14, padding: 22, transition: "opacity .18s, transform .18s", opacity: out ? 0 : 1, transform: out ? "translateX(20px)" : "none" }}>
          <div className="tri-meta" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: "var(--mute)", paddingBottom: 12, borderBottom: "1px solid var(--line)" }}>
            <span>{SRC[card.item.source ?? ""] ?? card.item.source ?? "Item"}</span>
            <span style={{ opacity: .4 }}>·</span><span>{card.item.age}</span>
            {card.item.due ? <><span style={{ opacity: .4 }}>·</span><span style={{ color: "var(--hi)" }}>Due {card.item.due}</span></> : null}
            <span className={`tag ${card.item.urgency}`} style={{ marginLeft: "auto" }}>{card.item.urgency === "now" ? "Now" : card.item.kind === "prep" ? "Prep" : card.item.urgency === "later" ? "Later" : "Today"}</span>
          </div>
          <h2 style={{ fontSize: 22, lineHeight: 1.25, letterSpacing: "-.02em", margin: 0 }}>{card.item.title}</h2>
          {card.item.counterparty ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--sub)", fontWeight: 500, fontSize: 14 }}>
              <span className="av">{initials(card.item.counterparty)}</span>{card.item.counterparty}
            </div>
          ) : null}
          {card.item.summary ? <p style={{ margin: 0, color: "var(--sub)", fontSize: 14.5 }}>{card.item.summary}</p> : null}
          {card.item.why ? <p style={{ margin: 0, fontSize: 13, color: "var(--mute)", borderLeft: "2px solid var(--line2)", paddingLeft: 12 }}><b style={{ color: "var(--sub)", fontWeight: 600 }}>Why this: </b>{card.item.why}</p> : null}
          {card.item.draft_text ? (
            draft ? (
              <div className="draftcta" style={{ flexDirection: "column", alignItems: "stretch" }}>
                <div className="h">Draft reply · waiting in your Gmail drafts</div>
                <pre style={{ margin: 0, whiteSpace: "pre-wrap", font: "14px/1.6 Inter, sans-serif", color: "var(--sub)" }}>{card.item.draft_text}</pre>
              </div>
            ) : (
              <button type="button" className="draftcta" onClick={() => setDraft(true)} style={{ textAlign: "left", borderRadius: 14, width: "100%" }}>
                <span style={{ flex: 1, overflow: "hidden" }}><span className="h">Draft reply ready</span><p>{card.item.draft_text}</p></span>
                <kbd>R</kbd>
              </button>
            )
          ) : null}
          {card.item.source_url ? <a href={card.item.source_url} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: "var(--tealtxt)", textDecoration: "none" }}>Open in {SRC[card.item.source ?? ""] ?? "source"} ↗</a> : null}
        </div>
      ) : (
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 22, transition: "opacity .18s", opacity: out ? 0 : 1 }}>
          <div className="eyebrow" style={{ color: "var(--tealtxt)" }}>{card.call.type === "draft" ? "I drafted a reply" : card.call.type === "notified" ? "I interrupted you" : "I would have interrupted you"} · {card.call.when}</div>
          <h2 style={{ fontSize: 19, lineHeight: 1.3, margin: 0 }}>{card.call.summary}</h2>
          {card.call.reason ? <p className="fine" style={{ margin: 0 }}>{card.call.reason}</p> : null}
        </div>
      )}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 12 }}>
        {card.t === "item" ? (
          <>
            {card.item.draft_text ? <button className="primary" onClick={() => act("approve_draft")}>Looks good, I&apos;ll send it <kbd>A</kbd></button> : null}
            <button className={card.item.draft_text ? "" : "primary"} onClick={() => act("done")}>Done <kbd>D</kbd></button>
            <button onClick={() => act("snooze")}>Snooze <kbd>S</kbd></button>
            <button onClick={() => act("not_important")}>Not important <kbd>X</kbd></button>
            <button onClick={() => act("keep")} style={{ marginLeft: "auto", border: 0 }}>Skip →</button>
          </>
        ) : (
          <>
            <button className="primary" onClick={() => rate("right")}>Right call <kbd>Y</kbd></button>
            <button onClick={() => rate("wrong")}>{card.call.type === "draft" ? "Not my voice" : "Didn't need me"} <kbd>N</kbd></button>
            <button onClick={() => next()} style={{ marginLeft: "auto", border: 0 }}>Skip →</button>
          </>
        )}
      </div>
      {snz ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          <button onClick={() => act("snooze", "tonight")}>Tonight, 6 PM <kbd>1</kbd></button>
          <button onClick={() => act("snooze", "tomorrow")}>Tomorrow, 9 AM <kbd>2</kbd></button>
          <button onClick={() => act("snooze", "next_week")}>Monday, 9 AM <kbd>3</kbd></button>
        </div>
      ) : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}
