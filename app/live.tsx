"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

const POLL_MS = 60_000; // while the app is on screen, look again about once a minute
const MIN_GAP_MS = 10_000;
const FAST_MS = 6_000; // while a confirmed reply is still on its way // focus + visibilitychange often fire together; one refresh is enough
const LIVE_PATHS = ["/", "/brief", "/away"]; // triage and settings hold work in progress, so they stay put

/**
 * A clock that keeps ticking and snaps to the right time the moment the app is back on screen.
 * Browsers (and the Mac app's web view) slow or pause timers in the background, so without the
 * resync a timer can read minutes behind for a beat after you come back.
 */
export function useNow(every = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const sync = () => setNow(Date.now());
    const t = setInterval(sync, every);
    const onVis = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", sync);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("focus", sync); };
  }, [every]);
  return now;
}

/** Something on screen the person is in the middle of: a peek, typing, or a form being sent. */
const busy = () => {
  if (document.querySelector(".guard.peeking, [data-live-hold]")) return true;
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return true;
  if (document.querySelector("button[type=submit]:disabled")) return true; // a server action is pending
  return false;
};

/**
 * Keeps the numbers on screen current without a page reload. On coming back to the app (tab, window
 * or the Mac app), on reconnecting, and once a minute while visible, it re-fetches the server data in
 * place (router.refresh), so counts, the brief and the guard update while timers, the ask box and
 * scroll stay as they are. It waits while you're mid-peek or typing, and catches up right after.
 */
export function LiveData() {
  const router = useRouter();
  const path = usePathname() ?? "";
  const last = useRef(Date.now());
  const owed = useRef(false);
  const live = LIVE_PATHS.includes(path);

  useEffect(() => {
    if (!live || document.querySelector("[data-landing]")) return;
    const refresh = (force = false) => {
      if (document.visibilityState !== "visible") return;
      if (!force && Date.now() - last.current < MIN_GAP_MS) return;
      if (busy()) { owed.current = true; return; }
      owed.current = false;
      last.current = Date.now();
      router.refresh();
    };
    const onVis = () => { if (document.visibilityState === "visible") refresh(); };
    const onFocus = () => refresh();
    const onOnline = () => refresh(true);
    // Catch up as soon as a peek ends or the ask box loses focus.
    const settle = () => { if (owed.current) setTimeout(() => refresh(true), 150); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("pointerup", settle);
    window.addEventListener("keyup", settle);
    document.addEventListener("focusout", settle);
    const t = setInterval(() => refresh(), POLL_MS);
    // A reply is on its way to Slack or Claude: look every few seconds so "Sending…" flips as soon as it lands.
    const fast = setInterval(() => { if (document.querySelector("[data-delivering]")) refresh(true); }, FAST_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pointerup", settle);
      window.removeEventListener("keyup", settle);
      document.removeEventListener("focusout", settle);
      clearInterval(t);
      clearInterval(fast);
    };
  }, [live, router]);

  return null;
}
