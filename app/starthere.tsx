"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setMode, startMarkAction } from "./actions";
import { blockTime } from "./actions/blocks";
import { HandOffMenu, TaskResultPanel } from "./taskhand";
import type { StartPoint } from "@/lib/starthere";
import "./starthere.css";

/**
 * Start here on home (Paper "Start here (Dec 14)", Pa1I). Two or three places to start, each with its reason and one
 * button that does it. × asks why you're skipping it: that hides it for a while and teaches Brief Me.
 */
export function StartHere({ points, free, later }: { points: StartPoint[]; free: string | null; later: { label: string; sub: string; at: string | null } }) {
  if (!points.length) return null;
  return (
    <section className="sh" aria-label="Start here">
      <div className="sh-h"><span>Start here</span>{free ? <span className="sh-free">{free}</span> : null}</div>
      {points.map((p, i) => <StartRow key={p.key} p={p} lead={i === 0} later={later} />)}
    </section>
  );
}

/** Block it for what you marked: holds the stretch on the calendar, and the focus starts on them by itself. */
function BlockBtn({ cls, label, start, end, onPick }: { cls: string; label: string; start: string; end: string; onPick: () => void }) {
  const router = useRouter();
  const [pending, go] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button type="button" className={cls} disabled={pending} onClick={() => go(async () => {
        setErr(null); onPick();
        const r = await blockTime({ mode: "focus", start, end, title: null });
        if (r && "ok" in r && !r.ok) setErr("Couldn't block it"); else router.refresh();
      })}>{pending ? "Blocking…" : label}</button>
      {err ? <span className="bm-err">{err}</span> : null}
    </>
  );
}

function StartRow({ p, lead, later }: { p: StartPoint; lead: boolean; later: { label: string; sub: string; at: string | null } }) {
  const [result, setResult] = useState(false);
  const pick = () => void startMarkAction({ key: p.key, title: p.title, kind: p.kind, choice: "picked" }).catch(() => null);
  const a = p.action;
  const cls = `sh-btn${lead ? " lead" : ""}${a.type === "result" || p.kind === "claude" ? " cl" : ""}`;
  return (
    <div className={`sh-r k-${p.kind}${lead ? " lead" : ""}`}>
      <div className="sh-body">
        <span className="sh-e">{p.eyebrow}</span>
        <span className="sh-t">{p.title}</span>
        {p.reason ? <span className="sh-d">{p.reason}</span> : null}
        {p.chips.length ? <span className="sh-chips">{p.chips.map((c) => <span key={c.label} className={`sh-chip${c.claude ? " cl" : ""}`}>{c.label}</span>)}</span> : null}
      </div>
      <div className="sh-act">
        {a.type === "focus" ? (
          <form action={setMode}>
            <input type="hidden" name="mode" value="focus" />
            <input type="hidden" name="until_iso" value={a.untilIso} />
            <input type="hidden" name="work_title" value={a.title} />
            <input type="hidden" name="work_key" value={a.key} />
            <input type="hidden" name="work_source" value={a.source ?? ""} />
            <input type="hidden" name="work_url" value={a.url ?? ""} />
            <input type="hidden" name="start_key" value={p.key} />
            <input type="hidden" name="start_kind" value={p.kind} />
            <button type="submit" className={cls}>{a.label}</button>
          </form>
        ) : a.type === "block" ? (
          <BlockBtn cls={cls} label={a.label} start={a.start} end={a.end} onPick={pick} />
        ) : a.type === "link" ? (
          /^https?:/.test(a.href)
            ? <a className={cls} href={a.href} target="_blank" rel="noreferrer" onClick={pick}>{a.label} ↗</a>
            : <Link className={cls} href={a.href} scroll={false} onClick={pick}>{a.label}</Link>
        ) : (
          <button type="button" className={cls} onClick={() => { pick(); setResult(true); }}>{a.label}</button>
        )}
        {p.task ? <HandOffMenu variant="dots" task={{ key: p.task.key, title: p.task.title, source: p.task.source, url: p.task.url, minutes: p.task.minutes }} context="From Start here" /> : <span className="sh-dsp" aria-hidden />}
        <Skip p={p} later={later} />
      </div>
      {result && a.type === "result" ? <TaskResultPanel loopId={a.loopId} task={{ title: p.title, source: null, url: null }} onClose={() => setResult(false)} /> : null}
    </div>
  );
}

/** × : After my calls / Already did it / Not this week / Wrong pick (a few words, optional). */
function Skip({ p, later }: { p: StartPoint; later: { label: string; sub: string; at: string | null } }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); setWhy(null); } };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); setWhy(null); } };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const go = (choice: "later" | "done" | "week" | "wrong", note?: string) => start(async () => {
    await startMarkAction({ key: p.key, title: p.title, kind: p.kind, choice, note: note ?? null, laterUntil: choice === "later" ? later.at : null });
    setOpen(false); setWhy(null);
    router.refresh();
  });
  const canDone = /^(resume:)?(task|loop):/.test(p.key);
  return (
    <span className="sh-skip" ref={ref}>
      <button type="button" className="sh-x" aria-label={`Not this one: ${p.title}`} aria-expanded={open} onClick={() => setOpen(!open)}>×</button>
      {open ? (
        <span className="sh-pop" role="menu">
          <span className="sh-ph">Not this one. I&apos;ll learn from why.</span>
          {why === null ? (
            <>
              <button type="button" role="menuitem" disabled={pending} onClick={() => go("later")}><b>{later.label}</b><small>{later.sub}</small></button>
              {canDone ? <button type="button" role="menuitem" disabled={pending} onClick={() => go("done")}><b>Already did it</b><small>Checks it off{p.task?.source ? ` in ${p.task.source}` : ""}</small></button> : null}
              <button type="button" role="menuitem" disabled={pending} onClick={() => go("week")}><b>Not this week</b><small>Back on Monday</small></button>
              <i className="sh-sep" />
              <button type="button" role="menuitem" disabled={pending} onClick={() => setWhy("")}><b>Wrong pick</b><small>Say why in a few words, or skip</small></button>
            </>
          ) : (
            <form className="sh-why" onSubmit={(e) => { e.preventDefault(); go("wrong", why); }}>
              <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why? e.g. that's Ana's now" maxLength={200} />
              <span className="sh-why-b"><button type="submit" className="sh-btn" disabled={pending}>{why.trim() ? "Tell Brief Me" : "Just hide it"}</button></span>
            </form>
          )}
        </span>
      ) : null}
    </span>
  );
}
