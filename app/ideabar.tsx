"use client";
import { useEffect, useRef, useState } from "react";
import { ideaGoals, keepIdeaAction, setIdeaStateAction } from "./actions/goals";
import { GoalPic } from "./goaltag";
import { Icon } from "./icons";
import { PopMenu } from "./popmenu";
import { IDEA_RE, ideaBack, isIdea } from "@/lib/goalline";
import "./ideabar.css";

type G = { id: string; name: string; tone: string; icon?: string };
export const IDEA_HINT = "No date and no task.";

/** What the ask box shows once you start with "Idea:": which goal it goes with (a guess you can change) and Keep it. */
export function useIdea(text: string) {
  const on = IDEA_RE.test(text);
  const [goals, setGoals] = useState<G[]>([]);
  const [guess, setGuess] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = useRef(0);
  useEffect(() => {
    if (!on) { setPick(undefined); setOpen(false); return; }
    const me = ++n.current;
    const t = setTimeout(() => void ideaGoals(text.replace(IDEA_RE, "")).then((r) => { if (me === n.current) { setGoals(r.goals); setGuess(r.guess); } }).catch(() => null), 350);
    return () => clearTimeout(t);
  }, [text, on]);
  const id = pick === undefined ? guess : pick;
  const goal = goals.find((g) => g.id === id) ?? null;
  const keep = async () => {
    setBusy(true);
    // Nothing chosen and no guess back yet: the server guesses from the same words.
    const r = await keepIdeaAction(text, pick === undefined && !goals.length ? undefined : id, "app").catch(() => null);
    setBusy(false);
    return r;
  };
  const choose = (to: string | null) => { setPick(to); setOpen(false); };
  const foot = on ? (
    <div className="ib-foot" onClick={(e) => e.stopPropagation()}>
      {goals.length ? <>
        <span className="ib-l">Goes with</span>
        <span className="ib-w">
          <button type="button" className="ib-g" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{goal ? <GoalPic icon={goal.icon} tone={goal.tone} /> : null}<span>{goal?.name ?? "No goal yet"}</span><Icon name="chev" size={12} /></button>
          {open ? (
            <PopMenu className="ib-menu" label="Goes with" onClose={() => setOpen(false)}>
              {goals.map((g) => <button type="button" key={g.id} role="menuitemradio" aria-checked={g.id === id} onClick={() => choose(g.id)}><GoalPic icon={g.icon} tone={g.tone} /><span>{g.name}</span></button>)}
              <button type="button" role="menuitemradio" aria-checked={!goal} onClick={() => choose(null)}><span>No goal yet</span></button>
            </PopMenu>
          ) : null}
        </span>
      </> : null}
      <button type="submit" className="ib-k" disabled={busy || !isIdea(text)}>{busy ? "Keeping…" : <>Keep it <span aria-hidden>↵</span></>}</button>
    </div>
  ) : null;
  return { on, foot, hint: on ? `${IDEA_HINT} ${ideaBack(goal?.name ?? null)}` : null, keep };
}
export const ideaUndo = (id: string) => setIdeaStateAction(id, "dropped");
