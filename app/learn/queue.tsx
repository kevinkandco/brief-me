"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { answerGuess, answerQuickCheck, toggleRule, undoLesson } from "../actions";
import { Sure } from "../quickcheck";
import type { Pick, QuickCheck } from "@/lib/firewall";
import type { Guess } from "@/lib/learn";

const LABEL: Record<Pick, string> = { now: "Right away", later: "Later is fine", never: "Never" };
const tz = "America/Los_Angeles";
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { weekday: "long", timeZone: tz }) : null);
const first = (n: string) => n.replace(/[<"].*$/, "").trim().split(/\s+/)[0] || n;

type Card = { kind: "check"; c: QuickCheck } | { kind: "guess"; g: Guess };
type Reveal = { c: QuickCheck; pick: Pick; bm: boolean; bl: boolean; lesson: { id: string; rule: string } | null };

function Steps({ n, total }: { n: number; total: number }) {
  const shown = Math.min(total, 12);
  return <span className="lq-steps" aria-hidden>{Array.from({ length: shown }, (_, i) => <i key={i} className={i < n ? "on" : ""} />)}</span>;
}

/**
 * One question at a time (Paper "Learning place", A and B). Timing checks and who-matters guesses take
 * turns. A wrong call on a check becomes a rule right away, shown with Undo.
 */
export function LearnQueue({ check, checksLeft, guesses }: { check: QuickCheck | null; checksLeft: number; guesses: Guess[] }) {
  const [nextCheck, setNextCheck] = useState<QuickCheck | null>(check);
  const [left, setLeft] = useState(guesses);
  const [turn, setTurn] = useState<"check" | "guess">(check ? "check" : "guess");
  const [n, setN] = useState(1);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [undone, setUndone] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [skippedChecks, setSkippedChecks] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const total = Math.max(n, (check ? checksLeft : 0) + guesses.length);

  const card: Card | null = (() => {
    const c = nextCheck && !skippedChecks.includes(nextCheck.item_key) ? nextCheck : null;
    const g = left[0];
    if (turn === "check" && c) return { kind: "check", c };
    if (g) return { kind: "guess", g };
    if (c) return { kind: "check", c };
    return null;
  })();

  const step = (from: Card["kind"]) => { setN((x) => x + 1); setTurn(from === "check" ? "guess" : "check"); setNote(null); };

  if (reveal) {
    const { c, bm, bl, lesson } = reveal;
    const head = bm && bl ? "We both got this one." : bm ? "Same call as me." : bl ? "Plain Claude got this one. I didn't." : "Neither of us got this one.";
    return (
      <section className="qc lq" aria-live="polite">
        <div className="lq-top"><span className="qc-eyebrow">{n} of {total} · Timing</span><Steps n={n} total={total} /></div>
        <h3 className="qc-q">{head}</h3>
        <div className="qc-rows">
          <div className="qc-row"><span className="who">Me</span><span className={`what${bm ? "" : " off"}`}>{LABEL[c.briefme.pick]}</span><Sure c={c.briefme.confidence} mine={bm} /></div>
          <div className="qc-row"><span className="who">Plain Claude</span><span className={`what${bl ? "" : " off"}`}>{LABEL[c.baseline.pick]}</span><Sure c={c.baseline.confidence} /></div>
        </div>
        {lesson ? (
          <p className="lq-learned">
            <span><b>Learned:</b> {lesson.rule}</span>
            {undone ? <span className="fine">Undone</span> : <button className="qc-link" onClick={() => start(async () => { await undoLesson(lesson.id); setUndone(true); })}>Undo</button>}
          </p>
        ) : null}
        <button className="qc-link" onClick={() => { setReveal(null); setUndone(false); step("check"); }}>Next</button>
      </section>
    );
  }

  if (!card) {
    return (
      <section className="qc lq lq-done">
        <h3 className="qc-q">That&apos;s everything for now.</h3>
        <p className="qc-note">What you answered is already in use. I&apos;ll have more after the next few check-ins.</p>
        <Link className="qc-link" href="/brief">Back to your brief</Link>
      </section>
    );
  }

  if (card.kind === "check") {
    const c = card.c;
    const answer = (pick: Pick) => start(async () => {
      const r = await answerQuickCheck(c.run_id, c.item_key, pick);
      setNextCheck(r.next ?? null);
      setReveal({ c, pick, bm: r.ok ? r.briefme : false, bl: r.ok ? r.baseline : false, lesson: r.ok ? r.lesson ?? null : null });
    });
    const meta = [c.item.from, c.item.source && c.item.source[0].toUpperCase() + c.item.source.slice(1), day(c.item.at ?? c.at)].filter(Boolean).join(" · ");
    return (
      <section className="qc lq">
        <div className="lq-top"><span className="qc-eyebrow">{n} of {total} · Timing</span><Steps n={n} total={total} /></div>
        <h3 className="qc-q">Did this need you?</h3>
        <div className="qc-item"><div className="t">{c.item.title}</div>{meta ? <div className="m">{meta}</div> : null}</div>
        <div className="qc-picks">{(["now", "later", "never"] as Pick[]).map((p) => <button key={p} disabled={pending} onClick={() => answer(p)}>{LABEL[p]}</button>)}</div>
        <div className="qc-foot">
          <span>Plain Claude and I both called it. You&apos;ll see after. If I got it wrong, it becomes a rule.</span>
          <button className="qc-link" disabled={pending} onClick={() => { setSkippedChecks((s) => [...s, c.item_key]); step("check"); }}>Skip</button>
        </div>
      </section>
    );
  }

  const g = card.g;
  const who = g.kind === "person" ? `Who is ${first(g.name)} to you?` : `Does ${g.kind === "channel" ? "#" : ""}${g.name} matter to you?`;
  const pick = (p: "always" | "normal" | "keep_out" | "dismiss") => start(async () => {
    await answerGuess(g.id, p, note);
    setLeft((l) => l.slice(1));
    step("guess");
  });
  return (
    <section className="qc lq">
      <div className="lq-top"><span className="qc-eyebrow">{n} of {total} · Who matters</span><Steps n={n} total={total} /></div>
      <h3 className="qc-q">{who}</h3>
      <div className="qc-item">
        <div className="lq-guess">{g.evidence || (g.note ? `My guess: ${g.note}.` : `${g.name} keeps coming up.`)}</div>
        {g.evidence && g.note ? <div className="lq-guess">My guess: {g.note}.</div> : null}
        <div className="m">From {g.from}</div>
      </div>
      {note !== null ? (
        <input className="lq-note" autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder={g.kind === "person" ? "My accountant, a client, my kid's coach…" : "What it is, in a few words"} aria-label="Who they are" />
      ) : null}
      <div className="qc-picks">
        <button disabled={pending} onClick={() => pick("always")}>Always tell me</button>
        <button disabled={pending} onClick={() => pick("normal")}>Use judgment</button>
        <button disabled={pending} onClick={() => pick("keep_out")}>Keep out</button>
      </div>
      <div className="qc-foot">
        {note === null ? <button className="qc-link" onClick={() => setNote(g.note ?? "")}>Wrong guess? Tell me {g.kind === "person" ? "who they are" : "what it is"} in a few words.</button> : <span>Pick one above to save it.</span>}
        <span className="lq-foot-r">
          <button className="qc-link" disabled={pending} onClick={() => pick("dismiss")}>Don&apos;t know them</button>
          <button className="qc-link" disabled={pending} onClick={() => { setLeft((l) => [...l.slice(1)]); step("guess"); }}>Skip</button>
        </span>
      </div>
    </section>
  );
}

/** "What I learned this week": each rule with where it came from, and Undo. */
export function LearnedList({ items }: { items: { id: string; rule: string; from: string; when: string }[] }) {
  const [gone, setGone] = useState<string[]>([]);
  const [, start] = useTransition();
  const live = items.filter((i) => !gone.includes(i.id));
  return (
    <section className="lq-list">
      <div className="lq-list-h"><span className="qc-eyebrow">What I learned this week · {live.length}</span><Link href="/settings#rules">All rules in What I know ›</Link></div>
      {live.length ? (
        <ul>
          {live.map((l) => (
            <li key={l.id}>
              <span className="lq-r"><span className="t">{l.rule}</span><span className="m">{l.from} · {l.when}</span></span>
              <button className="qc-link" onClick={() => { setGone((g) => [...g, l.id]); start(async () => { await undoLesson(l.id); }); }}>Undo</button>
            </li>
          ))}
        </ul>
      ) : <p className="qc-note">Nothing new this week. Triage and the questions above are how I pick things up.</p>}
    </section>
  );
}

/** Rules settled in code with no model (lib/rules.ts). Each has an undo, and an undone rule is never re-learned. */
export function CodeRules({ items }: { items: { id: string; match: string; verdict: string; why: string; active: boolean; hits: number }[] }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((i) => [i.id, i.active])));
  const [, start] = useTransition();
  const live = items.filter((i) => on[i.id]).length;
  return (
    <section className="lq-list" id="code-rules">
      <div className="lq-list-h"><span className="qc-eyebrow">Rules I follow without asking a model · {live}</span></div>
      <ul>
        {items.map((r) => (
          <li key={r.id} style={on[r.id] ? undefined : { opacity: 0.55 }}>
            <span className="lq-r">
              <span className="t">{r.verdict === "noise" ? `Keep out mail from ${r.match}` : `Mail from ${r.match} always makes the brief`}</span>
              <span className="m">{r.why}{r.hits ? ` · used ${r.hits} ${r.hits === 1 ? "time" : "times"}` : ""}</span>
            </span>
            <button className="qc-link" onClick={() => { const v = !on[r.id]; setOn((o) => ({ ...o, [r.id]: v })); start(async () => { await toggleRule(r.id, v); }); }}>
              {on[r.id] ? "Undo" : "Turn back on"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
