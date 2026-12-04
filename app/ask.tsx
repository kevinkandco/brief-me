"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ask } from "./actions";

const Bubble = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
);
const SendIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg>
);

/**
 * The quiet ask bar from the Lovable build: small at rest, suggestions only appear once you tap into it,
 * answers come from Kevin's own items. `floating` pins it to the bottom of the screen (brief page).
 */
export function Ask({ suggestions, placeholder = "Ask what's next…", chip, floating = false }: { suggestions: string[]; placeholder?: string; chip?: string; floating?: boolean }) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const out = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node) && !q.trim()) setFocused(false); };
    document.addEventListener("mousedown", out);
    return () => document.removeEventListener("mousedown", out);
  }, [q]);

  const go = (text: string) => {
    if (!text.trim()) return;
    setQ(""); setAnswer(null);
    start(async () => {
      const r = await ask(text);
      setAnswer(r.ok && r.answer ? r.answer : r.error ?? "Couldn't answer that");
    });
  };

  return (
    <div ref={wrap} className={`ask ${floating ? "floating" : ""} ${focused ? "on" : ""}`}>
      {answer || pending ? (
        <div className="ask-a">
          <span className="spark" aria-hidden>✦</span>
          <p>{pending ? "Thinking…" : answer}</p>
          {!pending ? <button type="button" className="x" aria-label="Dismiss" onClick={() => setAnswer(null)}>×</button> : null}
        </div>
      ) : null}
      {floating && focused && !answer && !pending ? (
        <div className="ask-sugg">{suggestions.map((s) => <button key={s} type="button" onClick={() => go(s)}>{s}</button>)}</div>
      ) : null}
      <form className="ask-box" onClick={() => input.current?.focus()} onSubmit={(e) => { e.preventDefault(); go(q); }}>
        <span className="ic"><Bubble /></span>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocused(true)}
          onKeyDown={(e) => { if (e.key === "Escape") { setFocused(false); input.current?.blur(); } }}
          placeholder={placeholder} aria-label="Ask Brief Me" />
        {q.trim() ? <button type="submit" className="send" aria-label="Ask"><SendIcon /></button> : focused && chip ? <span className="chip">{chip}</span> : null}
      </form>
      {!floating && focused && !answer && !pending ? (
        <div className="ask-sugg">{suggestions.map((s) => <button key={s} type="button" onClick={() => go(s)}>{s}</button>)}</div>
      ) : null}
    </div>
  );
}
