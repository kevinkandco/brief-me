"use client";
import { useEffect, useState, useTransition } from "react";
import { dropHandoffAction, editHandoffAction, placesAction, planHandoffAction, startHandoffAction } from "./actions";
import type { Plan } from "@/lib/handoff";
import { placeLine, runsLabel, type Places } from "@/lib/placeline";

/**
 * Hand to Claude Code (Paper "Claude Code hand-off (Dec 9)", artboards A and B). Before anything runs,
 * Kevin sees the specific task, its steps, "done when", and what Brief Me is giving it, and can drop a
 * source or ask for a different task. After it starts, the same panel shows what it was given.
 */
export function HandoffPanel({ loopId, onClose, onStarted }: { loopId: string; onClose: () => void; onStarted: (msg: string) => void }) {
  const [state, setState] = useState<{ id: string; status: string; plan: Plan; prompt: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [change, setChange] = useState("");
  const [words, setWords] = useState(false);
  const [busy, start] = useTransition();
  const [copied, setCopied] = useState(false);
  const [places, setPlaces] = useState<Places | null>(null);
  const [picking, setPicking] = useState(false);
  const [keep, setKeep] = useState(false);

  useEffect(() => {
    let live = true;
    planHandoffAction(loopId).then((r) => {
      if (!live) return;
      if (r.ok) setState({ id: r.id, status: r.status, plan: r.plan, prompt: r.prompt }); else setErr(r.error);
    }).catch(() => live && setErr("Couldn't write the plan"));
    return () => { live = false; };
  }, [loopId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const editable = state?.status === "proposed";
  const close = () => {
    if (state && editable) void dropHandoffAction(state.id);
    onClose();
  };
  const openPicker = () => {
    setPicking(!picking);
    if (!places) placesAction().then(setPlaces).catch(() => null);
  };
  const edit = (e: { toggle?: string; change?: string; place?: string; remember?: boolean }) => {
    if (!state) return;
    if (e.toggle) setState({ ...state, plan: { ...state.plan, sources: state.plan.sources.map((s) => (s.key === e.toggle ? { ...s, on: !s.on } : s)) } });
    start(async () => {
      const r = await editHandoffAction(state.id, e);
      if (r.ok) { setState((s) => (s ? { ...s, plan: r.plan, prompt: r.prompt } : s)); if (e.change) { setChanging(false); setChange(""); } if (e.place) setPicking(false); }
      else setErr(r.error);
    });
  };
  const go = () => {
    if (!state) return;
    start(async () => {
      const r = await startHandoffAction(state.id);
      if (!r.ok) { setErr("It already started"); return; }
      onStarted(r.fired ? "Claude Code starts in about a minute. The result comes back in your next brief." : "Claude Code starts at the next check. The result comes back in your next brief.");
      onClose();
    });
  };

  const p = state?.plan;
  const on = p?.sources.filter((s) => s.on).length ?? 0;
  return (
    <div className="tr-scrim" onClick={close}>
      <aside className="tr-panel ho" role="dialog" aria-modal="true" aria-label="Hand to Claude Code" onClick={(e) => e.stopPropagation()}>
        <div className="tr-head">
          <span className="ho-eyebrow">{editable || !state ? "Hand to Claude Code" : "What Claude Code was given"}</span>
          <button type="button" className="tr-x" aria-label="Close" onClick={close}>✕</button>
        </div>
        {!state ? (
          err ? <p className="ho-err">{err}</p> : <p className="ho-wait"><span className="agent-dot" />Reading the source, related items and who&apos;s involved…</p>
        ) : (
          <>
            <h2 className="ho-title">{p!.title}</h2>
            <section className="ho-sec">
              <h3>What it will do</h3>
              <ol className="ho-steps">{p!.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              <p className="ho-faint">Done when {p!.done_when.replace(/^./, (c) => c.toLowerCase()).replace(/\.$/, "")}. {p!.repo && !p!.place ? `Works in ${p!.repo} on a new branch. ` : ""}It won&apos;t send, merge, deploy or message anyone.</p>
            </section>
            {p!.place ? (
              <section className="ho-sec ho-where">
                <div className="ho-h"><h3>Works in</h3>{editable ? <button type="button" className="link" aria-expanded={picking} onClick={openPicker}>Change ▾</button> : null}</div>
                <p className="ho-where-l">{placeLine(p!.place)}</p>
                <p className="ho-faint">{p!.place.from === "you" ? "You picked this." : p!.place.from === "project" ? <>From your {p!.place.name} settings in <a href="/settings?claude=1">Settings › Claude</a>.</> : <>Not in any project, so no repo{p!.place.repo ? " except the one it links to" : ""}. Set projects in <a href="/settings?claude=1">Settings › Claude</a>.</>}</p>
                {picking ? (
                  <div className="ho-pick" role="listbox" aria-label="Where Claude works">
                    {!places ? <p className="ho-faint">Loading…</p> : (
                      <>
                        {places.projects.map((x) => (
                          <button key={x.id} type="button" role="option" aria-selected={p!.place?.id === x.id} disabled={busy} onClick={() => edit({ place: x.id, remember: keep })}>
                            <b>{x.name}</b><small>{runsLabel(x.runs, places.seen?.envs)} · {x.repo ?? "no repo"}</small>
                          </button>
                        ))}
                        <button type="button" role="option" aria-selected={p!.place?.id === null} disabled={busy} onClick={() => edit({ place: "none" })}>
                          <b>No project</b><small>Cloud · no repo</small>
                        </button>
                        {p!.task?.project ? (
                          <label className="ho-keep"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Use it for {p!.task.project} from now on</label>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </section>
            ) : null}
            {editable && changing ? (
              <section className="ho-sec">
                <h3>Tell it what you want different</h3>
                <textarea className="ho-change" autoFocus rows={3} value={change} onChange={(e) => setChange(e.target.value)} placeholder="Only find the cause for now. Don't change code yet." />
                <div className="btns ho-btns">
                  <button className="primary" disabled={busy || !change.trim()} onClick={() => edit({ change })}>{busy ? "Rewriting…" : "Rewrite the plan"}</button>
                  <button className="ghost" onClick={() => setChanging(false)}>Cancel</button>
                </div>
                <p className="ho-faint">The steps update first. Nothing starts until you tap Start.</p>
              </section>
            ) : null}
            <section className="ho-sec">
              <div className="ho-h"><h3>What I&apos;m giving it · {on}</h3>{editable ? <span>tap × to leave one out</span> : null}</div>
              <ul className="ho-src">
                {p!.sources.map((s) => (
                  <li key={s.key} className={s.on ? "" : "off"}>
                    <span className="ho-src-t"><b>{s.label}</b><small>{s.on ? s.detail : "Left out"}</small></span>
                    {editable && !s.fixed ? <button type="button" className="ho-x" aria-label={s.on ? `Leave out ${s.label}` : `Put back ${s.label}`} disabled={busy} onClick={() => edit({ toggle: s.key })}>{s.on ? "×" : "+"}</button> : null}
                  </li>
                ))}
              </ul>
            </section>
            {editable ? (
              <section className="ho-sec ho-foot">
                <p className="ho-back">You&apos;ll get it back in your next brief. Your part: {p!.user_part.replace(/^./, (c) => c.toLowerCase())}</p>
                <div className="btns ho-btns">
                  <button className="primary" disabled={busy} onClick={go}>Start now</button>
                  {!changing ? <button disabled={busy} onClick={() => setChanging(true)}>Change the ask</button> : null}
                  <button className="ghost" onClick={close}>Not now</button>
                </div>
              </section>
            ) : null}
            <button type="button" className="link ho-words" aria-expanded={words} onClick={() => setWords(!words)}>{words ? "Hide the exact words ‹" : "See the exact words Claude Code gets ›"}</button>
            {words ? (
              <div className="ho-pre">
                <button type="button" className="link" onClick={() => { void navigator.clipboard?.writeText(state.prompt); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy"}</button>
                <pre>{state.prompt}</pre>
              </div>
            ) : null}
            {err ? <p className="ho-err">{err}</p> : null}
          </>
        )}
      </aside>
    </div>
  );
}
