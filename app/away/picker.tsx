"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { setMode } from "../actions";

type Win = { until: string; label: string; reason: string };
type Props = { stamp: string; initial: "focus" | "away"; focus: Win; away: Win; tomorrow: string; nextMonday: string; suggestSmall: boolean; slackReady: boolean; evening?: boolean; smallN?: number; smallEx?: string | null };

const DURATIONS: [number, string][] = [[30, "30 min"], [60, "1 hour"], [90, "1.5 hours"], [120, "2 hours"]];

function Go({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className="primary mp-go" disabled={pending}>{pending ? "Starting…" : label}</button>;
}

/** Step away: three modes, opened on the likely one. Away covers off-the-desk and offline. */
export function ModePicker({ stamp, initial, focus, away, tomorrow, nextMonday, suggestSmall, slackReady, evening = false, smallN = 0, smallEx = null }: Props) {
  const [mode, setM] = useState<"focus" | "away" | "vacation">(initial);
  const [mins, setMins] = useState<number | null>(null); // null = the smart default
  const [awayTimed, setAwayTimed] = useState(!!away.until);
  const [small, setSmall] = useState(suggestSmall);
  const go = mode === "focus" ? (mins ? `Start focus for ${DURATIONS.find((x) => x[0] === mins)?.[1]}` : `Start focus ${focus.label.toLowerCase()}`)
    : mode === "away" ? (awayTimed && away.until ? `Step away ${away.label.toLowerCase()}` : "Step away") : "Start vacation";
  const likely = (m: string) => (m === initial ? <span className="mp-likely">Likely now</span> : null);

  return (
    <form action={setMode} className="mp">
      <div className="eyebrow">Step away · {stamp}</div>
      <h1>What are you stepping into?</h1>
      <p className="sub">I picked the likely one from your calendar. Only what can&apos;t wait reaches you.</p>
      <input type="hidden" name="mode" value={mode} />

      <div className="mp-list" role="radiogroup" aria-label="Mode">
        <div className={`mp-row m-focus${mode === "focus" ? " on" : ""}`} role="radio" aria-checked={mode === "focus"} tabIndex={0} onClick={() => setM("focus")}>
          <div className="mp-top"><span className="mp-ic" aria-hidden>◉</span><b>Focus</b>{likely("focus")}</div>
          <p>Heads down on one thing. I&apos;ll suggest what, and keep the rest out.</p>
          {mode === "focus" ? (
            <div className="mp-opts">
              <button type="button" className={`mp-chip${mins === null ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); setMins(null); }}>{focus.label}</button>
              {mins === null ? <span className="mp-why">{focus.reason}</span> : null}
              {DURATIONS.map(([v, l]) => (
                <button type="button" key={v} className={`mp-chip${mins === v ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); setMins(v); }}>{l}</button>
              ))}
              {mins === null ? <input type="hidden" name="until_iso" value={focus.until} /> : <input type="hidden" name="minutes" value={mins} />}
            </div>
          ) : null}
        </div>

        <div className={`mp-row m-away${mode === "away" ? " on" : ""}`} role="radio" aria-checked={mode === "away"} tabIndex={0} onClick={() => setM("away")}>
          <div className="mp-top"><span className="mp-ic" aria-hidden>☾</span><b>Away</b>{likely("away")}</div>
          <p>{mode === "away" ? away.reason : "Off the desk or offline. Same thing to me."}</p>
          {mode === "away" ? (
            <>
              <div className="mp-opts">
                {away.until ? <button type="button" className={`mp-chip${awayTimed ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); setAwayTimed(true); }}>{away.label}</button> : null}
                <button type="button" className={`mp-chip${!awayTimed ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); setAwayTimed(false); }}>Until I&apos;m back</button>
                {awayTimed && away.until ? <input type="hidden" name="until_iso" value={away.until} /> : null}
              </div>
              <label className="mp-toggle" onClick={(e) => e.stopPropagation()}>
                <span><b>Suggest something small</b><small>Personal or work, whatever fits {evening ? "an evening" : "a break"}.{smallN && smallEx ? ` ${evening ? "Tonight" : "Right now"} that's ${smallN}, like ${smallEx}.` : ""} One at a time. Off means nothing.</small></span>
                <input type="checkbox" name="suggest_small" checked={small} onChange={(e) => setSmall(e.target.checked)} />
                <i aria-hidden />
              </label>
              {!small ? <input type="hidden" name="suggest_small" value="off" /> : null}
            </>
          ) : null}
        </div>

        <div className={`mp-row m-vacation${mode === "vacation" ? " on" : ""}`} role="radio" aria-checked={mode === "vacation"} tabIndex={0} onClick={() => setM("vacation")}>
          <div className="mp-top"><span className="mp-ic" aria-hidden>✈</span><b>Vacation</b></div>
          <p>Days off. I catch what&apos;s slipping while you&apos;re gone.</p>
          {mode === "vacation" ? (
            <div className="mp-opts" onClick={(e) => e.stopPropagation()}>
              <span className="mp-why">Back on</span>
              <input type="date" name="until_date" min={tomorrow} defaultValue={nextMonday} />
            </div>
          ) : null}
        </div>
      </div>

      <Go label={go} />
      <p className="mp-note">{mode === "away" && evening ? "I'll remember your choice for evenings. You can flip it any time." : `I'll hold everything that can wait and brief you when you're back.${slackReady ? " Your Slack status and Do Not Disturb follow along." : ""}`}</p>
    </form>
  );
}
