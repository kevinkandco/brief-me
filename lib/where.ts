import { sql, USER_ID } from "./db";

/**
 * Where a Claude Code session on the Mac was working, in words Kevin uses. A session only knows its
 * folder ("…/Coding/sound/landing-pages/sound-site-v3/deck"), and reading "deck, mac, workout calendar"
 * aloud tells him nothing. So we match the folder against the projects he confirmed in What I know
 * (any project, nothing per-tool), and keep the last folder as the piece of it ("the deck").
 */

/** Scheduled tasks start with this preamble. Kevin didn't type it and wasn't there. */
const AUTO_RE = /^\s*(From another session:\s*)?This is an automated run of a scheduled task\b/i;
export const isAutoRun = (asked: string | null | undefined) => !!asked && AUTO_RE.test(asked);

const STOP = new Set(["the", "a", "an", "and", "of", "for", "app", "my", "co", "inc", "llc"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
const title = (k: string) => k.replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bMe\b/, "Me");

export type Place = { project: string | null; part: string | null; label: string };

/** project: "The Sound"; part: "deck"; label: "the deck in The Sound". */
export function placeOf(cwd: string | null | undefined, projects: string[]): Place {
  const segs = (cwd ?? "").split("/").filter(Boolean);
  const leaf = segs.at(-1) ?? "";
  const toks = new Set(segs.flatMap(words));
  let best: { key: string; n: number } | null = null;
  for (const key of projects) {
    const w = words(key);
    if (!w.length || !w.every((x) => toks.has(x))) continue;
    if (!best || w.length > best.n) best = { key, n: w.length };
  }
  const raw = leaf.replace(/[-_]+/g, " ").trim();
  if (!best) return { project: null, part: raw || null, label: raw ? `the ${raw}` : "a folder on your Mac" };
  const project = title(best.key);
  // Drop what the folder name repeats from the project, and version tags: "sound-site-v3-deck-v4" -> "site deck".
  const pw = new Set(words(best.key));
  const part = words(raw).filter((x) => !pw.has(x) && !/^v\d+$/.test(x)).join(" ") || null;
  return { project, part, label: part ? `the ${part} in ${project}` : project };
}

/** Projects Kevin confirmed (What I know), for placeOf. */
export async function knownProjects(): Promise<string[]> {
  const rows = await sql()<{ key: string }[]>`
    select key from knowledge where user_id = ${USER_ID} and kind = 'project' and status = 'confirmed'`.catch(() => []);
  return rows.map((r) => r.key);
}
