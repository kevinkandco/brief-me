"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { setMode } from "../actions";
import { ClaudeWhileAway } from "./batch";
import "./batch.css";

type Win = { until: string; label: string; reason: string };
export type PickerProps = { stamp: string; initial: "focus" | "away"; focus: Win; away: Win; tomorrow: string; nextMonday: string; suggestSmall: boolean; slackReady: boolean; evening?: boolean; smallN?: number; smallEx?: string | null };

const DURATIONS: [number, string][] = [[30, "30 min"], [60, "1 hour"], [120, "2 hours"]];

const Icon = ({ m }: { m: string }) =>
  m === "focus" ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /></svg>
  : m === "away" ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
  : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" /></svg>;

const TILES: [("focus" | "away" | "vacation"), string, string][] = [
  ["focus", "Focus", "One thing. Only what can't wait gets through."],
  ["away", "Away", "Off the desk or offline. I'll hold the rest."],
  ["vacation", "Vacation", "Days off. I catch what's slipping."],
];

function Go({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className="ss-go" disabled={pending}>{pending ? "Starting…" : label}</button>;
}

/** Step away without handing anything to Claude, when the sheet suggested some. */
function JustGo({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" name="nobatch" value="1" className="ss-just" disabled={pending}>{label}</button>;
}

/**
 * Step away, as one start sheet: three mode tiles (opened on the likely one), How long chips with the
 * smart default first, and one button. Used as the /away page and as the window the dock opens.
 */
export function ModePicker({ stamp, initial, focus, away, tomorrow, nextMonday, suggestSmall, slackReady, evening = false, smallN = 0, smallEx = null, onClose }: PickerProps & { onClose?: () => void }) {
  const [mode, setM] = useState<"focus" | "away" | "vacation">(initial);
  const [mins, setMins] = useState<number | null>(null); // null = the smart default
  const [awayTimed, setAwayTimed] = useState(!!away.until);
  const [small, setSmall] = useState(suggestSmall);
  const [batchN, setBatchN] = useState(0); // tasks ticked for Claude while you're away
  const go = mode === "focus" ? (mins ? `Start focus for ${DURATIONS.find((x) => x[0] === mins)?.[1]}` : `Start focus ${focus.label.toLowerCase()}`)
    : mode === "away" ? (awayTimed && away.until ? `Step away ${away.label.toLowerCase()}` : "Step away") : "Start vacation";
  const note = mode === "focus" ? (mins ? null : focus.reason)
    : mode === "away" ? (awayTimed && away.until ? away.reason : "Until you say you're back.")
    : null;

  return (
    <form action={setMode} className="ss" onSubmit={() => onClose && setTimeout(onClose, 50)}>
      <div className="ss-head">
        <span>Step away · {stamp}</span>
        {onClose ? <button type="button" className="ss-x" aria-label="Close" onClick={onClose}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg></button> : null}
      </div>
      <input type="hidden" name="mode" value={mode} />

      <div className="ss-tiles" role="radiogroup" aria-label="Mode">
        {TILES.map(([m, name, line]) => (
          <button type="button" key={m} role="radio" aria-checked={mode === m} className={`ss-tile t-${m}${mode === m ? " on" : ""}`} onClick={() => setM(m)}>
            <Icon m={m} /><b>{name}</b><small>{line}</small>
          </button>
        ))}
      </div>

      <div className="ss-label">{mode === "vacation" ? "Back on" : "How long"}</div>
      {mode === "focus" ? (
        <div className="ss-chips">
          <button type="button" className={mins === null ? "on" : ""} onClick={() => setMins(null)}>{focus.label}</button>
          {DURATIONS.map(([v, l]) => <button type="button" key={v} className={mins === v ? "on" : ""} onClick={() => setMins(v)}>{l}</button>)}
          {mins === null ? <input type="hidden" name="until_iso" value={focus.until} /> : <input type="hidden" name="minutes" value={mins} />}
        </div>
      ) : mode === "away" ? (
        <div className="ss-chips">
          {away.until ? <button type="button" className={awayTimed ? "on" : ""} onClick={() => setAwayTimed(true)}>{away.label}</button> : null}
          <button type="button" className={!awayTimed ? "on" : ""} onClick={() => setAwayTimed(false)}>Until I&apos;m back</button>
          {awayTimed && away.until ? <input type="hidden" name="until_iso" value={away.until} /> : null}
        </div>
      ) : (
        <div className="ss-chips"><input type="date" name="until_date" min={tomorrow} defaultValue={nextMonday} aria-label="Back on" /></div>
      )}
      {note ? <p className="ss-note">{note}</p> : null}

      {mode === "away" ? (
        <label className="ss-toggle">
          <span><b>Suggest something small</b><small>One at a time, whatever fits {evening ? "an evening" : "a break"}.{smallN && smallEx ? ` ${evening ? "Tonight" : "Right now"} that's ${smallN}, like ${smallEx}.` : ""} Off means nothing.</small></span>
          <input type="checkbox" name="suggest_small" checked={small} onChange={(e) => setSmall(e.target.checked)} />
          <i aria-hidden />
          {!small ? <input type="hidden" name="suggest_small" value="off" /> : null}
        </label>
      ) : null}

      {mode === "away" ? <ClaudeWhileAway backAt={awayTimed && away.until ? away.label.replace(/^until\s+/i, "") : null} onCount={setBatchN} /> : null}

      {mode === "away" && batchN ? (
        <div className="ss-gos"><Go label={`Hand off ${batchN} and step away`} /><JustGo label="Just step away" /></div>
      ) : <Go label={go} />}
      {mode === "away" && evening ? <p className="ss-foot">I&apos;ll remember your choice for evenings.</p>
        : slackReady ? <p className="ss-foot">Your Slack status and Do Not Disturb follow along.</p> : null}
    </form>
  );
}
