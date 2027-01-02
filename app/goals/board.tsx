"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ItemPanel } from "../itempanel";
import { PopMenu } from "../popmenu";
import { GoalSquare } from "../goaltag";
import { setMode } from "../actions";
import { blockTime } from "../actions/blocks";
import {
  addStepAction, createGoal, draftPlanAction, dropStepAction, freshenWeeksAction, giveStep, letGoAction, moveStepAction, noticedAction, pauseGoalAction,
  saveGoalField, saveWeek, setIdeaGoalAction, setIdeaStateAction, stepDoneAction, suggestResultsAction, unblockAction, useSmaller as takeSmaller,
} from "../actions/goals";
import { cap, num, sitLine, stepKey, yearLine, type GoalPlan, type GoalRowT, type IdeaRow } from "@/lib/goalline";
import type { GoalsView } from "@/lib/goalweek";

type Open = { kind: "goal" | "stuck"; id: string } | { kind: "new"; text?: string } | { kind: "ideas" } | null;
type Res = { ok: boolean; error?: string };
const Tick = () => <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).replace(/ [AP]M/, "");

/** The list, and whatever is open on the right. */
export function Board({ view, start }: { view: GoalsView; start: Open }) {
  const [open, setOpen] = useState<Open>(start);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<unknown> } | null>(null);
  const [, go] = useTransition();
  const router = useRouter();
  const all = [...view.rows, ...view.paused];
  const cur = open && "id" in open ? all.find((g) => g.id === open.id) ?? null : null;
  // Goals with no outcome yet this week: Brief Me suggests one after the page is up, once per visit.
  const asked = useRef(false);
  useEffect(() => { if (view.stale && !asked.current) { asked.current = true; void freshenWeeksAction().then((n) => { if (n) router.refresh(); }).catch(() => null); } }, [view.stale, router]);
  const shut = () => { setOpen(null); if (window.location.search) window.history.replaceState(null, "", "/goals"); };
  const notice = (id: string, name: string, yes: boolean) => go(async () => { const r = await noticedAction(id, yes); setSaid(r.ok ? { text: yes ? `${name} is a goal now.` : `${name} won't come up again.` } : { text: r.error }); if (r.ok && yes) setOpen({ kind: "goal", id }); });

  const row = (g: GoalRowT) => (
    <li key={g.id}>
      <button type="button" className={`gp-row${cur?.id === g.id ? " on" : ""}`} aria-expanded={cur?.id === g.id} onClick={() => setOpen({ kind: "goal", id: g.id })}>
        <GoalSquare tone={g.pausedAt ? "even" : g.tone} />
        <span><span className="gp-n">{g.name}{g.by ? <small>{g.by}</small> : null}</span>
          <span className="gp-w">{g.pausedAt ? "Paused. It doesn't count until you bring it back." : g.thisWeek ? `This week: ${g.thisWeek}` : view.stale && !g.plan ? "This week: working it out" : "This week: nothing set yet"}</span></span>
        <span className={`gp-m ${g.tone}`}>{g.pausedAt ? "" : g.metric}</span>
        <span className="gp-c" aria-hidden>›</span>
      </button>
    </li>
  );
  return (
    <>
      {view.rows.length ? <ul className="gp-list">{view.rows.map(row)}</ul> : (
        <div className="gp-empty"><b>No goals yet</b><p>Say what you want to do and why. I&apos;ll help you turn it into a small plan, and bring it up when you have the time for it.</p>
          <button type="button" className="gp-b teal" onClick={() => setOpen({ kind: "new" })}>Add a goal</button></div>
      )}
      <div className="gp-under">
        {view.rows.length ? <button type="button" className="gp-a teal" onClick={() => setOpen({ kind: "new" })}>+ Add a goal</button> : <span />}
        {view.loose.length ? <button type="button" className="gp-a" onClick={() => setOpen({ kind: "ideas" })}>{view.loose.length} loose {view.loose.length === 1 ? "idea" : "ideas"} ›</button> : null}
      </div>
      {said ? <p className="gp-say" role="status">{said.text}{said.undo ? <button type="button" className="gp-tx" onClick={() => { const u = said.undo!; setSaid(null); go(async () => { await u(); }); }}>Undo</button> : null}</p> : null}
      {view.noticed.length ? (
        <section aria-label="I noticed">
          <h2 className="gp-h">I noticed</h2>
          <ul className="gp-list">{view.noticed.map((n) => (
            <li key={n.id} className="gp-nrow"><div><b>{n.name}</b><p>{n.evidence}</p></div>
              <span><button type="button" className="gp-b teal" onClick={() => notice(n.id, n.name, true)}>Make it a goal</button><button type="button" className="gp-b" onClick={() => notice(n.id, n.name, false)}>Not a goal</button></span></li>
          ))}</ul>
        </section>
      ) : null}
      {view.paused.length ? <section aria-label="Paused"><h2 className="gp-h">Paused</h2><ul className="gp-list">{view.paused.map(row)}</ul></section> : null}

      {open?.kind === "new" ? <NewGoal text={open.text} onClose={shut} onSaved={(id) => setOpen({ kind: "goal", id })} /> : null}
      {open?.kind === "ideas" ? <LooseIdeas ideas={view.loose} goals={view.rows} onClose={shut} /> : null}
      {cur && open?.kind === "goal" ? <GoalPanel key={cur.id} g={cur} goals={view.rows} onClose={shut} onStuck={() => setOpen({ kind: "stuck", id: cur.id })}
        onGone={(text, undo) => { shut(); setSaid({ text, undo }); }} /> : null}
      {cur && open?.kind === "stuck" ? <InTheWay key={`s${cur.id}`} g={cur} onClose={shut} onBack={() => setOpen({ kind: "goal", id: cur.id })} onSaid={(text, undo) => { shut(); setSaid({ text, undo }); }} /> : null}
    </>
  );
}

