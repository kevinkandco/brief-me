"use client";

import Link from "next/link";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { draftNudge, saveDraft, triage } from "./actions";
import { Icon, SourceMark, type IconName } from "./icons";
import { setUndo } from "./keys";

const KEY = { done: "done", snooze: "later", waiting: "waiting", dismiss: "dismiss" } as const;

/**
 * One row of the list pages (Needs you, Waiting on others, Calendar), in the style Kevin picked from the
 * Lovable follow-ups list: no card around the list, "Name — subject", then always the same two small
 * icon buttons (the main action, then Done or Later; the label shows on hover), a fixed-width status
 * pill, and the time. Nothing hides behind "+N more".
 */
export type Tone = "orange" | "yellow" | "teal" | "grey";
export type RowAct =
  | { kind: "link"; href: string; label: string; icon: IconName; external?: boolean }
  | { kind: "triage"; action: "done" | "snooze" | "waiting" | "dismiss"; snooze?: string; label: string; icon: IconName; doneLabel?: string }
  | { kind: "nudge"; label: string; icon: IconName };

export type LRowProps = {
  id: string;
  source?: string | null;
  /** Small mark instead of a source tile (Calendar rows show the time instead). */
  lead?: ReactNode;
  name?: string | null;
  subject: string;
  /** Grey, after the subject: "you handed this off Tue". */
  note?: string | null;
  /** Green line under the row: what changed. */
  green?: string | null;
  /** Where tapping the row goes (the item in the panel, the source, the event). */
  href?: string | null;
  acts: [RowAct?, RowAct?];
  pill?: { text: string; tone: Tone } | null;
  time?: string | null;
  /** Wider pill column (Calendar). */
  wide?: boolean;
  dim?: boolean;
  /** Open the item in the right panel instead of following href. */
  onOpen?: () => void;
  selected?: boolean;
};

function ActButton({ a, id, onGone, onNudge }: { a: RowAct; id: string; onGone: (msg: string) => void; onNudge: () => void }) {
  const [pending, start] = useTransition();
  if (a.kind === "link") {
    return a.external
      ? <a className="lr-btn" data-k="source" href={a.href} target="_blank" rel="noreferrer" title={a.label} aria-label={a.label}><Icon name={a.icon} size={13} /></a>
      : <Link className="lr-btn" href={a.href} title={a.label} aria-label={a.label}><Icon name={a.icon} size={13} /></Link>;
  }
  if (a.kind === "nudge") {
    return <button type="button" className="lr-btn" data-k="reply" title={a.label} aria-label={a.label} onClick={onNudge}><Icon name={a.icon} size={13} /></button>;
  }
  return (
    <button type="button" className="lr-btn" data-k={KEY[a.action]} title={a.label} aria-label={a.label} disabled={pending}
      onClick={() => start(async () => { const r = await triage(id, a.action, a.snooze); if (r.ok) onGone(a.doneLabel ?? "Done"); })}>
      <Icon name={a.icon} size={13} />
    </button>
  );
}

/** A drafted follow-up, in place. Save puts it in drafts; Brief Me never sends it on its own. */
function NudgeBox({ id, onClose }: { id: string; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<"writing" | "idle" | "saved" | "copied" | "error">("writing");
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    draftNudge(id).catch(() => ({ ok: false as const })).then((r) => {
      if (!live) return;
      if (r.ok && "text" in r && r.text) { setText(r.text); setState("idle"); } else setState("error");
    });
    return () => { live = false; };
  }, [id]);
  if (text === null) return <div className="lr-nudge"><p className="lr-nudge-s">{state === "error" ? "Couldn't draft a nudge for this one." : "Writing a short nudge…"}</p>{state === "error" ? <button type="button" className="link quiet" onClick={onClose}>Close</button> : null}</div>;
  return (
    <div className="lr-nudge">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} />
      <div className="lr-nudge-acts">
        <button type="button" className="link" disabled={pending} onClick={() => start(async () => { const r = await saveDraft(id, text); setState(r.ok ? "saved" : "error"); })}>{state === "saved" ? "Saved to drafts" : "Save to drafts"}</button>
        <button type="button" className="link quiet" onClick={() => { navigator.clipboard?.writeText(text).then(() => setState("copied")).catch(() => null); }}>{state === "copied" ? "Copied" : "Copy"}</button>
        <button type="button" className="link quiet" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

export function LRow(p: LRowProps) {
  const [gone, setGone0] = useState<string | null>(null);
  // Z puts a row back after a Done / Later / Waiting / Dismiss from the list.
  const setGone = (msg: string) => { setGone0(msg); setUndo(() => { setGone0(null); triage(p.id, "reopen").catch(() => null); }); };
  const [nudging, setNudging] = useState(false);
  if (gone) return <li className="lr gone"><span className="lr-gone">{gone} · {p.subject}</span></li>;
  const text = (
    <span className="lr-text">
      {p.name ? <b>{p.name}</b> : null}{p.name ? <span className="lr-dash"> — </span> : null}<span className="lr-subj">{p.subject}</span>
      {p.note ? <span className="lr-note"> · {p.note}</span> : null}
    </span>
  );
  return (
    <li data-kr={p.id} className={`lr${p.dim ? " dim" : ""}${p.wide ? " wide" : ""}${p.selected ? " sel" : ""}`}>
      <div className="lr-main">
        {p.lead ?? <SourceMark source={p.source} />}
        {p.onOpen ? <button type="button" className="lr-t" data-k="open" onClick={p.onOpen} aria-haspopup="dialog" aria-expanded={!!p.selected}>{text}</button>
          : p.href ? (p.href.startsWith("http") ? <a className="lr-t" data-k="open" href={p.href} target="_blank" rel="noreferrer">{text}</a> : <Link className="lr-t" data-k="open" href={p.href}>{text}</Link>) : <span className="lr-t">{text}</span>}
        <span className="lr-acts">
          {p.acts.map((a, i) => (a ? <ActButton key={i} a={a} id={p.id} onGone={setGone} onNudge={() => setNudging((n) => !n)} /> : <span key={i} className="lr-btn ghost" aria-hidden />))}
        </span>
        <span className={`lr-pill${p.pill ? ` t-${p.pill.tone}` : " none"}`}>{p.pill?.text ?? ""}</span>
        <span className="lr-time">{p.time ?? ""}</span>
      </div>
      {p.green ? <p className="lr-green">{p.green}</p> : null}
      {nudging ? <NudgeBox id={p.id} onClose={() => setNudging(false)} /> : null}
    </li>
  );
}

/** A small grey section label over a group of rows. */
export function LGroup({ label, right, now, children }: { label: string; right?: ReactNode; /** Orange heading. */ now?: boolean; children: ReactNode }) {
  return (
    <section className={now ? "lg now" : "lg"}>
      <div className="lg-h"><span>{label}</span>{right ? <span className="lg-r">{right}</span> : null}</div>
      <ul className="lg-list">{children}</ul>
    </section>
  );
}
