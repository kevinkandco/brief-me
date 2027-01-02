import "./goals.css";
import { Nav } from "../nav";
import { Board } from "./board";
import { GoalTabs } from "./tabs";
import { loadToday } from "@/lib/today";
import { goalsView } from "@/lib/goalweek";
import { smartDefault } from "@/lib/modes";

export const dynamic = "force-dynamic";

/**
 * Goals (Jan 1 2027, "Goals in Brief Me: full design"). Each goal is one row: this week's outcome and one number. The
 * plan, steps, why, ideas and draft open on the right. Look back is the week page. What's in the way, loose ideas and
 * goals Brief Me noticed all live here too, so nothing about goals needs its own place in the menu.
 */
export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ open?: string; stuck?: string; add?: string; ideas?: string }> }) {
  const sp = await searchParams;
  const [t, def] = await Promise.all([loadToday(), smartDefault().catch(() => null)]);
  const v = await goalsView(def?.focus.until ?? new Date(Date.now() + 30 * 60_000));
  const start = sp.stuck ? { kind: "stuck" as const, id: sp.stuck } : sp.open ? { kind: "goal" as const, id: sp.open } : sp.add !== undefined ? { kind: "new" as const, text: sp.add } : sp.ideas !== undefined ? { kind: "ideas" as const } : null;
  return (
    <main className="shell listpage goalspage">
      <Nav on="goals" profile={t.profile} score={t.score} counts={{ needs: t.items.length }} />
      <header className="lp-head">
        <div><h1>Goals</h1><p className="sub">{v.sub}</p></div>
        <GoalTabs on="now" />
      </header>
      <Board view={v} start={start} />
    </main>
  );
}
