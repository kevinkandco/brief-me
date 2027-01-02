import "./goals.css";
import Link from "next/link";
import { GoalPic } from "./goaltag";
import { activeGoals, listGoals, type Goal } from "@/lib/goals";

/** The square for a goal tag on brief rows (app/rows.tsx). */
export const goalTone = (g: Pick<Goal, "state" | "push">) => (g.state === "behind" ? "behind" : g.state === "ahead" ? "ahead" : g.push === "light" ? "light" : "even");

/** What I know > What I'm working toward: the names, and the way to Goals, where they're set and changed. */
export async function GoalsSection() {
  const { tagOf } = await import("@/lib/goalweek");
  const goals = await listGoals().catch(() => [] as Goal[]);
  const live = activeGoals(goals);
  return (
    <div className="rgroup gl-sec">
      <div className="rgroup-h"><span className="eyebrow">What I&apos;m working toward</span><span className="n">{live.length}</span></div>
      {live.map((g) => <p key={g.id} className="gl-line"><GoalPic icon={tagOf(g).icon} tone={tagOf(g).tone} /><Link href={`/goals?open=${g.id}`}>{g.name}</Link></p>)}
      <p className="sg-help">{live.length ? "I use these to decide what comes first. " : "No goals yet. "}<Link href="/goals">{live.length ? "Change them in Goals" : "Add one in Goals"} ›</Link></p>
    </div>
  );
}
