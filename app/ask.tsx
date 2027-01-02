"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ask } from "./actions";
import { openPerson } from "./person";
import { openDelegatePanel } from "./delegatehost";
import { addParsed, findTasks, taskAreas } from "./actions/tasks";
import { DayButton, DoneCircle, openTask, sayTask } from "./tasks";
import { dayLabel, len, parseTask, plusDays, todayYmd, type Parsed } from "@/lib/tasktext";
import type { Found } from "@/lib/tasks";
import "./person.css";
import { ideaUndo, useIdea } from "./ideabar";
import { Icon } from "./icons";
import { isIdea } from "@/lib/goalline";

const Bubble = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
);
const SendIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg>
);

const CloseIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M18 6 6 18M6 6l12 12" /></svg>
);

/**
 * The quiet ask bar from the Lovable build: small at rest, suggestions only appear once you tap into it,
 * answers come from Kevin's own items. `floating` pins it to the bottom of the screen (brief page).
 */
export function Ask({ suggestions, placeholder = "Ask what's next…", chip, floating = false, autoFocus = false, onClose, above, day }: { suggestions: string[]; placeholder?: string; chip?: string; floating?: boolean; autoFocus?: boolean; onClose?: () => void; above?: React.ReactNode; /** A task you add lands on this day unless you name one. */ day?: string | null }) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(autoFocus);
  const [answer, setAnswer] = useState<string | null>(null);
  // "What's the email for the guy from the Sound deck?": one likely person (Paper Pa1H D).
  const [person, setPerson] = useState<{ name: string; email: string; why: string; date: string | null; claude: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  // Words that read like a task become one: what it understood shows as chips you can change, and Enter adds it.
  const [known, setKnown] = useState<string[] | null>(null);
  const [fix, setFix] = useState<Partial<Parsed>>({});
  const [found, setFound] = useState<Found[]>([]);
  const read = isIdea(q) ? null : parseTask(q, known ?? []);
  const task: Parsed | null = read ? { ...read, day: read.day ?? (read.sure && !read.repeats ? day ?? todayYmd() : day ?? null), ...fix } : null;
  const sure = !!read && (read.sure || !!day);
  useEffect(() => { if (focused && known === null) { setKnown([]); taskAreas().then(setKnown).catch(() => null); } }, [focused, known]);
  useEffect(() => { if (!q.trim()) setFix({}); }, [q]);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 3 || /\?$/.test(t) || isIdea(t)) { setFound([]); return; }
    let on = true;
    const id = window.setTimeout(() => findTasks(t).then((r) => on && setFound(r)).catch(() => null), 220);
    return () => { on = false; window.clearTimeout(id); };
  }, [q]);
  const add = (t: Parsed) => start(async () => {
    const r = await addParsed({ title: t.title, day: t.day, minutes: t.minutes, repeats: t.repeats, area: t.area }).catch(() => null);
    if (!r) { setAnswer("That didn't save. Try again."); return; }
    setQ(""); setFix({}); setFound([]); setAnswer(null);
    sayTask({ line: r.line, title: r.title, batch: r.batch, slot: r.slot, task: { key: r.key, title: r.title, minutes: r.minutes }, match: r.key });
    router.refresh();
  });
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();

  useEffect(() => {
    const out = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node) && !q.trim()) {
        setFocused(false);
        // In the brief's mode dock, tapping away with nothing typed goes back to the mode buttons.
        if (onClose && !answer && !person && !pending) onClose();
      }
    };
    document.addEventListener("mousedown", out);
    return () => document.removeEventListener("mousedown", out);
  }, [q, onClose, answer, person, pending]);

  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus]);

  // "Idea: …" is kept with a goal, with no date and no task (lib/ideas.ts).
  const idea = useIdea(q);
  const [kept, setKept] = useState<string | null>(null);

  const go = (text: string) => {
    if (!text.trim()) return;
    setKept(null);
    if (idea.on && text === q) {
      start(async () => {
        const r = await idea.keep();
        if (!r?.ok) { setAnswer(r && "error" in r ? r.error : "Couldn't keep it. Try again."); return; }
        setQ(""); setPerson(null); setKept(r.id);
        setAnswer(r.goal ? `Kept with ${r.goal.name}.` : "Kept. It waits on Goals until it has one.");
      });
      return;
    }
    setQ(""); setAnswer(null); setPerson(null); setCopied(false);
    start(async () => {
      const r = await ask(text);
      if (r.ok && "delegate" in r && r.delegate) { openDelegatePanel(String(r.delegate)); setAnswer(null); setFocused(false); return; }
      if (r.ok && "person" in r && r.person) { setPerson({ ...(r.person as { name: string; email: string; why: string; date: string | null }), claude: String((r as { claude?: string }).claude ?? "https://claude.ai/new") }); setAnswer(""); return; }
      setAnswer(r.ok && r.answer ? r.answer : r.error ?? "Couldn't answer that");
    });
  };

  const box = (
    <form className={`ask-box${idea.on ? " idea" : ""}`} onClick={() => input.current?.focus()} onSubmit={(e) => { e.preventDefault(); if (sure && task) add(task); else go(q); }}>
      <span className="ic">{idea.on ? <Icon name="bulb" size={15} /> : <Bubble />}</span>
      <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocused(true)}
        onKeyDown={(e) => { if (e.key === "Escape") { setFocused(false); input.current?.blur(); onClose?.(); } }}
        placeholder={placeholder} aria-label="Ask Brief Me" />
      {idea.foot}
      {idea.on ? null : q.trim() ? <button type="submit" className="send" aria-label={sure ? "Add it" : "Ask"}><SendIcon /></button>
        : onClose ? <button type="button" className="close" aria-label="Back to modes" onClick={(e) => { e.stopPropagation(); onClose(); }}><CloseIcon /></button>
        : focused && chip ? <span className="chip">{chip}</span> : null}
    </form>
  );
  const today = todayYmd();
  const days = task ? [...new Set([...(task.day ? [task.day] : []), ...Array.from({ length: 8 }, (_, i) => plusDays(today, i))])].sort() : [];
  const typing = q.trim().length >= 3 && !pending && !answer && !person && (sure || found.length > 0 || !!read);
  const tasks = typing ? (
    <div className="ask-tk">
      {found.map((f) => (
        <div key={f.key} className="ask-f">
          <DoneCircle k={f.key} title={f.title} />
          <button type="button" className="t" onClick={() => openTask(f.key, f.title)}>{f.title}</button>
          <small>{[dayLabel(f.day), f.minutes ? len(f.minutes) : null].filter(Boolean).join(" · ")}</small>
          <DayButton k={f.key} />
        </div>
      ))}
      {sure && task ? (
        <div className="ask-new">
          <b>{task.title}</b>
          <span className="ask-chips">
            {task.repeats ? null : <select aria-label="Day" className="day" value={task.day ?? ""} onChange={(e) => setFix({ ...fix, day: e.target.value || null })}><option value="">No day</option>{days.map((d) => <option key={d} value={d}>{dayLabel(d)}</option>)}</select>}
            <select aria-label="How long" value={task.minutes ?? ""} onChange={(e) => setFix({ ...fix, minutes: Number(e.target.value) || null })}><option value="">No estimate</option>{[...new Set([5, 10, 15, 30, 45, 60, 90, 120, ...(task.minutes ? [task.minutes] : [])])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{len(m)}</option>)}</select>
            {known?.length ? <select aria-label="Area" value={task.area ?? ""} onChange={(e) => setFix({ ...fix, area: e.target.value || null })}><option value="">No area</option>{[...new Set([...(task.area ? [task.area] : []), ...known])].map((a) => <option key={a}>{a}</option>)}</select> : null}
            {read?.repeats ? <button type="button" aria-pressed={!!task.repeats} className={task.repeats ? "" : "off"} onClick={() => setFix({ ...fix, repeats: task.repeats ? null : read.repeats })}>{read.repeats.replace(/^\w/, (c) => c.toUpperCase())}</button> : null}
          </span>
          <span className="ask-do"><button type="button" className="add" onClick={() => add(task)}>Add it ↵</button><button type="button" onClick={() => go(q)}>Ask instead</button></span>
        </div>
      ) : task ? <button type="button" className="ask-maybe" onClick={() => add(task)}>Add “{task.title}” as a task</button> : null}
    </div>
  ) : null;
  return (
    <div ref={wrap} className={`ask ${floating ? "floating" : ""} ${focused ? "on" : ""}`}>
      {person && !pending ? (
        <div className="ask-a">
          <div className="ask-person">
            <span className="h">✦ Probably this person</span>
            <div className="c">
              <div>
                <b>{person.name}</b>
                <span className="m">{person.email}
                  <button type="button" className="pp-copy" aria-label="Copy email" title={copied ? "Copied" : "Copy"} onClick={() => { void navigator.clipboard?.writeText(person.email).then(() => setCopied(true)); }}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5A1.5 1.5 0 009 1.5H3A1.5 1.5 0 001.5 3v6A1.5 1.5 0 003 10.5h.5" /></svg>
                  </button>{copied ? <span className="pp-ok">Copied</span> : null}
                </span>
                {person.why ? <span className="f">From: {person.why}{person.date ? `, ${new Date(`${person.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</span> : null}
              </div>
              <button type="button" className="o" onClick={() => openPerson({ name: person.name, email: person.email })}>Open ›</button>
            </div>
            <a className="more" href={person.claude} target="_blank" rel="noreferrer">Not them? Ask Claude for more ↗</a>
          </div>
          <button type="button" className="x" aria-label="Dismiss" onClick={() => { setPerson(null); setAnswer(null); }}>×</button>
        </div>
      ) : answer || pending ? (
        <div className="ask-a">
          <span className="spark" aria-hidden>✦</span>
          <p>{pending ? (idea.on ? "Keeping it…" : "Thinking…") : answer}</p>
          {!pending && kept ? <button type="button" className="ib-undo" onClick={() => { const id = kept; setKept(null); setAnswer(null); void ideaUndo(id); }}>Undo</button> : null}
          {!pending ? <button type="button" className="x" aria-label="Dismiss" onClick={() => { setAnswer(null); setKept(null); }}>×</button> : null}
        </div>
      ) : null}
      {tasks}
      {floating && focused && !q.trim() && !answer && !person && !pending && !idea.on ? (
        <div className="ask-sugg">{suggestions.map((s) => <button key={s} type="button" onClick={() => go(s)}>{s}</button>)}</div>
      ) : null}
      {above ? <div className="ask-join">{above}{box}</div> : box}
      {idea.hint ? <p className="ib-hint">{idea.hint}</p> : null}
      {!floating && focused && !q.trim() && !answer && !person && !pending && !idea.on ? (
        <div className="ask-sugg">{suggestions.map((s) => <button key={s} type="button" onClick={() => go(s)}>{s}</button>)}</div>
      ) : null}
    </div>
  );
}
