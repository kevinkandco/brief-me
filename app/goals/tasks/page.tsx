import "../goals.css";
import Link from "next/link";
import { Nav } from "../../nav";
import { TaskFlow } from "../flow";
import { GoalTabs } from "../tabs";
import { loadToday } from "@/lib/today";
import { goalRings } from "@/lib/goalweek";
import { taskLines, unplaced } from "@/lib/goalmatch";

export const dynamic = "force-dynamic";

/** What each of this week's tasks moves (Jan 2 2027, Paper "Goals as habits (Jan 1)", round 3). */
export default async function GoalTasksPage() {
  const [t, goals, lines, waiting] = await Promise.all([loadToday(), goalRings(), taskLines(), unplaced()]);
  const tasks = lines.filter((x) => x.week);
  const tied = tasks.filter((x) => x.goalId).length, guess = tasks.filter((x) => x.guess).length;
  const sub = !goals.length ? "Add a goal first, then your tasks line up beside it."
    : !tasks.length ? "No tasks planned this week." : `${tied ? tied : "None"} of this week’s ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} ${tied === 1 ? "moves" : "move"} a goal.${guess ? ` The dashed ${guess === 1 ? "one is" : "ones are"} my guess.` : ""}`;
  return (
    <main className="shell listpage goalspage">
      <Nav on="goals" profile={t.profile} score={t.score} counts={{ needs: t.items.length }} />
      <header className="lp-head"><div><h1>Goals</h1><p className="sub">{sub}{guess ? <> <Link className="tf-sort" href="/goals/sort?from=tasks">Sort {guess === 1 ? "it" : "them"}</Link></> : null}</p></div><GoalTabs on="tasks" /></header>
      {goals.length && tasks.length ? <TaskFlow tasks={tasks} goals={goals} waiting={waiting} /> : goals.length ? null : <p><Link className="gp-b teal" href="/goals?add=">Add a goal</Link></p>}
    </main>
  );
}
