"use client";

import { useEffect, useRef, useState } from "react";
import { alwaysAction, readingBlockAdd, readLaterAction, undoReadLater } from "./actions/reading";
import type { ReadRef } from "@/lib/reading";
import "./reading.css";

/**
 * Read later, from anywhere an email shows up (Behind the scenes, triage, the brief, Needs you). One small card
 * says it's in Reading and offers what usually comes next: every issue from this sender, or today's block.
 */
const EV = "bm-read-later";
type Ask = { ref: ReadRef; undo?: () => void };
export function readLater(ref: ReadRef, undo?: () => void) { window.dispatchEvent(new CustomEvent<Ask>(EV, { detail: { ref, undo } })); }
/** Read now: it's added like Read later, then opened. */
export const readNow = (ref: ReadRef) => readLaterAction(ref);

type Added = Extract<Awaited<ReturnType<typeof readLaterAction>>, { ok: true }>;
export function ReadLaterHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [r, setR] = useState<Added | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [did, setDid] = useState<{ always?: boolean; block?: boolean }>({});
  const [hover, setHover] = useState(false);
  const turn = useRef(0);

  useEffect(() => {
    const on = (e: Event) => {
      const a = (e as CustomEvent<Ask>).detail;
      const mine = ++turn.current;
      setAsk(a); setR(null); setErr(null); setDid({});
      readLaterAction(a.ref).then((x) => {
        if (mine !== turn.current) return;
        if (x.ok) setR(x); else { setErr(x.error); a.undo?.(); }
      }).catch(() => { if (mine === turn.current) { setErr("Couldn't add it. Try again in a minute."); a.undo?.(); } });
    };
    window.addEventListener(EV, on);
    return () => window.removeEventListener(EV, on);
  }, []);
  // It leaves on its own, unless you're on it.
  useEffect(() => {
    if (!ask || hover || (!r && !err)) return;
    const t = setTimeout(() => setAsk(null), did.always || did.block ? 2500 : 7000);
    return () => clearTimeout(t);
  }, [ask, r, err, did, hover]);

  if (!ask) return null;
  const undo = async () => {
    if (!r) return;
    setAsk(null);
    if (did.always) await alwaysAction(r.sender, r.from, null, false);
    await undoReadLater(r.thread, ask.ref.loop ?? null);
    ask.undo?.();
  };
  return (
    <div className="rl8" role="status" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {err ? <div className="rl8-r on"><span>{err}</span><button type="button" className="rl8-u" onClick={() => setAsk(null)}>Close</button></div> : (
        <>
          <div className="rl8-r on"><span>Added to <a href="/read">Reading</a></span>{r ? <button type="button" className="rl8-u" onClick={undo}>Undo</button> : null}</div>
          {r && r.sender && r.issue && !r.always ? (
            did.always ? <div className="rl8-r"><span>Every issue from {r.from} comes here now</span></div>
              : <button type="button" className="rl8-r" onClick={async () => { const x = await alwaysAction(r.sender, r.from, null, true); if (x.ok) setDid((d) => ({ ...d, always: true })); else setErr(x.error); }}>Always bring me {r.from}</button>
          ) : null}
          {r?.block ? (
            did.block ? <div className="rl8-r"><span>It&apos;s in your {r.block.at} block</span></div>
              : <button type="button" className="rl8-r" onClick={async () => { const x = await readingBlockAdd(r.thread, r.block!.id); if (x.ok) setDid((d) => ({ ...d, block: true })); else setErr(x.error); }}>Put it in today&apos;s {r.block.at} block</button>
          ) : null}
        </>
      )}
    </div>
  );
}
