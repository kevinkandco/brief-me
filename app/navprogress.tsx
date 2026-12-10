"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const SHOW_AFTER_MS = 90; // a page that's ready this fast needs no bar
const GIVE_UP_MS = 15_000;

/**
 * Instant feedback on every in-app link: the left-nav item you tapped lights up right away, and a thin bar
 * runs along the top until the next page is on screen. Pages are rendered on the server with live data, so
 * the screen used to sit still for a beat after a click with no sign anything was happening.
 */
export function NavProgress() {
  const path = usePathname();
  const sp = useSearchParams();
  const where = `${path}?${sp?.toString() ?? ""}`;
  const [state, setState] = useState<"idle" | "going" | "done">("idle");
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const pending = useRef(false);

  // Arrived: finish the bar and drop the optimistic highlight.
  useEffect(() => {
    if (!pending.current) return;
    pending.current = false;
    clear();
    document.querySelectorAll("[data-going]").forEach((el) => el.removeAttribute("data-going"));
    setState((s) => (s === "going" ? "done" : "idle"));
    timers.current.push(setTimeout(() => setState("idle"), 320));
  }, [where]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/audio/")) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // same page (or just a #hash)
      pending.current = true;
      clear();
      if (a.classList.contains("rl-i")) {
        a.setAttribute("data-going", "");
        a.closest(".rail, .rl-sheet")?.setAttribute("data-going", "");
      }
      timers.current.push(setTimeout(() => setState("going"), SHOW_AFTER_MS));
      timers.current.push(setTimeout(() => { pending.current = false; setState("idle"); document.querySelectorAll("[data-going]").forEach((el) => el.removeAttribute("data-going")); }, GIVE_UP_MS));
    };
    document.addEventListener("click", onClick);
    return () => { document.removeEventListener("click", onClick); clear(); };
  }, []);

  return <div className={`navbar-progress ${state}`} aria-hidden />;
}
