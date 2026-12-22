"use client";

import { useFormStatus } from "react-dom";

/** Paper Pa21: coming back is about the catch-up, so the button says that and opens the brief on what came in. */
export const CATCH_UP = "Catch me up";

/** "Catch me up", "I'm back" or "End focus", with visible progress, since it checks what changed before moving on. */
export function BackButton({ label = "I'm back" }: { label?: string }) {
  const catchUp = label === CATCH_UP;
  const { pending } = useFormStatus();
  return <button className={`primary${catchUp ? " catchup" : ""}`} type="submit" disabled={pending}>{pending ? (catchUp ? "Catching you up…" : "Checking what changed…") : label}</button>;
}
