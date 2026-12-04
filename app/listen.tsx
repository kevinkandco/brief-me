"use client";

import { useEffect, useRef, useState } from "react";

/** Plays the spoken brief with the device's own voice when no recorded audio exists yet. */
export function Listen({ text, label }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "playing" | "paused">("idle");
  const [ok, setOk] = useState(false);
  const utter = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    setOk(typeof window !== "undefined" && "speechSynthesis" in window);
    return () => window.speechSynthesis?.cancel();
  }, []);

  if (!ok) return null;

  function pickVoice() {
    const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
    const prefs = ["Ava (Premium)", "Zoe (Premium)", "Samantha (Enhanced)", "Ava (Enhanced)", "Google US English", "Samantha"];
    for (const p of prefs) {
      const v = voices.find((x) => x.name.includes(p));
      if (v) return v;
    }
    return voices.find((v) => v.localService) ?? voices[0];
  }

  function play() {
    const s = window.speechSynthesis;
    if (state === "paused") { s.resume(); setState("playing"); return; }
    if (state === "playing") { s.pause(); setState("paused"); return; }
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 1.02;
    u.onend = () => setState("idle");
    utter.current = u;
    s.speak(u);
    setState("playing");
  }

  const bars = [6, 12, 8, 16, 10, 14, 7, 11, 5, 13, 9, 15, 6, 10];
  return (
    <div className={`listen ${state === "playing" ? "on" : ""}`}>
      <button className="play" type="button" onClick={play} aria-label={state === "playing" ? "Pause" : "Listen to your brief"}>
        {state === "playing" ? (
          <svg width="12" height="12" viewBox="0 0 12 12"><rect x="2" y="1" width="3" height="10" rx="1" fill="currentColor" /><rect x="7" y="1" width="3" height="10" rx="1" fill="currentColor" /></svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor" /></svg>
        )}
      </button>
      <span className="wave" aria-hidden="true">{bars.map((h, i) => <i key={i} style={{ height: h, animationDelay: `${i * 70}ms` }} />)}</span>
      <span className="fine" style={{ color: "var(--sub)" }}>{state === "paused" ? "Paused" : label ?? "Listen"}</span>
    </div>
  );
}
