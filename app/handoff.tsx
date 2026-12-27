"use client";
import { useEffect, useState, useTransition } from "react";
import { dropHandoffAction, editHandoffAction, placesAction, planHandoffAction, startHandoffAction } from "./actions";
import type { Plan } from "@/lib/handoff";
import { BackToYou } from "./backto";
import { backSentence, picked, type BackPick } from "@/lib/backto";
import { isOnline, macName, placeLine, runsLabel, tildePath, type Places } from "@/lib/placeline";

/**
 * Hand to Claude Code (Paper "Claude Code hand-off (Dec 9)", artboards A and B). Before anything runs,
 * Kevin sees the specific task, its steps, "done when", and what Brief Me is giving it, and can drop a
 * source or ask for a different task. After it starts, the same panel shows what it was given.
 */
export function HandoffPanel({ loopId, onClose, onStarted, from, backLabel }: {
  loopId: string; onClose: () => void; onStarted: (msg: string) => void;
  /** Eyebrow when opened over another view, e.g. "From triage · 5 of 8". */
  from?: string;
  /** Label for the quiet way out, e.g. "Back to triage". Defaults to "Not now". */
  backLabel?: string;
}) {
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
  const edit = (e: { toggle?: string; change?: string; place?: string; remember?: boolean; runs?: string; folder?: string; model?: "sonnet" | "opus"; back?: BackPick }) => {
    if (!state) return;
    setErr(null);
    // The switch and the lines move with the tap; the saved plan follows.
    const back = e.back && state.plan.back ? picked(state.plan.back, e.back) : null;
    if (back) setState({ ...state, plan: { ...state.plan, back } });
    if (e.toggle) setState({ ...state, plan: { ...state.plan, sources: state.plan.sources.map((s) => (s.key === e.toggle ? { ...s, on: !s.on } : s)) } });
    start(async () => {
      const r = await editHandoffAction(state.id, e);
      if (r.ok) { setState((s) => (s ? { ...s, plan: r.plan, prompt: r.prompt } : s)); if (e.change) { setChanging(false); setChange(""); } if (e.place || e.runs || e.model) setPicking(false); }
      else setErr(r.error);
    });
  };
  const go = () => {
    if (!state) return;
    start(async () => {
      const r = await startHandoffAction(state.id);
      if (!r.ok) { setErr("It already started"); return; }
      const mac = state.plan.place?.machine_id ? macName(state.plan.place.machine_name) : null;
      onStarted(`${mac ? `Claude Code starts on your ${mac} when it's on.` : r.fired ? "Claude Code starts in about a minute." : "Claude Code starts at the next check."} ${backSentence(state.plan.back)}`);
      onClose();
    });
  };

  const p = state?.plan;
  const on = p?.sources.filter((s) => s.on).length ?? 0;
  return (
    <div className="tr-scrim" onClick={close}>
      <aside className="tr-panel ho" role="dialog" aria-modal="true" aria-label="Hand to Claude Code" onClick={(e) => e.stopPropagation()}>
        <div className="tr-head">
          <span className="ho-eyebrow">{from && (editable || !state) ? from : editable || !state ? "Hand to Claude Code" : "What Claude Code was given"}</span>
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
            {p!.back ? <BackToYou back={p!.back} thing={p!.thing} editable={!!editable} busy={busy} onPick={(back) => edit({ back })} /> : null}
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
                            <b>{x.name}</b><small>{runsLabel(x.runs, places.seen?.envs, x, places.machines)} · {x.repo ?? "no repo"}</small>
                          </button>
                        ))}
                        <button type="button" role="option" aria-selected={p!.place?.id === null} disabled={busy} onClick={() => edit({ place: "none" })}>
                          <b>No project</b><small>Cloud · no repo</small>
                        </button>
                        <MacPick places={places} place={p!.place!} busy={busy} onPick={(e) => edit({ ...e, remember: keep })} />
                        {p!.task?.project || p!.place?.id ? (
                          <label className="ho-keep"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Use this for {p!.task?.project ?? p!.place?.name} from now on</label>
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
                <p className="ho-back">{p!.back ? "" : "You'll get it back in your next brief. "}Your part: {p!.user_part.replace(/^./, (c) => c.toLowerCase())}</p>
                <div className="btns ho-btns">
                  <button className="primary" disabled={busy} onClick={go}>{p!.place?.machine_id ? `Start on ${macName(p!.place.machine_name)}` : "Start now"}</button>
                  {!changing ? <button disabled={busy} onClick={() => setChanging(true)}>Change the ask</button> : null}
                  <button className="ghost" onClick={close}>{backLabel ?? "Not now"}</button>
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

/** Runs on / Folder / Model in the Works in menu (Paper "Run on your Mac" Pb1J, B). Macs come from the Brief Me Mac app. */
function MacPick({ places, place, busy, onPick }: { places: Places; place: NonNullable<Plan["place"]>; busy: boolean; onPick: (e: { runs?: string; folder?: string; model?: "sonnet" | "opus" }) => void }) {
  const macs = (places.machines ?? []).filter((m) => m.runs);
  const here = place.runs === "mac" && place.machine_id ? macs.find((m) => m.id === place.machine_id) : null;
  return (
    <>
      {macs.length ? (
        <>
          <p className="ho-pick-h">Runs on</p>
          <button type="button" role="option" aria-selected={!place.machine_id} disabled={busy} onClick={() => onPick({ runs: "cloud" })}><b>Cloud</b><small>works while your Macs sleep</small></button>
          {macs.map((m) => (
            <button key={m.id} type="button" role="option" aria-selected={place.machine_id === m.id} disabled={busy} onClick={() => onPick({ runs: m.id })}>
              <b>{macName(m.name)}</b><small>{isOnline(m) ? "on" : "off, it waits"}</small>
            </button>
          ))}
        </>
      ) : null}
      {here ? (
        <>
          <p className="ho-pick-h">Folder</p>
          <select className="ho-folder" value={place.folder ?? ""} disabled={busy} onChange={(e) => onPick({ runs: here.id, folder: e.target.value })}>
            {place.folder && !here.folders.some((f) => f.path === place.folder) ? <option value={place.folder}>{tildePath(place.folder)}</option> : null}
            {here.folders.map((f) => <option key={f.path} value={f.path}>{tildePath(f.path)}</option>)}
          </select>
        </>
      ) : null}
      <p className="ho-pick-h">Model</p>
      <button type="button" role="option" aria-selected={place.model !== "opus"} disabled={busy} onClick={() => onPick({ model: "sonnet" })}><b>Sonnet</b><small>quick, costs less</small></button>
      <button type="button" role="option" aria-selected={place.model === "opus"} disabled={busy} onClick={() => onPick({ model: "opus" })}><b>Opus</b><small>for big code changes</small></button>
    </>
  );
}
