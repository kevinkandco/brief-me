"use client";

import { useFormStatus } from "react-dom";

/** "I'm back" with visible progress, since it checks what changed before moving on. */
export function BackButton({ label = "I'm back" }: { label?: string }) {
  const { pending } = useFormStatus();
  return <button className="primary" type="submit" disabled={pending}>{pending ? "Checking what changed…" : label}</button>;
}
