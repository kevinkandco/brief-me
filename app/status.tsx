"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { refreshBrief } from "./actions";

/** What the background auto-refresh (app/autobrief.tsx) is doing right now. */
export type AutoState = "idle" | "checking" | "updating";
declare global { interface Window { __bmAuto?: AutoState } }
export const announce = (s: AutoState) => {
  window.__bmAuto = s;
  window.dispatchEvent(new CustomEvent<AutoState>("bm:auto", { detail: s }));
};

function UpdateButton() {
  const { pending } = useFormStatus();
  return <button className="link" type="submit" disabled={pending}>{pending ? "Updating…" : "Update now"}</button>;
}

/**
 * One line under the greeting that says whether the brief is current, and what's happening if it isn't.
 * The brief refreshes itself when you come back, so a manual button only shows when something arrived
 * after the brief and no refresh is already under way.
 */
export function BriefStatus({ madeAt, last, next, voicing, newer, quiet = false }: {
  madeAt: string | null; last: string | null; next: string; voicing: boolean; newer: number;
  /** Say nothing when all is well: the Live pill carries "up to date". */
  quiet?: boolean;
}) {
  const router = useRouter();
  const [auto, setAuto] = useState<AutoState>("idle");

  useEffect(() => {
    setAuto(window.__bmAuto ?? "idle");
    const on = (e: Event) => setAuto((e as CustomEvent<AutoState>).detail);
    window.addEventListener("bm:auto", on);
    return () => window.removeEventListener("bm:auto", on);
  }, []);

  // While the voice is being made, look again every few seconds so the player appears when it's ready.
  useEffect(() => {
    if (!voicing) return;
    let n = 0;
    const t = setInterval(() => { if (++n > 30) clearInterval(t); else router.refresh(); }, 6000);
    return () => clearInterval(t);
  }, [voicing, router]);

  const spin = (text: string) => <p className="b-status busy"><span className="spin" aria-hidden /><span>{text}</span></p>;
  if (auto === "checking") return spin(`Checking what's new${last ? ` since ${last}` : ""}…`);
  if (auto === "updating") return spin("Looking for anything new…");
  if (!madeAt) return <p className="b-status">No brief yet · next check {next}</p>;
  if (voicing) return spin("Voicing your brief…");
  if (newer > 0) {
    return (
      <form action={refreshBrief} className="b-status stale">
        <span className="dot" aria-hidden />
        <span>{newer} new since {madeAt}</span>
        <UpdateButton />
      </form>
    );
  }
  if (quiet) return null;
  return <p className="b-status"><span className="dot" aria-hidden /><span>Up to date · next check {next}</span></p>;
}
