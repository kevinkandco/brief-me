"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { backPlanAction, moveBackAction } from "./actions";
import { PanelSection } from "./itempanel";
import { setUndo } from "./keys";
import { dayLabel, everyWords, nextAt, plusDays, quietPlan, ymd, type Wait } from "@/lib/comesback";
import "./comesback.css";

/**
 * When something you're waiting on comes back (Paper Pa24): the section in the item panel, the small menu on a
 * date, and the sheet that shows up right after you send something. All of them only move a date. Nothing is sent.
 */

/** What a tap or a sentence asks for. Resolved on the server (moveBackAction). */
export type Move = { said: string } | { every: number } | { day: string } | { deadline: string } | { deadline: null } | { never: true } | { undo: true };
type Moved = Awaited<ReturnType<typeof moveBackAction>>;
const NOT_A_DATE = "I didn't catch a date. Try “next Tuesday” or “every 2 days”.";
const tomorrow = () => plusDays(ymd(Date.now()), 1);

/** One move, with its error in words. onMoved also gets whether it closed ("no answer needed"). */
function useMove(id: string, onMoved: (r: Extract<Moved, { ok: true }>) => void) {
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const move = (m: Move) => {
    if (busy) return;
    setErr(null);
    start(async () => {
      const r = await moveBackAction(id, m).catch(() => null);
      if (r?.ok) onMoved(r); else setErr(r?.error ?? "Couldn't save that. Try again in a minute.");
    });
  };
  return { move, busy, err };
}

function SayIt({ onSay, busy, placeholder }: { onSay: (m: Move) => void; busy: boolean; placeholder: string }) {
  const [t, setT] = useState("");
  return (
    <form className="cb-say" onSubmit={(e) => { e.preventDefault(); if (t.trim()) onSay({ said: t.trim() }); }}>
      <input value={t} onChange={(e) => setT(e.target.value)} placeholder={placeholder} aria-label="Say when to bring it back" enterKeyHint="done" maxLength={200} disabled={busy} />
      {t.trim() ? <button type="submit" disabled={busy}>Set</button> : null}
    </form>
  );
}

function PickDay({ onPick, busy }: { onPick: (day: string) => void; busy: boolean }) {
  return (
    <form className="cb-date" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("day") ?? ""); if (v) onPick(v); }}>
      <input type="date" name="day" required autoFocus min={tomorrow()} defaultValue={tomorrow()} aria-label="Date" />
      <button type="submit" disabled={busy}>Set</button>
    </form>
  );
}

/** "Comes back", in the panel of something you're waiting on. */
export function ComesBack({ id, wait, onClosed }: { id: string; wait: Wait; onClosed: () => void }) {
  const router = useRouter();
  const [w, setW] = useState(wait);
  const [pick, setPick] = useState<"day" | "deadline" | null>(null);
  useEffect(() => { setW(wait); }, [wait]);
  // The message is read once for a deadline. If the minute check hasn't got to this one yet, opening it does.
  useEffect(() => {
    let on = true;
    backPlanAction(id, true).then((r) => { if (on && r) setW(r); }).catch(() => null);
    return () => { on = false; };
  }, [id]);
  const { move, busy, err } = useMove(id, (r) => {
    setPick(null);
    if (r.closed) { onClosed(); return; }
    if (r.wait) setW(r.wait);
    router.refresh();
  });
  const d = w.deadline;
  const chips = [2, 3, 5, ...(w.every && ![2, 3, 5].includes(w.every) && w.by === "you" ? [w.every] : [])];
  return (
    <>
      {d ? (
        <PanelSection label="You need an answer by">
          <button type="button" className="cb-big" aria-expanded={pick === "deadline"} onClick={() => setPick((p) => (p === "deadline" ? null : "deadline"))}>{d.label} <i aria-hidden>▾</i></button>
          {pick === "deadline" ? (
            <form className="cb-date" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("at") ?? ""); if (v) move({ deadline: v }); }}>
              <input type="datetime-local" name="at" required autoFocus defaultValue={local(d.at)} aria-label="You need an answer by" />
              <button type="submit" disabled={busy}>Set</button>
            </form>
          ) : null}
          {d.quote ? <p className="cb-why">From the conversation: “{d.quote}”</p> : null}
          <ol className="cb-tl">
            {w.sentDay ? <li><span>{w.sentDay}</span><i aria-hidden /><div><b>You asked {w.who}</b><small>Nothing back yet.</small></div></li> : null}
            <li className="back"><span>{w.day}</span><i aria-hidden /><div><b>Back in your brief</b><small>With a follow-up written.</small></div></li>
            {d.ping ? <li className="ping"><span>{d.ping}</span><i aria-hidden /><div><b>I&apos;ll interrupt you, once</b><small>Only if {w.who} is still quiet.</small></div></li> : null}
            <li><span>{d.label}</span><i aria-hidden /><div><b>You need it by now</b></div></li>
          </ol>
        </PanelSection>
      ) : (
        <PanelSection label="Comes back">
          <p className="cb-big">{w.big}</p>
          <p className="cb-why">{w.why} It&apos;ll be in your brief with a follow-up written.</p>
        </PanelSection>
      )}
      <div className="cb-set" aria-busy={busy}>
        {d ? <p className="cb-lab">Bring it back sooner or later</p> : null}
        <div className="cb-chips" role="group" aria-label="How often to follow up">
          {chips.map((n) => <button key={n} type="button" aria-pressed={!d && w.every === n} disabled={busy} onClick={() => move({ every: n })}>{n === 5 ? "Weekly" : n % 5 === 0 ? cap(everyWords(n)) : `Every ${n} days`}</button>)}
          <button type="button" aria-pressed={w.every === null} aria-expanded={pick === "day"} disabled={busy} onClick={() => setPick((p) => (p === "day" ? null : "day"))}>Pick a date</button>
        </div>
        {pick === "day" ? <PickDay busy={busy} onPick={(day) => move({ day })} /> : null}
        <SayIt key={w.at + (d?.at ?? "")} busy={busy} onSay={move} placeholder={d ? "Or say it: “tomorrow”" : "Or say it: “I need this by Friday”"} />
        {err ? <p className="cb-err" role="alert">{err === "when" ? NOT_A_DATE : err}</p> : null}
      </div>
      <PanelSection label={`If ${w.who} stays quiet`} rule>
        <p className="cb-why">{quietPlan(w)} I skip weekends and holidays.</p>
      </PanelSection>
    </>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A datetime-local value in Pacific time, like every other date here. */
