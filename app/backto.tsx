"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { approveOutlineAction, readNowAction } from "./actions";
import { PopMenu } from "./popmenu";
import { TaskResultPanel } from "./taskhand";
import { backLines, morningBefore, morningWords, type Back, type BackPick } from "@/lib/backto";
import { plusDays, ymd } from "@/lib/comesback";
import "./backto.css";

/**
 * When Claude's work comes back (Paper "When Claude's work comes back (Dec 26)", Pa2F): the "Back to you" block in the
 * hand-off panel with its Change menu, the OK button on an outline, and the row for work that's done but held.
 */

export function BackToYou({ back, thing, editable, busy, onPick }: { back: Back; thing?: string | null; editable: boolean; busy: boolean; onPick: (p: BackPick) => void }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(false);
  const before = back.need_by ? morningBefore(back.need_by) : null;
  const onBefore = back.mode === "date" && !!before && back.at === before;
  const pick = (p: BackPick, close = true) => { onPick(p); if (close) { setOpen(false); setDay(false); } };
  const tomorrow = plusDays(ymd(Date.now()), 1);
  return (
    <section className="ho-sec bt">
      <div className="ho-h">
        <h3>Back to you</h3>
        {editable ? <button type="button" className="link" aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(!open); setDay(false); }}>Change ▾</button> : null}
      </div>
      {backLines(back).map((l) => <p key={l.head} className="bt-l"><b>{l.head}</b><small>{l.sub}</small></p>)}
      {open && editable ? (
        <PopMenu className="bt-menu" label="When it comes back" busy={busy} onClose={() => { setOpen(false); setDay(false); }}>
          <p className="bt-menu-h">Show me {thing ?? "the finished work"}</p>
          <Pick on={back.mode === "next"} label="In my next brief" busy={busy} onClick={() => pick({ mode: "next" })} />
          {before ? <Pick on={onBefore} label={cap(morningWords(before))} hint="The working day before you need it" busy={busy} onClick={() => pick({ mode: "date" })} /> : null}
          {day ? (
            <form className="cb-date bt-day" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("day") ?? ""); if (v) pick({ mode: "date", day: v }); }}>
              <input type="date" name="day" required autoFocus min={tomorrow} defaultValue={back.at ? ymd(back.at) : tomorrow} aria-label="Day" />
              <button type="submit" disabled={busy}>Set</button>
            </form>
          ) : <Pick on={back.mode === "date" && !onBefore} label={back.mode === "date" && !onBefore && back.at ? cap(morningWords(back.at)) : "Pick a day…"} hint={back.mode === "date" && !onBefore ? "Tap to pick another day" : undefined} busy={busy} onClick={() => setDay(true)} />}
          <Pick on={back.mode === "moment"} label="The moment it's done" hint="Sends you an alert" busy={busy} onClick={() => pick({ mode: "moment" })} />
          <hr />
          <button type="button" role="menuitemcheckbox" aria-checked={back.outline} className="bt-pick" disabled={busy} onClick={() => pick({ outline: !back.outline }, false)}>
            <span>Outline first<small>Claude waits for your OK</small></span><i className="bt-sw" aria-hidden />
          </button>
        </PopMenu>
      ) : null}
    </section>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Pick({ on, label, hint, busy, onClick }: { on: boolean; label: string; hint?: string; busy: boolean; onClick: () => void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={on} className="bt-pick" disabled={busy} onClick={onClick}>
      <span>{label}{hint ? <small>{hint}</small> : null}</span>{on ? <i aria-hidden>✓</i> : null}
    </button>
  );
}

/** "Looks right, write the rest": the one tap an outline needs. */
export function OutlineOk({ dispatchId, onOk }: { dispatchId: string; /** What happens next, in a sentence. */ onOk: (msg: string) => void }) {
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="primary bt-ok" disabled={busy} onClick={() => start(async () => {
        setErr(null);
        const r = await approveOutlineAction(dispatchId).catch(() => null);
        if (r?.ok) onOk(`Claude writes the rest now. ${r.when}`); else setErr(r?.error ?? "Couldn't start it. Try again.");
      })}>{busy ? "Starting…" : "Looks right, write the rest"}</button>
      {err ? <span className="ip-note th-err" role="alert">{err}</span> : null}
    </>
  );
}

export type HeldLine = { dispatchId: string; loopId: string; title: string; line: string };
/** Done early, waiting for its day. Read it now opens it right here, and it stays with you after that. */
export function HeldRow({ h }: { h: HeldLine }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [err, setErr] = useState(false);
  const read = () => start(async () => { setErr(false); const r = await readNowAction(h.dispatchId).catch(() => ({ ok: false })); if (r.ok) setOpen(true); else setErr(true); });
  return (
    <li className="cb-row bt-held" data-kr={h.dispatchId}>
      <span className="cb-row-t"><span className="cb-row-a">{h.title}</span><small>{err ? "Couldn't open it. Try again." : h.line}</small></span>
      <button type="button" className="bt-read" data-k="open" aria-haspopup="dialog" aria-expanded={open} disabled={busy} onClick={read}>{busy ? "Opening…" : "Read it now"}</button>
      {open ? createPortal(<TaskResultPanel loopId={h.loopId} task={{ title: h.title, source: null, url: null }} onClose={() => { setOpen(false); router.refresh(); }} />, document.body) : null}
    </li>
  );
}
