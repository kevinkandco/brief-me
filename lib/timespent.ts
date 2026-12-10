import { sql, USER_ID } from "./db";
import { isAutoRun, knownProjects, placeOf } from "./where";

/**
 * Kevin's hands-on time in Claude Code on his Mac, by project, from the hook feed (lib/claudehook.ts).
 * The hourly check-in estimates "where your time went" from what its connectors show, and it can't see
 * the Mac. So on Dec 10 it said The Sound and fundraising got almost no time, while Kevin had spent the
 * week in Claude Code on the Sound deck. This gives it the missing piece, counted plainly:
 *  - only sessions Kevin started (scheduled runs are Claude's time, not his),
 *  - a session counts from its first to its last event, at most 3 hours, plus 10 minutes,
 *  - overlapping sessions in one project count once.
 */
const CAP_MS = 3 * 3600_000;
const PAD_MS = 10 * 60_000;

export type MacTime = { project: string; hours: number; sessions: number; folders: string[] };

export async function macClaudeTime(since: Date): Promise<MacTime[]> {
  const rows = await sql()<{ cwd: string | null; asked: string | null; auto: string | null; first_seen_at: Date; last_seen_at: Date }[]>`
    select context->>'cwd' as cwd, context->>'asked' as asked, context->>'auto' as auto, first_seen_at, last_seen_at
    from loops where user_id = ${USER_ID} and dedupe_key ~ '^(claude|codex)-local:' and last_seen_at > ${since}`.catch(() => []);
  const projects = await knownProjects();
  const by = new Map<string, { spans: [number, number][]; folders: Set<string> }>();
  for (const r of rows) {
    if (r.auto === "1" || isAutoRun(r.asked)) continue;
    const p = placeOf(r.cwd, projects);
    const key = p.project ?? "Other (no project matched)";
    const a = Math.max(new Date(r.first_seen_at).getTime(), since.getTime());
    const b = Math.min(new Date(r.last_seen_at).getTime(), a + CAP_MS) + PAD_MS;
    const g = by.get(key) ?? { spans: [], folders: new Set<string>() };
    g.spans.push([a, b]);
    if (p.part) g.folders.add(p.part);
    by.set(key, g);
  }
  const out: MacTime[] = [];
  for (const [project, g] of by) {
    const spans = g.spans.sort((x, y) => x[0] - y[0]);
    let ms = 0, cur: [number, number] | null = null;
    for (const s of spans) {
      if (cur && s[0] <= cur[1]) cur[1] = Math.max(cur[1], s[1]);
      else { if (cur) ms += cur[1] - cur[0]; cur = [s[0], s[1]]; }
    }
    if (cur) ms += cur[1] - cur[0];
    out.push({ project, hours: Math.round((ms / 3600_000) * 10) / 10, sessions: g.spans.length, folders: [...g.folders].slice(0, 5) });
  }
  return out.sort((a, b) => b.hours - a.hours);
}
