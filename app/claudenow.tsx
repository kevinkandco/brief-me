"use client";
import { useState } from "react";
import Link from "next/link";
import { TaskResultPanel } from "./taskhand";
import type { ClaudeNow, ClaudeItem } from "@/lib/claudeline";
import "./claudenow.css";

/**
 * Claude on several things at once, opened in place (Paper Pa1A, I and H). One quiet line that says how many
 * hand-offs are going and how many need you; tapped, it opens right there on the page (no card on top) with only
 * the ones that need you, and one line saying the rest are moving fine.
 */
export function ClaudeInPlace({ now, where = "focus", outside = false }: { now: ClaudeNow; where?: "focus" | "home"; outside?: boolean }) {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<ClaudeItem | null>(null);
  const total = now.needs.length + now.moving.length;
  if (!total) return null;
  const n = now.needs.length;
  const later = where === "focus" ? " when you're done here" : "";
  // In a focus block whose own tasks are listed above, this is only Claude's work outside the block (Paper Pa1D).
  const head = outside
    ? `Outside this block, Claude is on ${total === 1 ? "1 more thing" : `${total} more things`}. ${n ? `${n === 1 ? "1 needs" : `${n} need`} you${later}.` : total === 1 ? "It's moving fine." : "All moving fine."}`
    : `Claude is on ${total === 1 ? "1 thing" : `${total} things`} for you. ${n ? `${n === 1 ? "1 needs" : `${n} need`} you${later}.` : "All moving fine."}`;
  const act = (x: ClaudeItem) => (x.kind === "question" ? "Answer" : x.kind === "ready" ? "Read" : "See why");
  const fine = now.moving.map((m) => m.title);
  return (
    <div className={`cn cn-${where}${outside ? " cn-out" : ""}${open ? " open" : ""}`}>
      <button type="button" className="cn-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i aria-hidden>✦</i>{head}<span className="cn-chev" aria-hidden>{open ? "‹" : "›"}</span>
      </button>
      {open ? (
        <div className="cn-list">
          {now.needs.map((x) => (
            <div key={x.id} className={`cn-row k-${x.kind}`}>
              <span className="cn-t">
                <b>{x.kind === "question" ? `${x.title}: ${x.line}` : x.kind === "ready" ? `${x.title} is ready` : x.title}</b>
                <small>{x.kind === "question" ? "Claude finished the rest. Your answer goes back to it." : x.kind === "ready" ? x.line : x.line}</small>
              </span>
              {x.kind === "failed" || !x.loop_id
                ? <Link className="cn-go" href="/brief">{act(x)} ›</Link>
                : <button type="button" className="cn-go" onClick={() => setPanel(x)}>{act(x)} ›</button>}
            </div>
          ))}
          {fine.length ? (
            <p className="cn-fine">{fine.length === 1 ? `${fine[0]} is moving fine.` : `${fine.slice(0, -1).join(", ")} and ${fine[fine.length - 1]} are moving fine.`} You&apos;ll see {fine.length === 1 ? "it" : "them"} in your brief.</p>
          ) : null}
        </div>
      ) : null}
      {panel?.loop_id ? <TaskResultPanel loopId={panel.loop_id} task={{ title: panel.title, source: null, url: null }} onClose={() => setPanel(null)} /> : null}
    </div>
  );
}
