"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { DelegatePanel } from "./delegate";

/** "have Kelsey look over…" typed in the ask box or ⌘K opens the hand-off panel from anywhere (Paper Pb1L A). */
const EVT = "bm:delegate";

export function openDelegatePanel(loopId: string) {
  window.dispatchEvent(new CustomEvent<string>(EVT, { detail: loopId }));
}

/** Mounted once (layout). */
export function DelegateHost() {
  const [loop, setLoop] = useState<{ id: string; k: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (id) setLoop({ id, k: Date.now() }); };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  if (!loop) return null;
  return createPortal(<DelegatePanel key={loop.k} loopId={loop.id} onClose={() => setLoop(null)} />, document.body);
}
