"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BackButton } from "./back";
import { autoRefresh, extendMode, setMode } from "./actions";
import { HoldButton, PeekView, useHoldToPeek, type PeekData } from "./peek";
import { useNow } from "./live";
import { PickCard, SmallThing, WorkingOn, type PickT, type WorkingT } from "./focuspick";

const BG: Record<string, { dark: string; light?: string }> = {
  focus: { dark: "https://images.unsplash.com/photo-1448375240586-882707db888b?w=1920&q=80" },
  away: { dark: "https://images.unsplash.com/photo-1507400492013-162706c8c05e?w=1920&q=80" },
  offline: { dark: "https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1920&q=80", light: "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=1920&q=80" },
  vacation: { dark: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1920&q=80" },
};
const TITLE: Record<string, string> = { focus: "You're in Focus", away: "You're Away", offline: "You're Away", vacation: "You're on Vacation" };
const ICON: Record<string, string> = { focus: "◎", away: "☾", offline: "◌", vacation: "✈" };
const END: Record<string, string> = { focus: "End focus", away: "I'm back", offline: "Go online now", vacation: "End vacation now" };

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
};
const span = (ms: number) => {
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
};

/** Focus, away, offline and vacation, Lovable-style: a calm full-screen guard with a live timer and one way out. */
export function Guard({ mode, startedAt, until, untilLabel, watched, interrupts, held, peek, picks = [], working = null, small = [], evening = false, claudeOn = 0, prep = null }: { mode: string; startedAt: string; until: string | null; untilLabel: string | null; watched: number; interrupts: number; held: number; peek: PeekData; picks?: PickT[]; working?: WorkingT; small?: PickT[]; evening?: boolean; claudeOn?: number; prep?: number | null }) {
  const now = useNow();
  const { stage, start, stop } = useHoldToPeek();
  const [ext, setExt] = useState(false);
  const left = until ? new Date(until).getTime() - now : null;
  // When the time runs out with the app open, come back online: close out the mode and refresh the brief.
  const router = useRouter();
  const ended = useRef(false);
  useEffect(() => {
    if (left == null || left > 0 || ended.current) return;
    ended.current = true;
    void autoRefresh("expired").catch(() => null).then((r) => router.push(r?.state === "composed" ? "/brief?back" : "/?back"));
  }, [left, router]);
  const timed = (mode === "offline" || mode === "away") && !!untilLabel;
  const timerLabel = mode === "focus" && left != null ? (prep != null && untilLabel ? `Until ${untilLabel} · then ${prep} min before your call` : "Remaining") : timed ? "Back" : "Time away";
  const timer = mode === "focus" && left != null ? fmt(left)   : timed ? `Until ${untilLabel}` : span(now - new Date(startedAt).getTime());
  const next = mode === "focus" ? `When ${until ? "your focus ends" : "you end focus"}, your brief will be ready with everything that happened.`
    : mode === "away" ? "When you're back, I'll have a catch-up brief ready."
    : mode === "vacation" ? `Enjoy the time off${untilLabel ? ` until ${untilLabel}` : ""}. I'll keep things from slipping.`
    : `You'll come back online ${untilLabel ? `at ${untilLabel}` : "when you say so"}.`;
  const bg = BG[mode] ?? BG.focus;
  const label = mode === "focus" && left != null ? `Focus · ${fmt(left)} left` : timed ? `Away · back at ${untilLabel}` : mode === "vacation" && untilLabel ? `Vacation · until ${untilLabel}` : `${({ focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" } as Record<string, string>)[mode] ?? "Away"} · ${span(now - new Date(startedAt).getTime())}`;
  const night = (mode === "away" || mode === "offline") && evening;
  const waitFor = mode === "focus" ? (until ? untilLabel! : "focus ends") : (mode === "offline" || mode === "away") && untilLabel ? untilLabel : "you're back";
  return (
    <div className={`guard m-${mode}${stage !== "idle" ? " peeking" : ""}`}>
      <div className="g-bg g-dark" style={{ backgroundImage: `url('${bg.dark}')` }} />
      <div className="g-bg g-light" style={{ backgroundImage: `url('${bg.light ?? bg.dark}')` }} />
      <div className="g-veil" />
      <div className="g-in">
        <div className="g-ic" aria-hidden>{ICON[mode] ?? "◎"}</div>
        <div className="g-timer"><span>{timerLabel}</span><b>{timer}</b></div>
        {mode === "focus" && working?.title ? <WorkingOn working={working} picks={picks} />
          : mode === "focus" && !working?.none ? <PickCard picks={picks} windowMin={left != null ? Math.max(1, Math.round(left / 60000)) : null} />
          : <h1>{(mode === "away" || mode === "offline") && evening ? "No work tonight." : TITLE[mode] ?? "You're away"}</h1>}
        <p className="g-sub">{night ? `Work waits for your ${untilLabel ? `${untilLabel} ` : "next "}brief.${peek.needs.length ? "" : " Nobody is waiting on you."}` : waitFor === "you're back" ? "Only what can't wait reaches you." : `Only what can't wait until ${waitFor} reaches you.`}{night ? "" : " Important but not urgent goes in your brief."}</p>
        {(mode === "away" || mode === "offline") && small.length ? <SmallThing things={small} evening={evening} /> : null}
        {claudeOn > 0 ? <p className="g-claude"><span aria-hidden>✦</span> Claude is on {claudeOn === 1 ? "1 thing" : `${claudeOn} things`} you handed off. Results wait until {mode === "focus" ? "focus ends" : "you're back"}.</p> : null}
        <p className="g-next">{night ? `Only something that can't wait${untilLabel ? ` until ${untilLabel}` : ""} reaches you. Important but not urgent goes in your morning brief.` : next}</p>
        <div className="g-btns">
          {/* Extend only makes sense for a timed mode; "until I return" has no end time to push. */}
          {mode === "focus" && until ? (
            ext ? (
              <div className="g-ext">
                {[15, 30, 60].map((m) => (
                  <form action={extendMode} key={m}><input type="hidden" name="minutes" value={m} /><button type="submit">+{m === 60 ? "1 hr" : `${m} min`}</button></form>
                ))}
                <button type="button" className="ghost" onClick={() => setExt(false)}>Cancel</button>
              </div>
            ) : <button type="button" className="g-pill" onClick={() => setExt(true)}>Extend time</button>
          ) : null}
          <form action={setMode}><input type="hidden" name="mode" value="" /><BackButton label={END[mode] ?? "I'm back"} /></form>
        </div>
        <HoldButton mode={mode} start={start} stop={stop} />
        <p className="g-stats">Since this started: {watched} watched · {interrupts} urgent · {held} held for you</p>
      </div>
      <PeekView mode={mode} stage={stage} data={peek} label={label} waitFor={waitFor} small={(mode === "away" || mode === "offline") && small.length ? small[0].title : null} />
    </div>
  );
}
