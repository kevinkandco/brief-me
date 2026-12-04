"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { checkDone, openCheck } from "./actions";

const TZ = "America/Los_Angeles";
const at = (d: string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const synced = (d: string | null) => {
  if (!d) return "Not synced yet";
  const s = Math.floor((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "Synced just now";
  if (s < 3600) return `Synced ${Math.floor(s / 60)}m ago`;
  return `Synced ${Math.floor(s / 3600)}h ago`;
};

/**
 * The Lite freshness line: "Synced 12m ago". Opening the app (or coming back to it) asks for a check-in
 * when the last one is stale, shows that it's looking, and refreshes the page when the run lands, so the
 * "N new since your brief" strip reflects what actually came in.
 */
export function Freshness({ last: initial, next, late }: { last: string | null; next: string; late: boolean }) {
  const router = useRouter();
  const [last, setLast] = useState(initial);
  const [checking, setChecking] = useState<string | null>(null); // the last_run_at we're waiting to move past
  const [, tick] = useState(0);
  const busy = useRef(false);

  useEffect(() => setLast(initial), [initial]);

  useEffect(() => {
    const go = async () => {
      if (busy.current || document.visibilityState !== "visible") return;
      busy.current = true;
      try {
        const r = await openCheck();
        if (r.state === "checking") setChecking(r.last ?? "");
      } catch {}
      busy.current = false;
    };
    void go();
    const onVis = () => { if (document.visibilityState === "visible") void go(); };
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => { document.removeEventListener("visibilitychange", onVis); clearInterval(t); };
  }, []);

  useEffect(() => {
    if (checking === null) return;
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      try {
        const r = await checkDone(checking || null);
        if (r.done) { setLast(r.last); setChecking(null); router.refresh(); return; }
      } catch {}
      if (tries > 40) setChecking(null); // ~10 minutes, then give up quietly
    }, 15_000);
    return () => clearInterval(t);
  }, [checking, router]);

  if (checking !== null) {
    return (
      <p className="meta-line checking">
        <span className="orb"><span className="spin" /></span>
        Checking what came in{last ? ` since ${at(last)}` : ""}…
      </p>
    );
  }
  return (
    <p className={`meta-line ${late ? "late" : ""}`}>
      {synced(last)} · Next {at(next)}{late ? " · A check is late" : ""}
    </p>
  );
}
