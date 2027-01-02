"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setThemeAction, themeIdeaAction } from "./actions/goals";
import { GoalPic } from "./goaltag";
import { PopMenu } from "./popmenu";
import type { ThemeIdea } from "@/lib/themes";
import "./themechip.css";

/** A day's theme in Calendar week: an all-day "Theme: …" event on your own calendar. Tap to change it or take it off. */
export function ThemeChip({ day, label, theme, tone, goals, canWrite }: { day: string; /** "Tuesday" */ label: string; theme: { name: string; recurring: boolean } | null; tone: string | null; goals: { id: string; name: string; tone: string; icon?: string }[]; canWrite: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, go] = useTransition();
  if (!theme && !canWrite) return null;
  const set = (name: string) => go(async () => {
    setErr(null);
    const r = await setThemeAction(day, name).catch(() => ({ ok: false as const, error: "Couldn't save it. Try again." }));
    if (!r.ok) { setErr(r.error); return; }
    setOpen(false); setText(""); router.refresh();
  });
  const face = theme ? <>{tone ? <GoalPic icon={goals.find((g) => g.name === theme.name)?.icon} tone={tone} size={12} /> : null}<span>{theme.name}</span></> : <span>+ Theme</span>;
  return (
    <div className={`tc${theme ? "" : " add"}`}>
      {canWrite ? <button type="button" className="tc-b" aria-haspopup="menu" aria-expanded={open} aria-label={theme ? `${label}'s theme: ${theme.name}. Change it` : `Add a theme for ${label}`} disabled={busy} onClick={() => setOpen(!open)}>{face}</button> : <span className="tc-b">{face}</span>}
      {open ? (
        <PopMenu className="tc-menu" label={`What ${label} is for`} busy={busy} onClose={() => setOpen(false)}>
          <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) set(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`What is ${label} for?`} aria-label={`What is ${label} for?`} maxLength={80} autoComplete="off" enterKeyHint="done" />
            {text.trim() ? <button type="submit" disabled={busy}>Set</button> : null}
          </form>
          {goals.filter((g) => g.name !== theme?.name).map((g) => <button type="button" role="menuitem" key={g.id} disabled={busy} onClick={() => set(g.name)}><GoalPic icon={g.icon} tone={g.tone} /><span>{g.name}</span></button>)}
          {theme ? <button type="button" role="menuitem" className="off" disabled={busy} onClick={() => set("")}><span>Take it off{theme.recurring ? " this day" : ""}</span></button> : null}
          <p>{err ?? `${theme?.recurring ? "Changes this day only. " : ""}It goes on your calendar, and gets first pick of the day's open time.`}</p>
        </PopMenu>
      ) : null}
    </div>
  );
}

/** One suggestion under the week. Only a yes sets a theme, and a no is for good. */
export function ThemeSuggest({ idea }: { idea: ThemeIdea }) {
  const router = useRouter();
  const [gone, setGone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, go] = useTransition();
  const answer = (yes: boolean) => go(async () => {
    setErr(null);
    const r = await themeIdeaAction({ ymd: idea.ymd, goal: idea.goal, goalId: idea.goalId }, yes).catch(() => ({ ok: false as const, error: "Couldn't save it. Try again." }));
    if (!r.ok) { setErr(r.error); return; }
    setGone(yes ? `Done. ${idea.day}s are for ${idea.goal} from now on.` : "");
    router.refresh();
  });
  if (gone !== null) return gone ? <p className="tc-say" role="status">{gone}</p> : null;
  return (
    <div className="tc-say"><span>{err ?? idea.line}</span><button type="button" className="y" disabled={busy} onClick={() => answer(true)}>Yes</button><button type="button" disabled={busy} onClick={() => answer(false)}>No</button></div>
  );
}
