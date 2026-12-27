"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { hushTaskAction, setTaskShowAction, taskViewAction } from "./actions";
import { ItemPanel, PanelSection } from "./itempanel";
import { Markdown } from "./mdview";
import { Pick } from "./backto";
import { PopMenu } from "./popmenu";
import { cap, failing, failLede, rhythm, runDay, runWords, SHOWS, showLines, type SchedCtx, type Show, type Task } from "@/lib/schedtask";
import "./backto.css";
import "./sched.css";

/**
 * Scheduled tasks (Paper "When Claude's work comes back", Pa2F, screens G to I): what a task found and when you see it,
 * or why it keeps stopping and how to fix it. The setting belongs to the task, so it's picked once.
 */
const useTask = (key: string) => {
  const [t, setT] = useState<Task | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    setT(undefined);
    taskViewAction(key).then((x) => { if (on) setT(x); }).catch(() => { if (on) setT(null); });
    return () => { on = false; };
  }, [key]);
  return [t, setT] as const;
};

type Nav = { pos: number; total: number; prev?: () => void; next?: () => void; label?: string };
export function SchedPanel({ ctx, title, summary, nav, later, onClose, onDone, onHush }: {
  ctx: SchedCtx; title: string; summary?: string | null; nav?: Nav;
  /** The Later menu, when this is an item on a list. */
  later?: ReactNode; onClose: () => void; onDone?: () => void; onHush?: () => void;
}) {
  const [t, setT] = useTask(ctx.key);
  const [how, setHow] = useState(false);
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const bad = t && ctx.kind === "fail" ? failing(t.runs) : [];
  const every = t ? rhythm(t) : null;
  const hush = () => start(async () => {
    setErr(null);
    const ok = await hushTaskAction(ctx.key).catch(() => false);
    if (ok) onHush?.(); else setErr("Couldn't save that. Try again.");
  });
  return (
    <ItemPanel
      onClose={onClose} nav={nav} label={title}
      eyebrow={["Claude", every ?? "Scheduled task"].join(" · ")} tone="now"
      title={title}
      lede={ctx.kind === "fail" ? (bad[0] ? failLede(bad[0]) : summary) : t?.result?.body ? null : t?.result?.line ?? summary}
      openHref={t?.url ?? null} openLabel="Open in Claude"
      footer={ctx.kind === "fail" ? (
        <>
          <button type="button" className="primary" aria-expanded={how} onClick={() => setHow(!how)}>{how ? "Hide the steps" : "Show me how"}</button>
          {onHush ? <button type="button" disabled={busy} onClick={hush}>Stop telling me</button> : null}
          {later}
          {err ? <span className="hint" role="alert">{err}</span> : null}
        </>
      ) : onDone ? <><button type="button" className="primary" onClick={onDone}>Done</button>{later}</> : undefined}
    >
      {t === undefined ? <p className="ip-note" aria-busy="true">Opening it…</p> : t === null ? <p className="ip-note">I couldn&apos;t open this one. Try again in a minute.</p>
        : ctx.kind === "fail" ? <Failing t={t} how={how} /> : <Found t={t} onChange={setT} runs={ctx.kind === "did"} />}
    </ItemPanel>
  );
}

function Runs({ runs, label }: { runs: Task["runs"]; label: string }) {
  const [all, setAll] = useState(false);
  const show = all ? runs : runs.slice(0, 5);
  return (
    <PanelSection label={label}>
      <ul className="sc-runs">{show.map((r) => <li key={r.at}><span>{runDay(r.at)}</span><small>{runWords(r)}</small></li>)}</ul>
      {runs.length > show.length ? <button type="button" className="bt-read" onClick={() => setAll(true)}>{runs.length - show.length} more</button> : null}
    </PanelSection>
  );
}

function Failing({ t, how }: { t: Task; how: boolean }) {
  const bad = failing(t.runs), tool = bad[0]?.tool ?? null, mac = t.where === "mac";
  if (!bad.length) return <p className="ip-note">The last run finished, so this clears on its own.</p>;
  return (
    <>
      <Runs runs={bad} label={`Runs that stopped · ${bad.length}`} />
      <PanelSection label={mac ? "Fix it in Claude Code" : "Fix it in Claude"} rule>
        <p className="bt-l"><b>If you still want it</b><small>{tool ? `Allow ${tool} for this task${mac ? " on your Mac" : ""}.` : "Run it once yourself and see where it stops."}</small></p>
        <p className="bt-l sc-or"><b>If you don&apos;t</b><small>Turn it off there. I can&apos;t do either one from here.</small></p>
        {how ? (
          <ol className="sc-how">
            <li>Open the Claude app{mac ? " on your Mac and go to the Code tab" : ""}.</li>
            <li>Open <b>Scheduled</b> in the sidebar. It may be called Routines.</li>
            <li>Click {t.cwd ? <>the task that runs in <span className="sc-path">{t.cwd.replace(/^\/Users\/[^/]+/, "~")}</span></> : <b>{cap(t.name)}</b>}.</li>
            <li>To keep it, press <b>Run now</b>{tool ? <>. When it asks about {tool}, choose <b>Always allow</b></> : " and watch where it stops"}. This clears once a run finishes.</li>
            <li>To stop it, set its status to <b>Paused</b> on the same page.</li>
          </ol>
        ) : null}
      </PanelSection>
    </>
  );
}

