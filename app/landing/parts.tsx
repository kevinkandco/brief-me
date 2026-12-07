"use client";

import { useState } from "react";

export function Waitlist({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setState("busy");
    try {
      const r = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, from: id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Something went wrong. Try again in a minute.");
      setState("done");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Something went wrong.");
      setState("error");
    }
  }
  if (state === "done")
    return <p className="lp-done">You&apos;re on the list. I&apos;ll email you when there&apos;s room.</p>;
  return (
    <form className="lp-form" onSubmit={submit}>
      <label htmlFor={`wl-${id}`} className="lp-sr">Email</label>
      <input id={`wl-${id}`} name="email" type="email" required placeholder="you@work.com" autoComplete="email" />
      <button type="submit" disabled={state === "busy"}>{state === "busy" ? "Joining…" : "Join the waitlist"}</button>
      {state === "error" ? <p className="lp-err" role="alert">{msg}</p> : null}
    </form>
  );
}