/** Save something, show it's saving, say so when it didn't work. */
function useSave() {
  const [busy, go] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const save = (f: () => Promise<Res>, then?: () => void) => go(async () => { setErr(null); const r = await f().catch(() => ({ ok: false, error: "That didn't save. Try again." })); if (r.ok) then?.(); else setErr(r.error ?? "That didn't save. Try again."); });
  return { busy, err, save };
}

function Edit({ value, label, rows = 2, onSave, onCancel, busy, children }: { value: string; label: string; rows?: number; onSave: (v: string) => void; onCancel: () => void; busy: boolean; children?: ReactNode }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const e = ref.current; e?.focus({ preventScroll: true }); e?.setSelectionRange(e.value.length, e.value.length); }, []);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(v); }} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <textarea ref={ref} className="gp-in" rows={rows} aria-label={label} value={v} onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); onCancel(); } else if (e.key === "Enter" && (rows === 1 || e.metaKey || e.ctrlKey)) { e.preventDefault(); onSave(v); } }} />
      {children}
      <div className="gp-save"><button type="submit" className="gp-b teal" disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className="gp-tx dim" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}
const MINUTES = [5, 10, 15, 17, 20, 25, 30, 45, 60, 90, 120];
function Pace({ m, d, set }: { m: number; d: number; set: (m: number, d: number) => void }) {
  return (
    <div className="gp-nums"><label><select aria-label="Minutes" value={m} onChange={(e) => set(Number(e.target.value), d)}>{[...new Set([...MINUTES, m])].sort((a, b) => a - b).map((x) => <option key={x} value={x}>{x}</option>)}</select> minutes</label>
      <label><select aria-label="Days a week" value={d} onChange={(e) => set(m, Number(e.target.value))}>{[1, 2, 3, 4, 5, 6, 7].map((x) => <option key={x} value={x}>{x}</option>)}</select> days a week</label></div>
  );
}
/** Keep the sentence true when only the minutes change. */
const withMinutes = (text: string, was: number, now: number) => text.replace(new RegExp(`\\b${was} minutes?\\b`), `${now} minutes`);

