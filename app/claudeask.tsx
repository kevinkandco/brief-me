"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { chooseCard, claudeAsk, deliveryState, sendNow, undoReply } from "./actions";
import { ItemPanel } from "./itempanel";
import { Markdown } from "./mdview";
import type { AskQuestion, ClaudeAsk } from "@/lib/claudeask";
import "./claudeask.css";

/**
 * What Claude is waiting on, beside Focus (Paper Pa2D, Dec 23). Each question with a place to answer it, Claude's
 * whole message a tap away, and one Send that takes the answers to that chat. No question: where the chat left off,
 * and a reply box. Nothing goes out until Kevin presses Send, and Undo works until it's picked up.
 */
const TZ = "America/Los_Angeles";
const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: TZ });
function when(at: string | null, time = false): string {
  if (!at) return "";
  const d = new Date(at);
  const clock = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
  if (day(d) === day(new Date())) return `today, ${clock}`;
  const date = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
  return time ? `${date} · ${clock}` : date;
}

/** Skipped questions are named, so silence never reads as a yes. */
const SKIPPED = "Skipping this one for now.";
/** With a note at the end, a blank may well be answered there, so it isn't called skipped. */
const SEE_NOTE = "No answer here. My note at the end may cover it.";
export function composeAnswers(questions: AskQuestion[], answers: Record<number, string>, extra: string): string {
  const any = questions.some((_, i) => answers[i]?.trim());
  const parts = any ? questions.map((q, i) => `${questions.length > 1 ? `${i + 1}. ` : ""}${q.q}\n${answers[i]?.trim() || (extra.trim() ? SEE_NOTE : SKIPPED)}`) : [];
  return [...parts, extra.trim()].filter(Boolean).join("\n\n");
}

// What you've typed survives closing the panel or flipping to another task, and a chat isn't read twice in a row.
type Draft = { answers: Record<number, string>; extra: string; at: string | null };
const drafts = new Map<string, Draft>();
const asks = new Map<string, { a: ClaudeAsk; t: number }>();
/** Hand the panel an ask it already has (a local preview), so it shows without a fetch. */
export function primeClaudeAsk(a: ClaudeAsk) { asks.set(a.id, { a, t: Date.now() }); }

type Sent = { text: string; state: "sending" | "pending" | "delivered" | "failed"; canUndo: boolean; error: string | null; mac?: boolean };

