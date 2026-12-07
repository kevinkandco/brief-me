"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BackButton } from "./back";
import { autoRefresh, extendMode, setMode } from "./actions";
import { HoldToPeek, Peek, type PeekData } from "./peek";

const BG: Record<string, { dark: string; light?: string }> = {
  focus: { dark: "https://images.unsplash.com/photo-1448375240586-882707db888b?w=1920&q=80" },
  away: { dark: "https://images.unsplash.com/photo-1507400492013-162706c8c05e?w=1920&q=80" },
  offline: { dark: "https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1920&q=80", light: "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=1920&q=80" },
  vacation: { dark: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1920&q=80" },
};
const TITLE: Record<string, string> = { focus: "You're in Focus", away: "You're Away", offline: "You're Offline", vacation: "You're on Vacation" };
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
export function Guard({ mode, startedAt, until, untilLabel, watched, interrupts, held, peek, peekOpen = false }: { mode: string; startedAt: string; until: string | null; untilLabel: string | null; watched: number; interrupts: number; held: number; peek: PeekData; peekOpen?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const [peeking, setPeeking] = useState(peekOpen);
  const closePeek = useCallback(() => {
    setPeeking(false);
    // Drop ?peek so a reload lands on the guard, not back in the peek.
    if (window.location.search.includes("peek")) window.history.replaceState(null, "", "/");
  }, []);
  const [ext, setExt] = useState(false);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = until ? new Date(until).getTime() - now : null;
  // When the time runs out with the app open, come back online: close out the mode and refresh the brief.
  const router = useRouter();
  const ended = useRef(false);
  useEffect(() => {
    if (left == null || left > 0 || ended.current) return;
    ended.current = true;
    void autoRefresh("expired").catch(() => null).then((r) => router.push(r?.state === "composed" ? "/brief?back" : "/?back"));
  }, [left, router]);
  const timerLabel = mode === "focus" && left != null ? "Remaining" : mode === "offline" && untilLabel ? "Back" : "Time away";
  const timer = mode === "focus" && left != null ? fmt(left) : mode === "offline" && untilLabel ? `Until ${untilLabel}` : span(now - new Date(startedAt).getTime());
  const next = mode === "focus" ? "When your focus ends, your brief will be ready with everything that happened."
    : mode === "away" ? "When you're back, I'll have a catch-up brief ready."
    : mode === "vacation" ? `Enjoy the time off${untilLabel ? ` until ${untilLabel}` : ""}. I'll keep things from slipping.`
    : `You'll come back online ${untilLabel ? `at ${untilLabel}` : "when you say so"}.`;
  const bg = BG[mode] ?? BG.focus;
  const pill = mode === "focus" && left != null ? `${fmt(left)} left` : mode === "offline" && untilLabel ? `back at ${untilLabel}` : mode === "vacation" && untilLabel ? `until ${untilLabel}` : `${span(now - new Date(startedAt).getTime())} so far`;
  const waitFor = mode === "focus" ? (until ? `focus ends at ${untilLabel}` : "focus ends") : mode === "offline" && untilLabel ? untilLabel : "you're back";
  return (
    <div className={`guard m-${mode}${peeking ? " peeking" : ""}`}>
      <div className="g-bg g-dark" style={{ backgroundImage: `url('${bg.dark}')` }} />
      <div className="g-bg g-light" style={{ backgroundImage: `url('${bg.light ?? bg.dark}')` }} />
      <div className="g-veil" />
      <div className="g-in">
        <div className="g-ic" aria-hidden>{ICON[mode] ?? "◎"}</div>
        <div className="g-timer"><span>{timerLabel}</span><b>{timer}</b></div>
        <h1>{TITLE[mode] ?? "You're away"}</h1>
        <p className="g-sub">I&apos;m watching your apps. Only what can&apos;t wait will break through.</p>
        <p className="g-next">{next}</p>
        <div className="g-btns">
          {mode === "focus" ? (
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
        <HoldToPeek mode={mode} onPeek={() => setPeeking(true)} />
        <p className="g-stats">Since this started: {watched} watched · {interrupts} urgent · {held} held for you</p>
      </div>
      {peeking ? <Peek mode={mode} data={peek} pill={pill} waitFor={waitFor} onClose={closePeek} /> : null}
    </div>
  );
}
