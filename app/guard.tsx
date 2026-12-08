"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BackButton } from "./back";
import { autoRefresh, extendMode, setMode } from "./actions";
import { HoldButton, PeekView, useHoldToPeek, type PeekData } from "./peek";
import { useNow } from "./live";
import { FocusTask, SmallThing, type PickT, type RestT, type WorkingT } from "./focuspick";
import { Scene } from "./scene";
import { MusicLine } from "./music";
import type { Now } from "@/lib/spotify";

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
export function Guard({ mode, startedAt, until, untilLabel, watched, interrupts, held, peek, picks = [], working = null, small = [], evening = false, claudeOn = 0, prep = null, music = null, rest = { rest: [], more: 0, source: null }, owns = [] }: { mode: string; startedAt: string; until: string | null; untilLabel: string | null; watched: number; interrupts: number; held: number; peek: PeekData; picks?: PickT[]; working?: WorkingT; small?: PickT[]; evening?: boolean; claudeOn?: number; prep?: number | null; music?: Now | null; rest?: RestT; owns?: string[] }) {
  const now = useNow();
  const { stage, start, stop } = useHoldToPeek();
  const [ext, setExt] = useState(false);
  const focus = mode === "focus";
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
  const timerLabel = focus ? `Focus${until && untilLabel ? ` · until ${untilLabel}` : ""}${prep != null && untilLabel ? ` · then ${prep} min before your call` : ""}` : timed ? "Back" : "Time away";
  const timer = focus && left != null ? fmt(left) : focus ? span(now - new Date(startedAt).getTime()) : timed ? `Until ${untilLabel}` : span(now - new Date(startedAt).getTime());
  const next = mode === "focus" ? `When ${until ? "your focus ends" : "you end focus"}, your brief will be ready with everything that happened.`
    : mode === "away" ? "When you're back, I'll have a catch-up brief ready."
    : mode === "vacation" ? `Enjoy the time off${untilLabel ? ` until ${untilLabel}` : ""}. I'll keep things from slipping.`
    : `You'll come back online ${untilLabel ? `at ${untilLabel}` : "when you say so"}.`;
  const label = mode === "focus" && left != null ? `Focus · ${fmt(left)} left` : timed ? `Away · back at ${untilLabel}` : mode === "vacation" && untilLabel ? `Vacation · until ${untilLabel}` : `${({ focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" } as Record<string, string>)[mode] ?? "Away"} · ${span(now - new Date(startedAt).getTime())}`;
  const night = (mode === "away" || mode === "offline") && evening;
  const waitFor = mode === "focus" ? (until ? untilLabel! : "focus ends") : (mode === "offline" || mode === "away") && untilLabel ? untilLabel : "you're back";
  return (
    <div className={`guard m-${mode}${stage !== "idle" ? " peeking" : ""}`}>
      <Scene mode={mode} />
      <div className="g-veil" />
      <div className="g-in">
        {focus ? null : <div className="g-ic" aria-hidden>{ICON[mode] ?? "◎"}</div>}
        <div className={`g-timer${focus ? " g-tf" : ""}`}><span>{timerLabel}</span><b>{timer}</b></div>
        {focus ? <FocusTask picks={picks} rest={rest} working={working} owns={owns} />
          : <h1>{(mode === "away" || mode === "offline") && evening ? "No work tonight." : TITLE[mode] ?? "You're away"}</h1>}
        {focus ? null : <p className="g-sub">{night ? `Work waits for your ${untilLabel ? `${untilLabel} ` : "next "}brief.${peek.needs.length ? "" : " Nobody is waiting on you."}` : waitFor === "you're back" ? "Only what can't wait reaches you." : `Only what can't wait until ${waitFor} reaches you.`}{night ? "" : " Important but not urgent goes in your brief."}</p>}
        {(mode === "away" || mode === "offline") && small.length ? <SmallThing things={small} evening={evening} /> : null}
        {claudeOn > 0 ? <p className="g-claude"><span aria-hidden>✦</span> Claude is on {claudeOn === 1 ? "1 thing" : `${claudeOn} things`} you handed off. Results wait until {focus ? "focus ends" : "you're back"}.</p> : null}
        {music ? <MusicLine mode={mode} now={music} /> : null}
        {focus ? null : <p className="g-next">{night ? `Only something that can't wait${untilLabel ? ` until ${untilLabel}` : ""} reaches you. Important but not urgent goes in your morning brief.` : next}</p>}
        <div className="g-acts">
          <div className="g-pair">
            <HoldButton mode={mode} start={start} stop={stop} />
            <form action={setMode}><input type="hidden" name="mode" value="" /><BackButton label={END[mode] ?? "I'm back"} /></form>
          </div>
          {/* Extend only makes sense for a timed mode; "until I return" has no end time to push. */}
          {focus && until ? (
            <div className="g-extw">
              <button type="button" className="g-extt" aria-expanded={ext} onClick={() => setExt(!ext)}>
                Extend<svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d={ext ? "M18 15l-6-6-6 6" : "M6 9l6 6 6-6"} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              {ext ? (
                <>
                  <div className="g-ext">
                    {[15, 30, 60].map((m) => (
                      <form action={extendMode} key={m} onSubmit={() => setExt(false)}><input type="hidden" name="minutes" value={m} /><button type="submit" className={prep != null && m > prep ? "late" : ""}>+{m === 60 ? "1 hour" : `${m} min`}</button></form>
                    ))}
                  </div>
                  {prep != null && [15, 30, 60].some((m) => m > prep) ? <p className="g-extn">+{[15, 30, 60].find((m) => m > prep) === 60 ? "1 hour" : `${[15, 30, 60].find((m) => m > prep)} min`} runs into your call</p> : null}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        {focus
          ? <p className="g-foot">Since {new Date(startedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).replace(/ [AP]M$/, "")} I&apos;ve held {held} {held === 1 ? "thing" : "things"}. Only what can&apos;t wait{until ? ` until ${untilLabel}` : ""} gets through.</p>
          : <p className="g-stats">Since this started: {watched} watched · {interrupts} urgent · {held} held for you</p>}
      </div>
      <PeekView mode={mode} stage={stage} data={peek} label={label} waitFor={waitFor} small={(mode === "away" || mode === "offline") && small.length ? small[0].title : null} />
    </div>
  );
}