function local(iso: string) {
  const t = new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "America/Los_Angeles" });
  return `${ymd(iso)}T${t}`;
}

/** The menu on a date: "Mon, Dec 28 ▾" on a row, "Wait longer ▾" on something that came back. */
export function WhenMenu({ id, who, handoff = false, never = true, onMoved, onClose }: { id: string; who: string; /** Handed to a person: it keeps one date, no rhythm. */ handoff?: boolean; /** Offer "No answer needed". */ never?: boolean; onMoved: (label: string, closed: boolean) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState(false);
  const { move, busy, err } = useMove(id, (r) => onMoved(r.day ?? "later", r.closed));
  useEffect(() => {
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "nearest" });
    const away = (e: PointerEvent) => { const t = e.target as Element; if (!ref.current?.contains(t) && !t.closest?.("[data-when]")) onClose(); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const on = (every: number) => dayLabel(nextAt({ every, kind: "other", by: "you", from: new Date().toISOString() }));
  return (
    <div className="tri-pop cb-menu" ref={ref} role="menu" aria-label="Bring it back" aria-busy={busy} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      {([[1, "Next working day"], [2, "In 2 working days"], [3, "In 3 working days"], [5, "In a week"], [10, "In two weeks"]] as const).map(([n, label]) => (
        <button key={n} type="button" role="menuitem" disabled={busy} onClick={() => move({ day: ymd(nextAt({ every: n, kind: "other", by: "you", from: new Date().toISOString() })) })}><span>{label}</span><small>{on(n)}</small></button>
      ))}
      {pick ? <PickDay busy={busy} onPick={(day) => move({ day })} /> : <button type="button" role="menuitem" onClick={() => setPick(true)}><span>Pick a date</span><small>›</small></button>}
      <SayIt busy={busy} onSay={move} placeholder={handoff ? "Or say it: “next Tuesday”" : "Or say it: “every 2 days”"} />
      {err ? <p className="cb-err" role="alert">{err === "when" ? NOT_A_DATE : err}</p> : null}
      {!handoff && never ? <><hr /><button type="button" role="menuitem" disabled={busy} onClick={() => move({ never: true })}><span>I don&apos;t need an answer</span></button></> : null}
      <p className="tri-pop-note">If {who} answers sooner, it comes back then.</p>
    </div>
  );
}

// ---------- right after you send ----------

const EV = "bm-back-after";
type Sent = { id: string; how: "sent" | "waiting" };
/** Something just went out, or you said they have it: say when it comes back, and let Kevin change it. */
export function backAfter(id: string, how: Sent["how"] = "sent") { window.dispatchEvent(new CustomEvent<Sent>(EV, { detail: { id, how } })); }

/**
 * "Sent to Dana. If Dana stays quiet, bring this back…" (Paper Pa24, F). It never blocks: leave it and the
 * suggested date stands. In triage it's one line at first, so it doesn't cover the next card's buttons.
 */
export function BackAfterHost() {
  const [s, setS] = useState<Sent | null>(null);
  const [w, setW] = useState<Wait | null>(null);
  const [full, setFull] = useState(true);
  const [done, setDone] = useState<string | null>(null);
  const [pick, setPick] = useState(false);
  const [held, setHeld] = useState(false);
  const turn = useRef(0);
  const touched = useRef(false);

  useEffect(() => {
    const on = (e: Event) => {
      const x = (e as CustomEvent<Sent>).detail;
      const mine = ++turn.current;
      const live = () => mine === turn.current;
      setS(null); setW(null); setDone(null); setPick(false); setHeld(false); touched.current = false;
      backPlanAction(x.id, false).then((p) => {
        if (!live() || !p || p.back) return; // it isn't waiting on anyone, so there's nothing to bring back
        setFull(!document.querySelector(".triage"));
        setW(p); setS(x);
        // What he just sent can name a deadline. The date follows, unless he already picked one.
        backPlanAction(x.id, true).then((r) => { if (live() && r && !touched.current) setW(r); }).catch(() => null);
      }).catch(() => null);
    };
    window.addEventListener(EV, on);
    return () => window.removeEventListener(EV, on);
  }, []);
  useEffect(() => {
    if (!s || held || pick) return;
    const t = setTimeout(() => setS(null), done ? 2600 : full ? 9000 : 6000);
    return () => clearTimeout(t);
  }, [s, w, held, pick, done, full]);

  const { move, busy, err } = useMove(s?.id ?? "", (r) => {
    setPick(false); setHeld(false);
    setDone(r.closed ? "Done. I won't bring it back." : `Back ${lower(r.day ?? "then")} if ${w?.who ?? "they"} ${w && w.who !== "them" ? "stays" : "stay"} quiet.`);
  });
  if (!s || !w) return null;
  const go = (m: Move) => { touched.current = true; move(m); };
  const name = w.who;
  const other = w.every === 2 ? 5 : 2;
  const lead = s.how === "waiting" ? `Waiting on ${name}` : `Sent to ${name}`;
  const why = w.deadline ? `before ${w.deadline.label}` : w.every ? (w.kind === "other" && w.why.includes("holidays") ? "after the holidays" : w.every === 5 ? "a week" : `${w.every} working days`) : "";
  return (
    <div className={`cb-after${full ? "" : " mini"}`} role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => { if (!pick) setHeld(false); }} onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false); }}>
      {done ? <p className="cb-done">{done}</p> : !full ? (
        <p className="cb-done"><span>{lead}. Back {lower(w.day)} if it&apos;s quiet.</span><button type="button" onClick={() => { setFull(true); setHeld(true); }}>Change</button></p>
      ) : (
        <>
          <div className="cb-h"><b>{lead}</b><button type="button" className="cb-x" aria-label="Close" onClick={() => setS(null)}>✕</button></div>
          <p className="cb-sub">If {name === "them" ? "they stay" : `${name} stays`} quiet, bring this back</p>
          <div className="cb-opts" aria-busy={busy}>
            <button type="button" className="on" aria-pressed onClick={() => setS(null)}><i aria-hidden /><span>{w.big}</span><small>{why}</small></button>
            <button type="button" aria-pressed={false} disabled={busy} onClick={() => go({ every: other })}><i aria-hidden /><span>{dayLabel(nextAt({ every: other, kind: w.kind, by: "you", from: new Date().toISOString() }))}</span><small>{other === 5 ? "a week" : "2 working days"}</small></button>
            {pick ? <PickDay busy={busy} onPick={(day) => go({ day })} /> : <button type="button" aria-pressed={false} onClick={() => { setPick(true); touched.current = true; }}><i aria-hidden /><span>Pick a date</span></button>}
            <button type="button" aria-pressed={false} disabled={busy} onClick={() => go({ never: true })}><i aria-hidden /><span>Never</span><small>no answer needed</small></button>
          </div>
          <SayIt busy={busy} onSay={go} placeholder="Or say it" />
          {err ? <p className="cb-err" role="alert">{err === "when" ? NOT_A_DATE : err}</p> : <p className="cb-foot">Leave it alone and I&apos;ll go with {lower(w.day)}.</p>}
        </>
      )}
    </div>
  );
}
const lower = (d: string) => (d === "Today" || d === "Tomorrow" ? d.toLowerCase() : d);

