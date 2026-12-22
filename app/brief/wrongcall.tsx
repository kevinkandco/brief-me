"use client";

import { useEffect, useRef, useState } from "react";
import { answerReadingAction, undoReadingAction, undoWrongAction, wrongCallAction, wrongScopeAction } from "../actions";
import { readLaterAction, undoReadLater } from "../actions/reading";
import type { Scope, Wrong } from "@/lib/calls";
import type { KeptMail } from "@/lib/fyi";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * After Wrong call on something kept out (Paper Pa1Z, D). It's in the brief as soon as this shows, and the first
 * choice is already picked, so one tap is enough. A newsletter goes to Reading instead, unless it needed you.
 */
export function WrongCall({ m, news, onUndone }: { m: KeptMail; news: boolean; onUndone: () => void }) {
  const [reading, setReading] = useState(news);
  return reading ? <ToReading m={m} onUndone={onUndone} onBrief={() => setReading(false)} /> : <ToBrief m={m} onUndone={onUndone} />;
}

const who = (m: KeptMail) => m.senderName.replace(/\s*<.*$/, "").replace(/^"|"$/g, "");

function Box({ said, choices, on, busy, err, onPick, onUndo, lead }: {
  said: string; lead: string; choices: { key: string; label: string }[]; on: string | null; busy: boolean; err: string | null; onPick: (k: string) => void; onUndo: (() => void) | null;
}) {
  return (
    <div className="wc" role="status">
      <div className="wc-top"><b>{said}</b>{onUndo ? <button type="button" onClick={onUndo} disabled={busy}>Undo</button> : null}</div>
      {choices.length ? <>
        <p>{lead}</p>
        <div className="wc-chips" role="radiogroup" aria-label={lead}>
          {choices.map((c) => <button key={c.key} type="button" role="radio" aria-checked={on === c.key} className={on === c.key ? "on" : undefined} disabled={busy} onClick={() => onPick(c.key)}>{c.label}</button>)}
        </div>
      </> : null}
      {err ? <p role="alert">{err}</p> : null}
    </div>
  );
}

function ToBrief({ m, onUndone }: { m: KeptMail; onUndone: () => void }) {
  const [w, setW] = useState<Wrong | null>(null);
  const [scope, setScope] = useState<Scope>("kind");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    wrongCallAction(m.id).then((r) => { if (r.ok) setW(r.r); else setErr(r.error); }).catch(() => setErr("Couldn't do that. Try again in a minute."));
  }, [m.id]);
  const pick = async (to: Scope) => {
    if (!w || busy || to === scope) return;
    const was = scope;
    setBusy(true); setErr(null); setScope(to);
    const r = await wrongScopeAction(m.id, w, was, to).catch(() => null);
    if (r?.ok) setW({ ...w, ...r.r }); else { setScope(was); setErr(r?.error ?? "Couldn't change that. Try again in a minute."); }
    setBusy(false);
  };
  const undo = async () => {
    if (!w || busy) return;
    setBusy(true);
    const r = await undoWrongAction(m.id, w, scope).catch(() => null);
    setBusy(false);
    if (r?.ok) onUndone(); else setErr(r?.error ?? "Couldn't undo that. Try again in a minute.");
  };
  return (
    <Box said={w ? "Got it. It's in your brief now." : err ? "That didn't work." : "Putting it in your brief…"} lead="From now on I'll bring you" on={scope} busy={busy} err={err} onUndo={w ? undo : null}
      onPick={(k) => void pick(k as Scope)}
      choices={w ? [{ key: "kind", label: cap(w.like) }, { key: "sender", label: `Everything from ${who(m)}` }, { key: "one", label: "Nothing new, only this one" }] : []} />
  );
}

function ToReading({ m, onUndone, onBrief }: { m: KeptMail; onUndone: () => void; onBrief: () => void }) {
  const [every, setEvery] = useState(true);
  const [thread, setThread] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    (async () => {
      const r = await readLaterAction({ mail: m.id });
      if (!r.ok) return setErr(r.error);
      const a = await answerReadingAction(m.id, true);
      if (!a.ok) setEvery(false);
      setThread(r.thread);
    })().catch(() => setErr("Couldn't do that. Try again in a minute."));
  }, [m.id]);
  const back = async () => { if (every) await undoReadingAction(m.id, true); if (thread) await undoReadLater(thread); };
  const run = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); setErr(null); try { await f(); } catch { setErr("Couldn't change that. Try again in a minute."); } setBusy(false); };
  return (
    <Box said={thread ? "Got it. It's in Reading now." : err ? "That didn't work." : "Adding it to Reading…"} lead="From now on I'll bring you" on={every ? "every" : "one"} busy={busy} err={err}
      onUndo={thread ? () => void run(async () => { await back(); onUndone(); }) : null}
      onPick={(k) => void run(async () => {
        if (k === "brief") { await back(); onBrief(); return; }
        if (k === "every" && !every) { await answerReadingAction(m.id, true); setEvery(true); }
        if (k === "one" && every) { await undoReadingAction(m.id, true); await readLaterAction({ mail: m.id }); setEvery(false); }
      })}
      choices={thread ? [{ key: "every", label: `Every issue of ${who(m)}` }, { key: "one", label: "Nothing new, only this one" }, { key: "brief", label: "It needed me. Put it in my brief" }] : []} />
  );
}
