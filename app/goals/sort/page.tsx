import "../goals.css";
import { Sorter } from "./sorter";
import { goalRings } from "@/lib/goalweek";
import { taskLines } from "@/lib/goalmatch";

export const dynamic = "force-dynamic";

/** One tap for each task I wasn't sure about (Jan 2 2027, Paper "Goals as habits (Jan 1)", round 3). */
export default async function SortPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const [sp, goals, lines] = await Promise.all([searchParams, goalRings(), taskLines()]);
  return <main className="shell gs-page"><Sorter tasks={lines.filter((t) => t.guess && !t.done)} goals={goals} back={sp.from === "tasks" ? "/goals/tasks" : "/goals"} /></main>;
}
