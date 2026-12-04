"use client";

import { useEffect, useState } from "react";
import { subscribePush } from "./actions";

function b64ToBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type State = "checking" | "unsupported" | "install" | "off" | "on" | "denied" | "working" | "error";

/** One button: turns on interrupts from the installed Brief Me app. */
export function Alerts({ compact, vapidKey }: { compact?: boolean; vapidKey: string | null }) {
  const [state, setState] = useState<State>("checking");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        const standalone = window.matchMedia("(display-mode: standalone)").matches;
        return setState(/iPhone|iPad/.test(navigator.userAgent) && !standalone ? "install" : "unsupported");
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      if (!vapidKey) return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await subscribePush(sub.toJSON() as { endpoint: string }); return setState("on"); }
      setState("off");
    })().catch(() => setState("error"));
  }, [vapidKey]);

  const turnOn = async () => {
    setState("working");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidKey ?? "") });
      const r = await subscribePush(sub.toJSON() as { endpoint: string });
      setState(r.ok ? "on" : "error");
    } catch {
      setState("error");
    }
  };

  if (state === "checking") return null;
  if (compact && state === "on") return null;
  const text: Record<State, string> = {
    checking: "",
    unsupported: "This browser can't show alerts. Open Brief Me from your home screen.",
    install: "To get alerts on iPhone, tap Share, then Add to Home Screen, and open Brief Me from there.",
    off: "",
    on: "Alerts are on for this device. Only what can't wait will buzz.",
    denied: "Notifications are blocked. Turn them on for Brief Me in your phone's Settings.",
    working: "",
    error: "That didn't work. Try again in a minute.",
  };
  return (
    <div className={`alerts ${compact ? "compact" : ""}`}>
      {state === "off" || state === "working" || state === "error" ? (
        <button className="primary" onClick={turnOn} disabled={state === "working"}>{state === "working" ? "Turning on…" : "Turn on alerts"}</button>
      ) : null}
      {text[state] ? <p className="fine">{text[state]}</p> : compact ? null : <p className="fine">Brief Me buzzes this phone only when something can&apos;t wait.</p>}
    </div>
  );
}