function Found({ t, onChange, runs }: { t: Task; onChange: (t: Task) => void; runs?: boolean }) {
  const asks = t.result?.asks ?? null;
  return (
    <>
      {asks ? <PanelSection label="Claude asked"><p className="sc-ask">{asks}</p><p className="ip-note">Answer it in Claude. I can&apos;t reach that chat from here.</p></PanelSection> : null}
      {t.result?.body ? <article className="ip-doc outline sc-doc"><Markdown md={t.result.body} /></article> : null}
      <WhenShown t={t} onChange={onChange} />
      {runs && t.runs.length ? <Runs runs={t.runs} label="Latest runs" /> : null}
    </>
  );
}

function WhenShown({ t, onChange }: { t: Task; onChange: (t: Task) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [err, setErr] = useState(false);
  const now = showLines(t);
  const pick = (show: Show) => start(async () => {
    setErr(false);
    const x = await setTaskShowAction(t.key, show).catch(() => null);
    if (x) { onChange(x); setOpen(false); } else setErr(true);
  });
  return (
    <section className="ho-sec bt sc-when">
      <div className="ho-h">
        <h3>When you see this</h3>
        <button type="button" className="bt-read sc-change" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>Change ▾</button>
      </div>
      <p className="bt-l"><b>{now.head}</b><small>{err ? "Couldn't save that. Try again." : now.sub}</small></p>
      {open ? (
        <PopMenu className="bt-menu" label="When you see this task" busy={busy} onClose={() => setOpen(false)}>
          <p className="bt-menu-h">Show me what this task finds</p>
          {SHOWS.filter((s) => s.show !== "event" || t.event).map((s) => {
            const l = s.show === "event" ? showLines({ ...t, show: "event" }) : { head: s.label, sub: s.hint };
            return <span key={s.show} className="sc-pick">{s.show === "out" ? <hr /> : null}<Pick on={t.show === s.show} label={l.head} hint={cap(l.sub.replace(/\.$/, "").replace(/^It's /, ""))} busy={busy} onClick={() => pick(s.show)} /></span>;
          })}
        </PopMenu>
      ) : null}
    </section>
  );
}

/** The same thing inside the triage card, without the panel around it. */
export function SchedInline({ ctx }: { ctx: SchedCtx }) {
  const [t, setT] = useTask(ctx.key);
  if (!t) return null;
  return <div className="sc-in">{ctx.kind === "fail" ? <Failing t={t} how /> : <Found t={t} onChange={setT} />}</div>;
}

export type QuietRow = { key: string; name: string; at: string; note: string };
/** Behind the scenes: tasks that ran and had nothing for you. One line, and each one opens. */
export function QuietTasks({ head, names, rows }: { head: string; names: string; rows: QuietRow[] }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const r = sel === null ? null : rows[sel];
  return (
    <div className="sc-quiet">
      <div className="sc-quiet-h">
        <p><b>{head}</b><small>{names}</small></p>
        <button type="button" className="bt-read" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : rows.length === 1 ? "See it" : "See them"}</button>
      </div>
      {open ? rows.map((x, i) => (
        <button key={x.key} type="button" className={`fyi-row${sel === i ? " on" : ""}`} aria-haspopup="dialog" onClick={() => setSel(i)}>
          <span className="t">{cap(x.name)}</span><span className="s"><span className="w">{x.note}</span></span>
        </button>
      )) : null}
      {r ? <SchedPanel key={r.key} ctx={{ key: r.key, kind: "did" }} title={cap(r.name)} onClose={() => setSel(null)}
        nav={rows.length > 1 ? { pos: sel! + 1, total: rows.length, prev: sel! > 0 ? () => setSel(sel! - 1) : undefined, next: sel! < rows.length - 1 ? () => setSel(sel! + 1) : undefined } : undefined} /> : null}
    </div>
  );
}
