"use client";

import { useEffect, useRef, useState } from "react";
import { setMode } from "./actions";
import { BackButton } from "./back";

export type PeekRow = { id: string; title: string; source: string | null; at: string; why?: string | null };
export type PeekData = { since: string; needs: PeekRow[]; other: PeekRow[]; keptN: number; watched: number; interrupts: number };

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", calendar: "Calendar", claude: "Claude", codex: "Codex", github: "GitHub", linear: "Linear", asana: "Asana" };
const STAY: Record<string, string> = { focus: "Still in focus", away: "Still away", offline: "Still offline", vacation: "Still on vacation" };
const BACK: Record<string, string> = { focus: "Back to focus", away: "Stay away", offline: "Stay offline", vacation: "Back to vacation" };
const LEAVE: Record<string, string> = { focus: "End focus and open the full brief", away: "I'm back, open the full brief", offline: "Go online and open the full brief", vacation: "End vacation and open the full brief" };
const SECONDS = 60;
const TZ = "America/Los_Angeles";
const t = (d: string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const hm = (d: string) => t(d).replace(/\s?[AP]M$/, "");
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/**
 * A quick look while away. It never leaves the mode: the guard stays behind it, nothing is marked seen,
 * and it closes itself after a minute. Opening the full brief means ending the mode first.
 */
export function Peek({ mode, data, pill, waitFor, onClose }: { mode: string; data: PeekData; pill: string; waitFor: string; onClose: () => void }) {
  const [left, setLeft] = useState(SECONDS);
  useEffect(() => {
    const started = Date.now();
    const iv = setInterval(() => {
      const l = SECONDS - Math.floor((Date.now() - started) / 1000);
      setLeft(l);
      if (l <= 0) onClose();
    }, 250);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => { clearInterval(iv); window.removeEventListener("keydown", esc); };
  }, [onClose]);

  const { needs, other, keptN, watched, interrupts } = data;
  const came = needs.length + other.length;
  const verdict = needs.length ? (needs.length === 1 ? "One thing may need you." : `${needs.length} things may need you.`)
    : came ? "Nothing needs you yet." : "Nothing new yet.";
  const sub = needs.length
    ? `${interrupts ? `You've had ${plural(interrupts, "alert")}. ` : "Not urgent enough to interrupt. "}${came > needs.length ? `The rest can wait until ${waitFor}.` : `It can wait until ${waitFor}.`}`
    : came ? `${plural(came, "thing")} came in. ${came === 1 ? "It" : "All"} can wait until ${waitFor}.`
    : `It's been quiet since ${t(data.since)}.`;
  const shown = other.slice(0, Math.max(0, 4 - Math.min(needs.length, 2)));
  const more = other.length - shown.length + Math.max(0, needs.length - 2);

  return (
    <div className="pk" role="dialog" aria-modal="true" aria-label="Quick look at what came in">
      <button type="button" className="pk-scrim" aria-label="Close" onClick={onClose} />
      <div className="pk-pill"><b>{STAY[mode] ?? "Still away"}</b><span>·</span><code>{pill}</code></div>
      <div className="pk-sheet">
        <div className="pk-grip" />
        <div className="pk-top">
          <span>Quick look · since {t(data.since)}</span>
          <i><b style={{ width: `${(left / SECONDS) * 100}%` }} /></i>
          <code>0:{String(Math.max(0, left)).padStart(2, "0")}</code>
        </div>
        <h2>{verdict}</h2>
        <p className="pk-sub">{sub}</p>
        {came ? (
          <div className="pk-list">
            {needs.slice(0, 2).map((r) => (
              <div className="pk-need" key={r.id}>
                <div><span>{SRC[r.source ?? ""] ?? "New"} · may need you</span><code>{hm(r.at)}</code></div>
                <b>{r.title}</b>
                {r.why ? <p>{r.why}</p> : null}
              </div>
            ))}
            {shown.map((r) => (
              <div className="pk-row" key={r.id}>
                <span className={r.source === "claude" || r.source === "codex" ? "ag" : ""}>{SRC[r.source ?? ""] ?? "New"}</span>
                <b>{r.title}</b>
                <code>{hm(r.at)}</code>
              </div>
            ))}
            {more > 0 ? <p className="pk-more">+ {plural(more, "more thing")} in your next brief</p> : null}
          </div>
        ) : null}
        {keptN ? <p className="pk-more">+ {plural(keptN, "newsletter or notice", "newsletters and notices")} kept out</p> : null}
        <div className="pk-ok">
          <i />
          <span>Still watching{watched ? `. ${plural(watched, "message")} so far` : ""}{interrupts ? "" : ", none urgent"}. If something can&apos;t wait, I&apos;ll break through. Peeking doesn&apos;t mark anything seen.</span>
        </div>
        <div className="pk-btns">
          <button type="button" className="pk-back" onClick={onClose} autoFocus>{BACK[mode] ?? "Back"}</button>
          <form action={setMode}>
            <input type="hidden" name="mode" value="" /><input type="hidden" name="then" value="brief" />
            <LeaveButton label={LEAVE[mode] ?? "Open the full brief"} />
          </form>
        </div>
      </div>
    </div>
  );
}

function LeaveButton({ label }: { label: string }) {
  return <span className="pk-leave"><BackButton label={label} /></span>;
}

/** A little friction on the way in: press and hold, so a peek is a choice and not a reflex. */
export function HoldToPeek({ mode, onPeek }: { mode: string; onPeek: () => void }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = () => {
    if (timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => { timer.current = null; setHolding(false); onPeek(); }, 700);
  };
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setHolding(false); };
  const keeps = mode === "focus" ? "Your focus keeps running." : mode === "offline" ? "You stay offline." : mode === "vacation" ? "You stay on vacation." : "You stay away.";
  return (
    <div className="g-hold-wrap">
      <button type="button" className={`g-hold${holding ? " on" : ""}`}
        onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); start(); } }}
        onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") stop(); }}>
        <span className="fill" aria-hidden />
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
        <span>Hold to peek at what came in</span>
      </button>
      <span className="g-hold-note">A quick look. {keeps}</span>
    </div>
  );
}
