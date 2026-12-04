"use client";

import { useState, useTransition } from "react";
import { ask } from "./actions";

/** "Ask what's next…", answered from Kevin's own items. */
export function Ask({ suggestions }: { suggestions: string[] }) {
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const go = (text: string) => {
    if (!text.trim()) return;
    setErr(null); setAnswer(null); setQ(text);
    start(async () => {
      const r = await ask(text);
      if (r.ok && r.answer) setAnswer(r.answer); else setErr(r.error ?? "Couldn't answer that");
    });
  };
  return (
    <div className="ask">
      {answer || err || pending ? (
        <div className="ask-a">
          <span className="spark" aria-hidden>✦</span>
          <p>{pending ? "Thinking…" : answer ?? err}</p>
          {!pending ? <button type="button" className="x" aria-label="Dismiss" onClick={() => { setAnswer(null); setErr(null); }}>×</button> : null}
        </div>
      ) : null}
      <form className="ask-box" onSubmit={(e) => { e.preventDefault(); go(q); }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask what's next…" aria-label="Ask Brief Me" />
      </form>
      <div className="ask-sugg">
        {suggestions.map((s) => <button key={s} type="button" onClick={() => go(s)}>{s}</button>)}
      </div>
    </div>
  );
}
