"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { autoRefresh, checkDone, openCheck } from "./actions";
import { announce } from "./status";

const AWAY_MS = 2 * 60_000; // a quick tab switch isn't "coming back"

/**
 * Coming back online refreshes the brief. On open, and whenever the app comes back to the foreground
 * after a couple of minutes, it rewrites the brief from what's already known (only if something changed),
 * asks for a fresh check-in when the last one is stale, and folds that in too when it lands.
 */
export function AutoBrief() {
  const router = useRouter();
  const path = usePathname();
  const busy = useRef(false);
  const hiddenAt = useRef<number | null>(null);
  const waiting = useRef<ReturnType<typeof setInterval> | null>(null);
  const skip = path?.startsWith("/login") || path?.startsWith("/landing");

  useEffect(() => {
    if (skip || document.querySelector("[data-landing]")) return;
    const watchCheck = (since: string | null) => {
      if (waiting.current) return;
      let tries = 0;
      waiting.current = setInterval(async () => {
        tries++;
        try {
          const r = await checkDone(since);
          if (r.done) { stop(); router.refresh(); return; }
        } catch {}
        if (tries > 40) stop(); // ~10 minutes, then give up quietly
      }, 15_000);
    };
    const stop = () => { if (waiting.current) clearInterval(waiting.current); waiting.current = null; announce("idle"); };
    const go = async () => {
      if (busy.current || document.visibilityState !== "visible") return;
      busy.current = true;
      announce("updating");
      try {
        const [brief, check] = await Promise.all([autoRefresh("open").catch(() => null), openCheck().catch(() => null)]);
        if (brief?.state === "composed") router.refresh();
        if (check?.state === "checking") { announce("checking"); watchCheck(check.last); }
        else announce("idle");
      } catch {
        announce("idle");
      } finally {
        busy.current = false;
      }
    };
    void go();
    const onVis = () => {
      if (document.visibilityState === "hidden") { hiddenAt.current = Date.now(); return; }
      const gone = hiddenAt.current ? Date.now() - hiddenAt.current : 0;
      hiddenAt.current = null;
      if (gone >= AWAY_MS) void go();
    };
    // Getting the connection back counts as coming back online, however short the gap.
    const onOnline = () => void go();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", onOnline);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("online", onOnline); stop(); };
  }, [skip, router]);

  return null;
}
