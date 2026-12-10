/**
 * Plain names for briefs (Kevin, Dec 10: "we need better names for briefs"). Named for the moment they
 * cover, not how they were made: Morning brief, Midday check, Evening wrap, While you were out, Monday catch-up.
 */
const TZ = "America/Los_Angeles";

export function briefName(kind: string, at: Date | string): string {
  const d = new Date(at);
  const hour = Number(d.toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  const dow = d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
  if (kind === "back_from_away") return "While you were out";
  if (kind === "evening" || hour >= 17) return "Evening wrap";
  if (kind === "morning" || hour < 11) return dow === "Monday" && hour < 12 ? "Monday catch-up" : "Morning brief";
  if (hour < 15) return "Midday check";
  return "Afternoon check";
}

/** "6 min · 4 parts", from the spoken text length (about 150 words a minute) and the chapter marks. */
export function listenLength(chars: number | null | undefined, chapters: unknown): string | null {
  if (!chars) return null;
  const min = Math.max(1, Math.round(chars / 5.5 / 150));
  const parts = Array.isArray(chapters) ? chapters.length : 0;
  return `${min} min${parts > 1 ? ` · ${parts} parts` : ""}`;
}
