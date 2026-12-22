import { after } from "next/server";
import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { ReadingList } from "./list";
import { readingPage, syncReading } from "@/lib/reading";
import { calendarDay, dayStart, startDueBlock, ymdOf, type DayRow } from "@/lib/blocks";
import { loadToday } from "@/lib/today";
import { clock } from "@/lib/day";
import { allReading } from "@/lib/readkey";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reading · Brief Me" };

const MIN = 60_000, STEP = 5 * MIN;
/** From now to 11 PM: the first gap of 15 minutes or more between meetings and blocks, 4 hours at most. */
function openStretch(rows: DayRow[], now: number) {
  const close = dayStart(ymdOf(now)).getTime() + 23 * 60 * MIN;
  let at = Math.ceil(now / STEP) * STEP;
  const busy = rows.filter((r) => r.kind === "block" || (r.kind === "meeting" && !r.free)).sort((a, b) => a.start - b.start);
  for (const r of busy) {
    if (r.end <= at) continue;
    if (r.start - at >= 15 * MIN) return { start: at, end: Math.min(r.start, close, at + 240 * MIN) };
    at = Math.max(at, Math.ceil(r.end / STEP) * STEP);
  }
  return close - at >= 15 * MIN ? { start: at, end: Math.min(close, at + 240 * MIN) } : null;
}

/**
 * Reading (Dec 21): newsletters, apart from anything that needs an answer. What you picked, a few you might like,
 * and the rest of the week folded away. What you don't pick is gone after 7 days.
 */
export default async function ReadingPage() {
  const began = await startDueBlock().catch(() => null);
  if (began && allReading(began.tasks)) redirect("/");
  const [p, t, day] = await Promise.all([readingPage(), loadToday(), calendarDay().catch(() => null)]);
  after(() => syncReading().catch(() => 0));
  const now = Date.now();
  // Block it: the next open stretch today, evenings included (that's when a lot of reading happens).
  const mine = day?.rows.find((r) => r.kind === "block" && r.start > now && allReading(r.held.tasks));
  const booked = mine?.kind === "block" ? { id: mine.held.id, at: clock(mine.start) } : null;
  const slot = day?.connected ? openStretch(day.rows, now) : null;
  const nextCall = day?.shape?.nextBusy ?? null;
  return (
    <main className="shell listpage readpage">
      <Nav on="reading" profile={t.profile} score={t.score} counts={{ needs: t.items.length, waiting: t.waitingRows.length, next: nextCall ? clock(nextCall.start) : null }} />
      <ReadingList {...p} slot={slot} booked={booked} canWrite={!!day?.canWrite} />
    </main>
  );
}