// ---------- a row on Waiting on others ----------

export type WaitLine = { who: string; what: string; line: string; day: string; back: boolean; handoff?: boolean; read?: string };

export function WaitRow({ id, w, selected, onOpen }: { id: string; w: WaitLine; selected?: boolean; onOpen: () => void }) {
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setNote(null); }, [w.day]);
  return (
    <li data-kr={id} className={`cb-row${selected ? " sel" : ""}${w.back ? " back" : ""}`}>
      <button type="button" className="cb-row-t" data-k="open" aria-haspopup="dialog" aria-expanded={!!selected} onClick={onOpen}>
        <span className="cb-row-a"><b>{w.who}</b> {w.what}</span>
        <small>{note ?? w.line}</small>
      </button>
      {w.back && w.read ? <button type="button" className="cb-read" onClick={onOpen}>{w.read}</button> : null}
      <span className="cb-when">
        <button type="button" data-k="later" data-when aria-haspopup="menu" aria-expanded={menu} aria-label={`${w.day}. Change when it comes back`} onClick={() => setMenu((m) => !m)}>{w.day} <i aria-hidden>▾</i></button>
        {menu ? <WhenMenu id={id} who={w.who} handoff={w.handoff} onClose={() => setMenu(false)} onMoved={(day, closed) => {
          setMenu(false); setNote(closed ? "Done. You don't need an answer." : `Moved to ${lower(day)}.`);
          if (!w.handoff) setUndo(() => { moveBackAction(id, { undo: true }).then(() => router.refresh()).catch(() => null); });
          router.refresh();
        }} /> : null}
      </span>
    </li>
  );
}
