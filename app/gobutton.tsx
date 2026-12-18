"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";

/**
 * A submit button for a form whose action ends in redirect("/"). If the redirect doesn't land (seen Dec 18 from
 * triage in the Mac app: focus started, the screen stayed put), go home once the action has finished.
 */
export function GoButton({ className, children, to = "/" }: { className?: string; children: React.ReactNode; to?: string }) {
  const { pending } = useFormStatus();
  const was = useRef(false);
  useEffect(() => {
    if (pending) { was.current = true; return; }
    if (!was.current) return;
    was.current = false;
    const from = window.location.pathname;
    const t = setTimeout(() => { if (window.location.pathname === from && from !== to) window.location.assign(to); }, 1200);
    return () => clearTimeout(t);
  }, [pending, to]);
  return <button type="submit" className={className} disabled={pending}>{pending ? "Starting…" : children}</button>;
}
