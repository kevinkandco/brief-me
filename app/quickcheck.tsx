"use client";

import { useEffect, useState, useTransition } from "react";
import { answerQuickCheck } from "./actions";
import type { CheckSide, Pick, QuickCheck } from "@/lib/firewall";

const LABEL: Record<Pick, string> = { now: "Right away", later: "Later is fine", never: "Never" };
const tz = "America/Los_Angeles";
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { weekday: "long", timeZone: tz }) : null);

/** How sure a call was, as signal bars plus a word. Nothing when the call came without a confidence. */
export function Sure({ c, mine }: { c: number | null; mine?: boolean }) {
  if (c == null) return null;
  const n = c >= 0.85 ? 4 : c >= 0.65 ? 3 : c >= 0.45 ? 2 : 1;
  const word = ["unsure", "leaning", "fairly sure", "sure"][n - 1];
  return (
    <span className={`sure${mine ? " mine" : ""}`} title={`${Math.round(c * 100)}% sure`}>
      <span className="bars" aria-hidden>{[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? "on" : ""} />)}</span>
      <span className="w">{word}</span>
    </span>
  );
}

/**
 * Quick checks (Paper: "Track record + quick checks", v2 B). One item at a time at the end of the brief:
 * "Did this need you?" with three answers. Kevin never sees either call first, so it stays blind; then he
 * sees what plain Claude and Brief Me said and how sure each was. Up to `max` per brief.
 */
export function QuickChecks({ first, max = 3 }: { first: QuickCheck | null; max?: number }) {
  const [cur, setCur] = useState<QuickCheck | null>(first);
  const [next, setNext] = useState<QuickCheck | null>(null);
  const [shown, setShown] = useState<{ pick: Pick; bm: boolean; bl: boolean } | null>(null);
  const [n, setN] = useState(1);
  const [gone, setGone] = useState(false);
  const [pending, start] = useTransition();

  const advance = () => { setShown(null); setCur(next); setN((x) => x + 1); };
  // The next check slides in on its own after a moment.
  useEffect(() => {
    if (!shown || n >= max || !next) return;
    const id = setTimeout(advance, 2600);
    return () => clearTimeout(id);
  }, [shown, n, max, next]); // eslint-disable-line react-hooks/exhaustive-deps

  if (gone || (!cur && !shown)) return null;
  const total = Math.min(max, (first?.left ?? 1));

  if (shown && cur) {
    const head = shown.bm && shown.bl ? "We both got this one." : shown.bm ? "Same call as me." : shown.bl ? "Plain Claude got this one. I didn't." : "Neither of us got this one.";
    const Row = ({ who, s, right, mine }: { who: string; s: CheckSide; right: boolean; mine?: boolean }) => (
      <div className="qc-row">
        <span className="who">{who}</span>
        <span className={`what${right ? "" : " off"}`}>{LABEL[s.pick]}</span>
        <Sure c={s.confidence} mine={mine && right} />
      </div>
    );
    const done = n >= max || !next;
    return (
      <section className="qc" id="checks" aria-live="polite">
        <div className="qc-eyebrow"><span>Quick check · {n} of {Math.max(total, n)}</span></div>
        <h3 className="qc-q">{head}</h3>
        <div className="qc-rows">
          <Row who="Me" s={cur.briefme} right={shown.bm} mine />
          <Row who="Plain Claude" s={cur.baseline} right={shown.bl} />
        </div>
        {cur.briefme.reason && !shown.bm ? <p className="qc-note">I said: {cur.briefme.reason}</p> : null}
        <p className="qc-note">
          {cur.briefme.confidence != null || cur.baseline.confidence != null ? "The bars show how sure each of us was. " : ""}
          {done ? (next ? "That's enough for today. Your track record updates as you go." : "That's all of them for now. Thank you.") : "The next one slides in on its own."}
        </p>
        {done ? <button className="qc-link" onClick={() => setGone(true)}>Done</button> : <button className="qc-link" onClick={advance}>Next</button>}
      </section>
    );
  }

  const c = cur!;
  const answer = (pick: Pick) => start(async () => {
    const r = await answerQuickCheck(c.run_id, c.item_key, pick);
    setNext(r.next ?? null);
    setShown({ pick, bm: r.ok ? r.briefme : false, bl: r.ok ? r.baseline : false });
  });
  const meta = [c.item.from, c.item.source && c.item.source[0].toUpperCase() + c.item.source.slice(1), day(c.item.at ?? c.at)].filter(Boolean).join(" · ");
  return (
    <section className="qc" id="checks">
      <div className="qc-eyebrow"><span>Quick check · {n} of {Math.max(total, n)}</span></div>
      <h3 className="qc-q">Did this need you?</h3>
      <div className="qc-item">
        <div className="t">{c.item.title}</div>
        {meta ? <div className="m">{meta}</div> : null}
      </div>
      <div className="qc-picks">
        {(["now", "later", "never"] as Pick[]).map((p) => <button key={p} disabled={pending} onClick={() => answer(p)}>{LABEL[p]}</button>)}
      </div>
      <div className="qc-foot">
        <span>Plain Claude and I both called it. You&apos;ll see after.</span>
        <button className="qc-link" disabled={pending} onClick={() => setGone(true)}>Skip</button>
      </div>
    </section>
  );
}
