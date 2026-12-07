"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { setMode } from "./actions";
import { BackButton } from "./back";

const LABEL: Record<string, string> = { focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" };
const BACK: Record<string, string> = { focus: "Back to focus", away: "Back to away", offline: "Back to offline", vacation: "Back to vacation" };
const END: Record<string, string> = { focus: "End focus", away: "I'm back", offline: "Go online", vacation: "End vacation" };
const STILL: Record<string, string> = { focus: "Still focusing?", away: "Still away?", offline: "Still offline?", vacation: "Still on vacation?" };
const NUDGE_AFTER = 120_000;

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
};

/**
 * Shown on every page while a mode is on, so being in the app never looks like being back.
 * After two minutes in the app it asks once whether you're still in the mode.
 */
export function ModeBar({ mode, until, untilLabel, nudge }: { mode: string; until: string | null; untilLabel: string | null; nudge: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const n = nudge ? setTimeout(() => setAsk(true), NUDGE_AFTER) : null;
    return () => { clearInterval(t); if (n) clearTimeout(n); };
  }, [nudge]);
  const left = until ? new Date(until).getTime() - now : null;
  const clock = mode === "focus" && left != null ? fmt(left) : untilLabel ? `until ${untilLabel}` : null;
  return (
    <>
      <div className={`modebar mb-${mode}`} role="status">
        <span className="mb-l"><i aria-hidden />{LABEL[mode] ?? "Away"}{clock ? <><span className="dot">·</span><code>{clock}</code></> : null}</span>
        <span className="mb-note">Holding everything that can wait</span>
        <Link className="mb-back" href="/">{BACK[mode] ?? "Back"}</Link>
      </div>
      {ask ? (
        <div className="pk nudge" role="dialog" aria-modal="true" aria-label={STILL[mode]}>
          <button type="button" className="pk-scrim" aria-label="Close" onClick={() => setAsk(false)} />
          <div className="pk-sheet nd">
            <h2>{STILL[mode] ?? "Still away?"}</h2>
            <p className="pk-sub">You&apos;ve been in the app for a couple of minutes. Head back, or end {mode === "focus" ? "focus" : "it"} so I know you&apos;re around.</p>
            <div className="pk-btns">
              <Link className="pk-back" href="/">{BACK[mode] ?? "Back"}</Link>
              <form action={setMode}><input type="hidden" name="mode" value="" /><input type="hidden" name="then" value="brief" /><span className="pk-leave"><BackButton label={END[mode] ?? "I'm back"} /></span></form>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
