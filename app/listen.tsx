"use client";

import { useEffect, useRef, useState } from "react";

/** Plays the spoken brief with the device's own voice when no recorded audio exists yet. */
export function Listen({ text }: { text: string }) {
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

  return (
    <button className="primary" type="button" onClick={play} style={{ margin: "4px 0 8px" }}>
      {state === "playing" ? "❚❚ Pause" : state === "paused" ? "▶ Resume" : "▶ Listen to your brief"}
    </button>
  );
}
