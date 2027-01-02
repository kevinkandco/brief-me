"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setIdeaStateAction, setWorkGoalAction } from "./actions/goals";
import { GoalPic } from "./goaltag";
import { PopMenu } from "./popmenu";
import type { GoalTagT, IdeaRow } from "@/lib/goalline";
import "./focusgoal.css";

/**
 * "For Write a book", above the task (goals design, screen 5). It says which goal this moves, once, and nothing more
 * comes up mid-session. Tapping it changes a wrong match, and Brief Me remembers for that task.
 */
export function ForGoal({ goal, all, work, none, after }: {
  goal: (GoalTagT & { thisWeek: string | null }) | null; all: (GoalTagT & { thisWeek: string | null })[]; work: { key: string | null; title: string };
  /** What it says when this isn't for a goal. */ none: string; after: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, go] = useTransition();
  const pick = (id: string | null) => { setOpen(false); go(async () => { await setWorkGoalAction(work, id).catch(() => null); router.refresh(); }); };
  return (
    <div className="fg">
      <button type="button" className="ft-label fg-b" aria-haspopup="menu" aria-expanded={open} disabled={busy} title="Change the goal" onClick={() => setOpen(!open)}>
        {goal ? <><GoalPic icon={goal.icon} tone="now" /><span>For {goal.name}</span></> : <span>{none}</span>}{after ? <span>· {after}</span> : null}
      </button>
      {open ? (
        <PopMenu className="fg-menu" label="Which goal is this for?" onClose={() => setOpen(false)}>
          {all.map((g) => (
            <button type="button" role="menuitemradio" aria-checked={g.id === goal?.id} key={g.id} onClick={() => (g.id === goal?.id ? setOpen(false) : pick(g.id))}>
              <GoalPic icon={g.icon} tone={g.id === goal?.id ? "now" : "even"} />
              <span>{g.name}{g.id === goal?.id && g.thisWeek ? <small>This week: {g.thisWeek.charAt(0).toLowerCase() + g.thisWeek.slice(1)}</small> : null}</span>
              {g.id === goal?.id ? <i aria-hidden>✓</i> : null}
            </button>
          ))}
          <hr />
          <button type="button" role="menuitemradio" aria-checked={!goal} className="fg-no" onClick={() => (goal ? pick(null) : setOpen(false))}><span>Not for a goal</span>{goal ? null : <i aria-hidden>✓</i>}</button>
        </PopMenu>
      ) : null}
    </div>
  );
}

/** "4 ideas": what you kept for this goal, back when you sit down to it. */
export function GoalIdeas({ ideas }: { ideas: IdeaRow[] }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState<string[]>([]);
  const list = ideas.filter((i) => !used.includes(i.id));
  if (!list.length) return null;
  const use = (id: string) => { setUsed((u) => [...u, id]); void setIdeaStateAction(id, "used").catch(() => setUsed((u) => u.filter((x) => x !== id))); };
  return (
    <span className="fg fg-i">
      <button type="button" className="fp-link" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><span className="fp-u">{list.length} {list.length === 1 ? "idea" : "ideas"}</span></button>
      {open ? (
        <PopMenu className="fg-menu" label="Ideas for this goal" onClose={() => setOpen(false)}>
          {list.map((i) => <div key={i.id} className="fg-idea"><span>{i.text}</span><button type="button" role="menuitem" aria-label={`Used it: ${i.text}`} onClick={() => use(i.id)}>Used it</button></div>)}
        </PopMenu>
      ) : null}
    </span>
  );
}
