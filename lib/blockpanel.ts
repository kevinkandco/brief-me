import type { DayRow } from "./blocks";
import { hm } from "./day";
import { allReading } from "./readkey";

/** Plain data for the block panel (app/blockpanel.tsx), from one day's rows. Server-safe: no client imports. */
export type PanelBlockData = {
  id: string; mode: "focus" | "away"; start: number; end: number; title: string | null;
  tasks: { key: string; title: string; minutes: number | null; url: string | null; source: string | null }[];
  onCalendar: boolean; on: boolean; after: string | null; stretches: { start: number; end: number }[];
};

const len = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m} min`);

/** "25 free minutes, then Away at 2:30" / "Kelsey — gifts at 5:00" / null when nothing follows today. */
function afterLine(rows: DayRow[], end: number): string | null {
  const next = rows.filter((r) => r.start >= end - 60_000 && !(r.kind === "meeting" && r.free)).sort((a, b) => a.start - b.start);
  const say = (r: DayRow) => (r.kind === "meeting" ? `${r.title} at ${hm(r.start)}` : r.kind === "block" ? `${r.held.mode === "focus" ? (allReading(r.held.tasks) ? "Reading" : "Focus") : "Away"} at ${hm(r.start)}` : null);
  const first = next[0];
  if (!first) return null;
  if (first.kind === "suggest") {
    const m = Math.round((first.end - first.start) / 60_000);
    const then = next.find((r) => r.kind !== "suggest");
    return `${len(m)} free${then ? `, then ${say(then)}` : ""}.`;
  }
  const gap = Math.round((first.start - end) / 60_000);
  return gap >= 10 ? `${len(gap)} open, then ${say(first)}.` : `${say(first)}, right after.`;
}

/** `mode` is the mode running right now (null if none): a block only counts as running when its mode is on. */
export function panelBlocks(rows: DayRow[], mode: string | null = null): PanelBlockData[] {
  const now = Date.now();
  const stretches = rows.filter((r) => r.kind === "suggest").map((r) => ({ start: r.start, end: r.end }));
  return rows.flatMap((r) => r.kind !== "block" ? [] : [{
    id: r.held.id, mode: r.held.mode, start: r.start, end: r.end, title: r.held.title,
    tasks: r.held.tasks.map((t) => ({ key: t.key, title: t.title, minutes: t.minutes, url: t.url, source: t.source })),
    onCalendar: !!r.held.event_id, on: mode === r.held.mode && r.start <= now && r.end > now, after: afterLine(rows, r.end), stretches,
  }]);
}