function PlanEdit({ plan, busy, onSave, onCancel }: { plan: GoalPlan | null; busy: boolean; onSave: (p: GoalPlan) => void; onCancel: () => void }) {
  const p0 = plan ?? { text: "", minutes: 17, days: 5, when: null, gets: null, from: "" };
  const [m, setM] = useState(p0.minutes), [d, setD] = useState(p0.days);
  return (
    <Edit value={p0.text || "When I , I work on it for 17 minutes. If something takes that time, I use the next gap."} label="Your plan" rows={3} busy={busy} onCancel={onCancel}
      onSave={(t) => t.trim() && onSave({ ...p0, text: withMinutes(t, p0.minutes, m), minutes: m, days: d })}>
      <Pace m={m} d={d} set={(a, b) => { setM(a); setD(b); }} /><p className="gp-note">{yearLine({ minutes: m, days: d })} The other days are spare.</p>
    </Edit>
  );
}

function GoalPanel({ g, goals, onClose, onStuck, onGone }: { g: GoalRowT; goals: GoalRowT[]; onClose: () => void; onStuck: () => void; onGone: (text: string, undo: () => Promise<unknown>) => void }) {
  const { busy, err, save } = useSave();
  const [edit, setEdit] = useState<"" | "week" | "plan" | "why" | "draft" | "name" | "result">("");
  const [menu, setMenu] = useState(false);
  const [stepText, setStepText] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const first = g.steps.find((s) => !s.done_at) ?? null;
  const min = first ? (g.tone === "quiet" ? Math.min(10, first.minutes) : first.minutes) : g.tone === "quiet" ? 10 : g.plan?.minutes ?? 25;
  const done = () => setEdit("");
  const results = (r: GoalRowT["results"]) => save(() => saveGoalField(g.id, { results: r }), done);
  const paused = !!g.pausedAt;
  return (
    <ItemPanel onClose={onClose} title={g.name} lede={g.by ?? undefined} label={g.name}
      footer={paused ? <button type="button" className="gp-b main" disabled={busy} onClick={() => save(() => pauseGoalAction(g.id, false))}>Bring it back</button> : <>
        <form action={setMode}>
          <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value={min} />
          <input type="hidden" name="work_title" value={first?.title ?? g.name} />
          <input type="hidden" name="work_key" value={first ? stepKey(g.id, first.id) : stepKey(g.id, "open")} />
          <button type="submit" className="gp-b main">Focus for {min} min</button>
        </form>
        {first ? <button type="button" className="gp-tx" onClick={onStuck}>I&apos;m stuck</button> : null}
        <span className="sp" />
        <span className="gp-menu"><button type="button" className="gp-tx dim" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>Pause or let it go</button>
          {menu ? <PopMenu label="Pause or let it go" onClose={() => setMenu(false)}>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); save(() => pauseGoalAction(g.id, true), () => onGone(`${g.name} is paused. It doesn't count until you bring it back.`, () => pauseGoalAction(g.id, false))); }}>Pause<small>until you bring it back</small></button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); save(() => letGoAction(g.id), () => onGone(`You let ${g.name} go. Its tasks stay where they are.`, () => letGoAction(g.id, true))); }}>Let it go<small>its tasks stay</small></button>
          </PopMenu> : null}</span>
      </>}>
      <div className="gp-p">
        {err ? <div className="gp-sec"><p className="gp-err" role="alert">{err}</p></div> : null}
        <section className="gp-sec">
          <h3 className="gp-l">This week</h3>
          {edit === "week" ? <Edit value={g.thisWeek ?? ""} label="This week's outcome" rows={1} busy={busy} onCancel={done} onSave={(v) => save(() => saveWeek(g.id, v), done)}><p className="gp-note">One thing that will be true by Sunday, like “ten chapter ideas, cut to five”.</p></Edit>
            : <div className="gp-two"><b className="gp-out">{g.thisWeek ? cap(g.thisWeek) : "Nothing set yet"}</b><button type="button" className="gp-tx" onClick={() => setEdit("week")}>{g.thisWeek ? "Change" : "Set it"}</button></div>}
          <ul className="gp-st">
            {g.steps.map((s) => (
              <li key={s.id} className={`${s.done_at ? "done" : s === first ? "first" : ""}`}>
                <button type="button" className={`gp-ck${s.done_at ? " on" : ""}`} aria-pressed={!!s.done_at} aria-label={s.done_at ? `${s.title} isn't done` : `Mark ${s.title} done`} disabled={busy} onClick={() => save(() => stepDoneAction(g.id, s.id, !s.done_at))}><Tick /></button>
                <div><b>{s.title}</b>{s.sub ? <small>{blocked === s.id ? `On your calendar at ${hm(s.slot?.start ?? "")}` : s.sub}</small> : null}</div>
                {s === first && s.slot && blocked !== s.id ? <button type="button" className="gp-b teal" disabled={busy} onClick={() => save(() => blockTime({ mode: "focus", start: s.slot!.start, end: s.slot!.end, title: s.title, tasks: [{ key: stepKey(g.id, s.id), title: s.title, url: g.draft?.url ?? null, minutes: s.minutes, source: null }] }), () => setBlocked(s.id))}>Block it</button>
                  : <button type="button" className="gp-x" aria-label={`Take ${s.title} off`} title="Take it off" disabled={busy} onClick={() => save(() => dropStepAction(g.id, s.id))}>✕</button>}
              </li>
            ))}
            <li>{stepText === null ? <button type="button" className="gp-tx dim" onClick={() => setStepText("")}>+ Add a step</button> : (
              <input autoFocus className="gp-in" aria-label="A small step" placeholder="A small step, like “open the draft and read one page”" value={stepText} disabled={busy} onChange={(e) => setStepText(e.target.value)} onBlur={() => { if (!stepText.trim()) setStepText(null); }}
                onKeyDown={(e) => { if (e.key === "Enter" && stepText.trim()) { e.preventDefault(); save(() => addStepAction(g.id, stepText), () => setStepText(null)); } else if (e.key === "Escape") { e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); setStepText(null); } }} />)}</li>
          </ul>
        </section>
        <section className="gp-sec">
          <h3 className="gp-l">The plan</h3>
          {edit === "plan" ? <PlanEdit plan={g.plan} busy={busy} onCancel={done} onSave={(p) => save(() => saveGoalField(g.id, { plan: p }), done)} />
            : <div className="gp-two"><p className="gp-plan">{g.plan?.text ?? "No plan yet. I rank your work by this goal and count the hours, and I never call it behind."}</p><button type="button" className="gp-tx" onClick={() => setEdit("plan")}>{g.plan ? "Change" : "Make one"}</button></div>}
        </section>
        <Fold name="How I'll know it worked" note={g.results.length ? `${g.results.filter((r) => r.done).length} of ${g.results.length}` : "Not set"}>
          <ul className="gp-st" style={{ margin: 0 }}>{g.results.map((r) => (
            <li key={r.id} className={r.done ? "done" : ""}><button type="button" className={`gp-ck${r.done ? " on" : ""}`} aria-pressed={r.done} aria-label={r.text} disabled={busy} onClick={() => results(g.results.map((x) => (x.id === r.id ? { ...x, done: !x.done } : x)))}><Tick /></button>
              <div><b>{r.text}</b>{r.by ? <small>by {r.by}</small> : null}</div><button type="button" className="gp-x" aria-label={`Take ${r.text} off`} disabled={busy} onClick={() => results(g.results.filter((x) => x.id !== r.id))}>✕</button></li>))}</ul>
          {edit === "result" ? <Edit value="" label="A result you could check" rows={1} busy={busy} onCancel={done} onSave={(v) => v.trim() && results([...g.results, resultOf(v)])} /> : <button type="button" className="gp-tx" onClick={() => setEdit("result")}>+ Add a result</button>}
        </Fold>
        <Fold name="Why" note={g.why ? "Your words" : "Not set"}>
          {edit === "why" ? <Edit value={g.why ?? ""} label="Why it matters to you" rows={3} busy={busy} onCancel={done} onSave={(v) => save(() => saveGoalField(g.id, { why: v }), done)} /> : <>{g.why ? <p>{g.why}</p> : null}<button type="button" className="gp-tx" onClick={() => setEdit("why")}>{g.why ? "Change" : "Say why"}</button></>}
        </Fold>
        <Fold name="Ideas" note={String(g.ideas.length || "None yet")}>
          <Ideas ideas={g.ideas} goals={goals} />{g.ideas.length ? null : <p>Say “Idea: …” anywhere in Brief Me and it waits here until you {sitLine(g.name)}.</p>}
        </Fold>
        <Fold name="Draft" note={g.draft?.label ?? "None"}>
          {edit === "draft" ? <Edit value={g.draft?.url ?? ""} label="Link to your draft" rows={1} busy={busy} onCancel={done} onSave={(v) => save(() => saveGoalField(g.id, { draft: v }), done)} />
            : <div className="gp-save">{g.draft ? <a className="gp-tx" href={g.draft.url} target="_blank" rel="noreferrer">Open the draft ↗</a> : null}<button type="button" className={`gp-tx${g.draft ? " dim" : ""}`} onClick={() => setEdit("draft")}>{g.draft ? "Change the link" : "Add a link"}</button></div>}
        </Fold>
        <Fold name="Name and date" note={g.by ?? "No date"}>
          {edit === "name" ? <NameEdit g={g} busy={busy} onCancel={done} onSave={(name, by) => save(() => saveGoalField(g.id, { name, by }), done)} /> : <button type="button" className="gp-tx" style={{ alignSelf: "flex-start" }} onClick={() => setEdit("name")}>Change</button>}
        </Fold>
      </div>
    </ItemPanel>
  );
}
/** "A friend reads my outline by Feb 28" → the result and its date. */
const resultOf = (v: string) => { const m = v.trim().match(/^(.*?)[,\s]+by\s+((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{0,2})\.?$/i); return { id: "", text: (m?.[1] ?? v).trim(), by: m?.[2] ?? null, done: false }; };
function NameEdit({ g, busy, onSave, onCancel }: { g: GoalRowT; busy: boolean; onSave: (name: string, by: string | null) => void; onCancel: () => void }) {
  const [by, setBy] = useState((g.by ?? "").replace(/^by /, ""));
  return <Edit value={g.name} label="What it's called" rows={1} busy={busy} onCancel={onCancel} onSave={(n) => n.trim() && onSave(n, by.trim() || null)}><input className="gp-in" aria-label="By when" placeholder="By when, like Dec 31" value={by} onChange={(e) => setBy(e.target.value)} /></Edit>;
}
function Fold({ name, note, children }: { name: string; note: string; children: ReactNode }) {
  return <details className="gp-f"><summary>{name}<span>{note}</span></summary><div className="gp-fb">{children}</div></details>;
}

function Ideas({ ideas, goals }: { ideas: IdeaRow[]; goals: GoalRowT[] }) {
  const { busy, save } = useSave();
  const [gone, setGone] = useState<IdeaRow | null>(null);
  const put = (i: IdeaRow, s: "used" | "dropped") => save(() => setIdeaStateAction(i.id, s), () => setGone(i));
  return (
    <>
      {ideas.length ? <ul className="gp-ideas">{ideas.map((i) => (
        <li key={i.id}><p>{i.text}</p>
          <select aria-label="Which goal it goes with" value={i.goalId ?? ""} disabled={busy} onChange={(e) => save(() => setIdeaGoalAction(i.id, e.target.value || null))}><option value="">No goal</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <button type="button" className="gp-tx" disabled={busy} onClick={() => put(i, "used")}>Used it</button>
          <button type="button" className="gp-tx dim" aria-label={`Drop the idea: ${i.text}`} disabled={busy} onClick={() => put(i, "dropped")}>Drop</button></li>))}</ul> : null}
      {gone ? <div className="gp-save"><span className="gp-note">Gone from the list.</span><button type="button" className="gp-tx" onClick={() => save(() => setIdeaStateAction(gone.id, "kept"), () => setGone(null))}>Undo</button></div> : null}
    </>
  );
}
function LooseIdeas({ ideas, goals, onClose }: { ideas: IdeaRow[]; goals: GoalRowT[]; onClose: () => void }) {
  return <ItemPanel onClose={onClose} title="Loose ideas" lede="They don't go with a goal yet. No date and no task. Pick a goal and I'll bring one back when you sit down to it."><Ideas ideas={ideas} goals={goals} />{ideas.length ? null : <p className="ip-lede">Nothing loose right now.</p>}</ItemPanel>;
}

/** New goal: three questions in the same panel. Any of them can be skipped. */
function NewGoal({ text, onClose, onSaved }: { text?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [what, setWhat] = useState(text ?? "");
  const [when, setWhen] = useState("");
  const [res, setRes] = useState<{ text: string; by: string | null; count: boolean; on: boolean }[]>([]);
  const [more, setMore] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof draftPlanAction>> | null>(null);
  const [planning, setPlanning] = useState(false);
  const [edit, setEdit] = useState(false);
  const { busy, err, save } = useSave();
  const first = useRef<HTMLTextAreaElement>(null);
  const lastWhat = useRef(""), lastPlan = useRef("");
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  // Results to pick from, once he pauses on the first answer. What he already picked or wrote stays.
  useEffect(() => {
    const w = what.trim();
    if (w.length < 8 || w === lastWhat.current) return;
    const t = setTimeout(() => { lastWhat.current = w; setLooking(true); void suggestResultsAction(w).then((r) => { if (lastWhat.current === w) setRes((old) => [...old.filter((x) => x.on), ...r.filter((x) => !old.some((o) => o.on && o.text === x.text)).map((x) => ({ ...x, on: false }))]); }).catch(() => null).finally(() => setLooking(false)); }, 1200);
    return () => clearTimeout(t);
  }, [what]);
  // The plan, once he's said when. Words he changed himself are never written over.
  const mine = useRef(false);
  useEffect(() => {
    const k = `${what.trim()}|${when.trim()}`;
    if (!what.trim() || when.trim().length < 4 || k === lastPlan.current || mine.current) return;
    const t = setTimeout(() => { lastPlan.current = k; setPlanning(true); void draftPlanAction(what, when, res.filter((r) => r.on).map((r) => r.text)).then((d) => { if (lastPlan.current === k && !mine.current) setDraft(d); }).catch(() => null).finally(() => setPlanning(false)); }, 1200);
    return () => clearTimeout(t);
  }, [what, when, res]);
  const submit = () => {
    let id = "";
    save(async () => { const r = await createGoal({ what, when, name: draft?.name ?? null, by: draft?.by ?? null, why: draft?.why ?? null, plan: draft?.plan ?? null, results: res.filter((r) => r.on) }); if (r.ok) id = r.r.id; return r; }, () => onSaved(id));
  };
  return (
    <ItemPanel onClose={onClose} title="New goal" lede="Three questions. Type or talk, and skip any of them."
      footer={<button type="button" className="gp-b main" disabled={busy || !what.trim()} onClick={submit}>{busy ? "Saving…" : "Save goal"}</button>}>
      <div className="gp-p">
        <section className="gp-sec"><label className="gp-q" htmlFor="gq1"><i>1</i>What do you want to do, and why?</label>
          <textarea id="gq1" ref={first} className="gp-in bare" rows={3} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Write a book by the end of the year. I only find out what I think by writing it down." /></section>
        <section className="gp-sec"><p className="gp-q"><i>2</i>How will you know it worked?</p>
          <div className="gp-res">
            {res.map((r, i) => <button type="button" key={r.text} className="gp-rb" aria-pressed={r.on} onClick={() => setRes(res.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}><Tick /><span>{r.text}</span><small>{r.by ? `by ${r.by}` : r.count ? "I can count this" : ""}</small></button>)}
            {looking ? <p className="gp-note">Thinking of a few…</p> : null}
            {more === null ? <button type="button" className="gp-tx" style={{ alignSelf: "flex-start" }} onClick={() => setMore("")}>{res.length ? "+ Add another" : "+ Add one"}</button>
              : <input autoFocus className="gp-in" aria-label="A result you could check" placeholder="A friend reads my outline by Feb 28" value={more} onChange={(e) => setMore(e.target.value)}
                onBlur={() => { if (more.trim()) { const r = resultOf(more); setRes([...res, { text: r.text, by: r.by, count: false, on: true }]); } setMore(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />}
          </div></section>
        <section className="gp-sec"><label className="gp-q" htmlFor="gq3"><i>3</i>When could you work on it, and what gets in the way?</label>
          <textarea id="gq3" className="gp-in bare" rows={2} value={when} onChange={(e) => setWhen(e.target.value)} placeholder="After coffee. Early meetings get in the way." />
          {draft ? (
            <div className="gp-pb"><div className="gp-two"><h3 className="gp-l">Your plan</h3>{edit ? null : <button type="button" className="gp-tx" onClick={() => setEdit(true)}>Change</button>}</div>
              {edit ? <PlanEdit plan={draft.plan} busy={false} onCancel={() => setEdit(false)} onSave={(p) => { mine.current = true; setDraft({ ...draft, plan: p }); setEdit(false); }} /> : <><p>{draft.plan.text}</p><span className="gp-note">{yearLine(draft.plan)}</span></>}</div>
          ) : planning ? <p className="gp-note" style={{ marginTop: 12 }}>Writing a plan from that…</p> : null}
          {err ? <p className="gp-err" role="alert">{err}</p> : null}</section>
      </div>
    </ItemPanel>
  );
}

/** What's in the way? Four reasons a step keeps moving, each with the one thing that helps. Asked once. */
function InTheWay({ g, onClose, onBack, onSaid }: { g: GoalRowT; onClose: () => void; onBack: () => void; onSaid: (t: string, undo?: () => Promise<unknown>) => void }) {
  const s = g.steps.find((x) => x.id === g.stuck) ?? g.steps.find((x) => !x.done_at) ?? null;
  const [help, setHelp] = useState<Awaited<ReturnType<typeof unblockAction>> | null>(null);
  const { busy, err, save } = useSave();
  const sid = s?.id;
  useEffect(() => { if (sid) void unblockAction(g.id, sid).then(setHelp).catch(() => setHelp({ smaller: null, other: null })); }, [g.id, sid]);
  if (!s) return null;
  const sm = help?.smaller, ot = help?.other;
  const minutes = sm ? `${cap(num(sm.minutes))} minutes.` : "";
  return (
    <ItemPanel onClose={onClose} eyebrow={g.name} title="What's in the way?" back={{ label: g.name, onClick: onBack }}
      lede={s.moves >= 2 ? `“${s.title}” has moved ${num(s.moves)} times.` : `“${s.title}”`}>
      <div className="gp-way">
        <div className="gp-card"><div><b>It&apos;s too big</b><p>{sm ? `${sm.title.replace(/\.$/, "")}. ${/minute/i.test(sm.title) ? "" : minutes}` : "Finding a smaller first piece…"}</p></div>
          <button type="button" className="gp-b teal" disabled={busy || !sm} onClick={() => save(() => takeSmaller(g.id, s.id, sm!), onBack)}>Use this</button></div>
        <div className="gp-card"><div><b>I don&apos;t know where to start</b><p>Claude does a rough first version{g.draft ? ` from your ${g.draft.label} draft` : ""} and brings it back for you to react to.</p></div>
          <button type="button" className="gp-b claude" disabled={busy} onClick={() => save(() => giveStep(g.id, s.id), () => onSaid("Claude is on it. It comes back in your brief."))}>Give to Claude</button></div>
        <div className="gp-card"><div><b>Wrong time</b><p>{ot ? ot.line : help ? "No open gap I can see. Connect your calendar, or pick a day yourself." : "Looking for a better time…"}</p></div>
          {ot ? <button type="button" className="gp-b" disabled={busy} onClick={() => save(() => moveStepAction(g.id, s.id, ot), () => onSaid(`Moved. ${ot.line.replace(/^.*?\. (?=\w+ at )/, "").replace(" is open.", "")} is held for it.`))}>Move it</button> : help ? <a className="gp-b" href="/calendar?view=week">Open the week</a> : null}</div>
        <div className="gp-card"><div><b>Not right now</b><p>It stops counting until you bring it back.</p></div>
          <button type="button" className="gp-b" disabled={busy} onClick={() => save(() => pauseGoalAction(g.id, true), () => onSaid(`${g.name} is paused.`, () => pauseGoalAction(g.id, false)))}>Pause</button></div>
        {err ? <p className="gp-err" role="alert">{err}</p> : null}
      </div>
    </ItemPanel>
  );
}