export function ClaudeAskPanel({ id, title, url, onClose, next }: { id: string; title: string; url: string | null; onClose: () => void; next?: ReactNode }) {
  const router = useRouter();
  const kept = asks.get(id);
  const [ask, setAsk] = useState<ClaudeAsk | null>(kept?.a ?? null);
  const [missing, setMissing] = useState(false);
  const [draft, setDraftState] = useState<Draft>(() => drafts.get(id) ?? { answers: {}, extra: "", at: null });
  const [whole, setWhole] = useState(false);
  const [asked, setAsked] = useState(false);
  const [sent, setSent] = useState<Sent | null>(() => fromReply(kept?.a));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setDraft = (d: Partial<Draft>) => setDraftState((was) => { const now = { ...was, ...d }; drafts.set(id, now); return now; });

  useEffect(() => {
    if (kept && Date.now() - kept.t < 60_000) return;
    let on = true;
    claudeAsk(id).then((a) => {
      if (!on) return;
      if (!a) { setMissing(true); return; }
      asks.set(id, { a, t: Date.now() });
      setAsk(a);
      setSent((was) => was ?? fromReply(a));
      // Answers typed for an older message don't belong to this one's questions.
      setDraftState((was) => { const now = was.at && was.at !== a.at ? { answers: {}, extra: was.extra, at: a.at } : { ...was, at: a.at }; drafts.set(id, now); return now; });
    }).catch(() => { if (on) setMissing(true); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Follow a sent reply until Claude has it.
  const going = sent?.state === "pending";
  useEffect(() => {
    if (!going) return;
    let stop = false;
    const started = Date.now();
    let t: ReturnType<typeof setTimeout>;
    const look = async () => {
      const d = await deliveryState(id).catch(() => null);
      if (stop) return;
      if (d?.state === "delivered") { asks.delete(id); setSent((s) => s && { ...s, state: "delivered", canUndo: false }); router.refresh(); return; }
      if (d?.state === "failed") { asks.delete(id); setSent((s) => s && { ...s, state: "failed", canUndo: false, error: d.error ?? null }); return; }
      if (d?.state === "pending" && d.canUndo === false) setSent((s) => s && { ...s, canUndo: false });
      if (Date.now() - started < 10 * 60_000) t = setTimeout(look, Date.now() - started < 2 * 60_000 ? 4000 : 15000);
    };
    t = setTimeout(look, 3000);
    return () => { stop = true; clearTimeout(t); };
  }, [going, id, router]);

  const questions = ask?.read?.questions ?? [];
  const text = composeAnswers(questions, draft.answers, draft.extra);
  const send = useCallback(async (words: string) => {
    if (!ask || !words.trim() || busy) return;
    setErr(null);
    if (ask.via === "copy") {
      // The tab opens in the same tap (browsers block it later); the words are on the clipboard to paste.
      const copied = navigator.clipboard?.writeText(words).then(() => true, () => false) ?? Promise.resolve(false);
      if (ask.url) window.open(ask.url, "_blank", "noopener,noreferrer");
      setErr((await copied) ? "Copied. Paste it into the chat." : "Couldn't copy it. Select the text and copy it by hand.");
      return;
    }
    setBusy(true);
    setWhole(false);
    setSent({ text: words, state: "sending", canUndo: false, error: null });
    // Picking a card's option answers the card itself, the same as picking it in triage.
    const pick = ask.card && !draft.extra.trim() && words === text ? questions[0]?.options.indexOf(draft.answers[0] ?? "") ?? -1 : -1;
    const r: { ok: boolean; later?: boolean; error?: string } = await (pick >= 0 ? chooseCard(id, pick) : sendNow(id, words, ask.title)).catch(() => ({ ok: false, error: "That didn't go through. Try again." }));
    setBusy(false);
    asks.delete(id);
    if (!r.ok) { setSent(null); setErr(r.error ?? "That didn't go through. Try again."); return; }
    setSent({ text: words, state: r.later ? "pending" : "delivered", canUndo: !!r.later, error: null, mac: !r.later });
    if (!r.later) router.refresh();
  }, [ask, busy, draft, id, questions, router, text]);
  const undo = async () => {
    setBusy(true);
    const r = await undoReply(id).catch(() => ({ ok: false, error: "Couldn't undo it. Try again." }) as { ok: boolean; error?: string });
    setBusy(false);
    asks.delete(id);
    if (r.ok) { setSent(null); setErr("Undone. Nothing was sent."); setAsk((a) => a && { ...a, reply: null }); }
    else setSent((s) => s && { ...s, canUndo: false, error: r.error ?? "Too late to undo." });
  };

  const openHref = ask?.url ?? url;
  const name = ask?.title ?? title;
  const shell = { onClose, openHref, openLabel: "Open in Claude", label: name };
  const copyOnly = ask?.via === "copy";

  if (!ask) return (
    <ItemPanel {...shell} title={title}>
      {missing ? <p className="ca-quiet">I couldn&apos;t open this chat&apos;s message. Open it in Claude to see where it is.</p>
        : <div className="ca-wait" role="status" aria-label="Reading what Claude wrote"><i /><i /><i /></div>}
    </ItemPanel>
  );

  if (sent) {
    const n = questions.length;
    return (
      <ItemPanel {...shell} eyebrow={sent.state === "failed" ? "Not delivered" : `You answered${kept?.a.reply ? "" : " · just now"}`} tone={sent.state === "failed" ? "now" : "green"} title={name}
        footer={<div className="ca-foot row"><button type="button" className="primary" onClick={onClose}>Back to Focus</button>{next}</div>}>
        {ask.text || n ? (
          <div className="ca-fold">
            <button type="button" aria-expanded={asked} onClick={() => setAsked(!asked)}>
              <span>{n > 1 ? `Claude asked ${n} questions` : n ? "Claude asked you a question" : "What Claude wrote"}{ask.at ? ` · ${when(ask.at)}` : ""}</span><i aria-hidden>›</i>
            </button>
            {asked ? ask.text ? <Markdown md={ask.text} /> : <ol className="ca-list">{questions.map((q, i) => <li key={i}>{q.q}</li>)}</ol> : null}
          </div>
        ) : null}
        <div className="ca-sent">
          <Bubble text={sent.text} />
          <p role="status">
            {sent.state === "delivered" ? (sent.mac ? "Sent to Claude on your Mac" : "Claude has it") : sent.state === "failed" ? `Not delivered${sent.error ? `: ${sent.error}` : ""}` : "On its way to Claude"}
            {sent.state === "pending" && sent.canUndo ? <button type="button" disabled={busy} onClick={undo}>Undo</button> : null}
            {sent.state === "failed" ? <button type="button" disabled={busy} onClick={() => send(sent.text)}>Try again</button> : null}
          </p>
          {sent.error && sent.state !== "failed" ? <p>{sent.error}</p> : null}
        </div>
        {sent.state === "failed" ? null : <p className="ca-quiet">Claude&apos;s next message shows up here. {sent.state === "delivered" ? "This is in Waiting on others until then." : "Once Claude has it, this moves off your Focus list and into Waiting on others."}</p>}
      </ItemPanel>
    );
  }

  const replyBox = (
    <div className="ca-foot">
      {!whole && !questions.length && ask.read?.chips.length ? (
        <div className="ca-chips">{ask.read.chips.map((c) => <button key={c} type="button" aria-pressed={draft.extra === c} onClick={() => setDraft({ extra: draft.extra === c ? "" : c })}>{c}</button>)}</div>
      ) : null}
      <div className="ca-reply">
        <Grow value={draft.extra} onChange={(v) => setDraft({ extra: v })} placeholder="Reply to Claude…" label="Reply to Claude" onSend={() => send(draft.extra)} />
        <button type="button" disabled={!draft.extra.trim() || busy} aria-label={copyOnly ? "Copy and open Claude" : "Send to Claude"} title={copyOnly ? "Copy and open Claude" : "Send to Claude (⌘↵)"} onClick={() => send(draft.extra)}>
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      {err ? <p className="ca-note" role="status">{err}</p> : copyOnly ? <p className="ca-note">I can&apos;t send into this chat from here. The arrow copies your reply and opens it.</p> : null}
    </div>
  );

  // The whole message: asked for, or all there is when the questions couldn't be read out of it.
  if (ask.text && (whole || !ask.read)) return (
    <ItemPanel {...shell} title={name} back={ask.read ? { label: questions.length ? `Back to the question${questions.length > 1 ? "s" : ""}` : "Back", onClick: () => setWhole(false) } : undefined} footer={replyBox}>
      <div className="ca-msg">
        <div className="ca-by"><span>Claude</span><span>{when(ask.at, true)}</span></div>
        <Markdown md={ask.text} />
      </div>
    </ItemPanel>
  );

  const read = ask.read!;
  if (questions.length) {
    const answered = questions.some((_, i) => draft.answers[i]?.trim()) || !!draft.extra.trim();
    return (
      <ItemPanel {...shell} eyebrow={`Claude is waiting on you${ask.at ? ` · since ${when(ask.at).replace(/^today, (.*)$/, "$1 today")}` : ""}`} tone="now" title={name} lede={read.lead}
        footer={
          <div className="ca-foot">
            <Grow boxed value={draft.extra} onChange={(v) => setDraft({ extra: v })} placeholder="Add anything else, or just say it here…" label="Add anything else" onSend={() => send(text)} />
            <div className="ca-send">
              <button type="button" className="primary" disabled={!answered || busy} onClick={() => send(text)}>{copyOnly ? "Copy and open Claude" : "Send to Claude"}</button>
              <span role="status">{err ?? (copyOnly ? "I can't send into this chat from here." : questions.length > 1 ? "Skip any. Claude is told which ones." : "")}</span>
            </div>
          </div>
        }>
        <div>
          {read.link || ask.text ? (
            <p className="ca-links">
              {read.link ? <a href={read.link.url} target="_blank" rel="noreferrer noopener">{read.link.label} ↗</a> : null}
              {ask.text ? <button type="button" onClick={() => setWhole(true)}>Read the whole message ›</button> : null}
            </p>
          ) : null}
          <ol className="ca-qs">
            {questions.map((q, i) => (
              <li key={i}>
                <i aria-hidden>{questions.length > 1 ? i + 1 : "?"}</i>
                <div>
                  <p id={`ca-q-${i}`}>{q.q}</p>
                  {q.options.length ? (
                    <div className="ca-chips" role="group" aria-labelledby={`ca-q-${i}`}>
                      {q.options.map((o) => <button key={o} type="button" aria-pressed={draft.answers[i] === o} onClick={() => setDraft({ answers: { ...draft.answers, [i]: draft.answers[i] === o ? "" : o } })}>{o}</button>)}
                    </div>
                  ) : <Grow boxed value={draft.answers[i] ?? ""} onChange={(v) => setDraft({ answers: { ...draft.answers, [i]: v } })} placeholder="Type your answer…" label={q.q} onSend={() => send(text)} />}
                  {q.hint ? <small>{q.hint}</small> : null}
                </div>
              </li>
            ))}
          </ol>
          {!ask.text && !ask.card ? <NoWords ask={ask} /> : null}
        </div>
      </ItemPanel>
    );
  }

  const rows: [string, string | null][] = [["You asked", read.asked], ["Claude did", read.did], ["Still open", read.open], ["Your part", read.part]];
  return (
    <ItemPanel {...shell} eyebrow={`Claude stopped here${ask.at ? ` · ${when(ask.at)}` : ""}`} tone="now" title={name} footer={replyBox}>
      <div>
        <p className="ca-h">Where it left off</p>
        <dl className="ca-left">{rows.filter(([, v]) => v).map(([l, v]) => <div key={l}><dt>{l}</dt><dd className={l === "Your part" ? "strong" : undefined}>{v}</dd></div>)}</dl>
        {ask.text ? <button type="button" className="ca-whole" onClick={() => setWhole(true)}>Read the whole message</button> : <NoWords ask={ask} />}
      </div>
    </ItemPanel>
  );
}

function fromReply(a: ClaudeAsk | undefined): Sent | null {
  if (!a?.reply) return null;
  const { state, text, error } = a.reply;
  return { text, state: state === "sending" ? "pending" : state, canUndo: state === "pending", error };
}

/** The questions came from my notes on the chat, not from Claude's own message. Say so. */
function NoWords({ ask }: { ask: ClaudeAsk }) {
  return <p className="ca-quiet ca-now">This is from my notes on the chat. {ask.via === "send" ? "Claude's own message comes in at the next check-in." : "Claude's own message is in the chat."}</p>;
}

/** Your reply as it was sent: each question quiet, your answer under it. */
function Bubble({ text }: { text: string }) {
  return (
    <div className="ca-bub">
      {text.split("\n\n").map((p, i) => {
        const [q, ...a] = p.split("\n");
        return a.length ? <p key={i}><small>{q}</small>{a.join("\n")}</p> : <p key={i}>{p}</p>;
      })}
    </div>
  );
}

function Grow({ value, onChange, placeholder, label, onSend, boxed }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; onSend: () => void; boxed?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const t = ref.current; if (!t) return; t.style.height = "0"; t.style.height = `${Math.min(t.scrollHeight, 160)}px`; }, [value]);
  return (
    <span className={`ca-in${boxed ? " boxed" : ""}`}>
      <textarea ref={ref} rows={1} value={value} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSend(); } }} />
    </span>
  );
}
