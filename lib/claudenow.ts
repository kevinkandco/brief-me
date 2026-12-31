import { sql, USER_ID } from "./db";
import { HELD_AT } from "./backwork";
import { backSentence, outlineRow, type Back } from "./backto";
import type { ClaudeItem, ClaudeNow } from "./claudeline";
export type { ClaudeItem, ClaudeNow } from "./claudeline";
export { claudeSentence } from "./claudeline";

/**
 * Claude on several things at once (Paper Pa1A, H, I and J). Kevin, Dec 11: show only what needs you, and
 * say that everything else is fine. Every hand-off still running, or finished and not reviewed yet, sorts into:
 *   needs: a question Claude left (user_part starts "Question:"), a draft ready to read, or one that couldn't finish
 *   moving: queued or running
 * Questions come first, then drafts someone is waiting on, then the rest.
 */

type Row = {
  id: string; loop_id: string | null; status: string; task: string; plan: { title?: string; steps?: string[]; task?: { title?: string }; back?: Back | null } | null;
  progress: string | null; steps_done: number | null; user_part: string | null; result: string | null; error: string | null;
  loop_title: string | null; waiting: boolean;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export async function claudeNow(): Promise<ClaudeNow> {
  // One row per task: a reply to Claude makes a new round on the same item (lib/followup.ts), so only the newest
  // round of each item counts, and a round already read (reviewed, or replied to) drops out.
  const rows = await sql()<Row[]>`
    select * from (
      select distinct on (coalesce(d.loop_id::text, d.id::text))
             d.id, d.loop_id, d.status, d.task, d.plan, d.progress, d.steps_done, d.user_part, d.result, d.error, d.created_at,
             l.title as loop_title, (l.counterparty is not null and l.kind = 'you_owe') as waiting
      from dispatches d left join loops l on l.id = d.loop_id
      where d.user_id = ${USER_ID} and d.status in ('queued','running','done','failed','accepted','edited','rejected')
      order by coalesce(d.loop_id::text, d.id::text), d.created_at desc
    ) x
    where x.status in ('queued','running')
       or (x.status in ('done','failed') and not (coalesce(x.plan, '{}'::jsonb) ? 'followed_by')
           and (select reviewed_at is null and ${sql().unsafe(HELD_AT)} is null
             -- Held work counts from the morning it was brought back, not from when Claude finished it.
             and greatest(coalesce(finished_at, created_at), case when plan->'back'->>'released' is null then least((plan->'back'->>'at')::timestamptz, now()) end) > now() - interval '24 hours' from dispatches where id = x.id))
    order by x.created_at desc limit 20`.catch(() => [] as Row[]);
  const name = (r: Row) => clip(r.plan?.task?.title || r.loop_title || r.plan?.title || r.task.split("\n")[0].replace(/^(GOAL\s*)?/, ""), 70);
  const needs: (ClaudeItem & { rank: number })[] = [];
  const moving: ClaudeItem[] = [];
  let done = 0;
  for (const r of rows) {
    const base = { id: r.id, loop_id: r.loop_id, title: name(r) };
    if (r.status === "queued" || r.status === "running") {
      const total = r.plan?.steps?.length ?? 0;
      const line = r.status === "queued" ? "Starting"
        : r.progress ? clip(r.progress, 70) + (total && r.steps_done ? ` · step ${Math.min(r.steps_done + 1, total)} of ${total}` : "")
        : total ? `Working · step ${Math.min((r.steps_done ?? 0) + 1, total)} of ${total}` : "Working";
      const b = r.plan?.back;
      moving.push({ ...base, kind: "moving", line, when: b && (b.mode !== "next" || b.need_by) ? backSentence(b) : null });
      continue;
    }
    if (r.status === "failed") { needs.push({ ...base, kind: "failed", line: `Couldn't finish${r.error ? `: ${clip(r.error, 60)}` : ""}`, rank: 3 }); continue; }
    done++;
    const q = r.user_part?.match(/^\s*Question:\s*(.+)/i)?.[1]?.split("\n")[0];
    if (q) needs.push({ ...base, kind: "question", line: clip(q, 90), rank: 0 });
    else if (r.plan?.back?.stage === "outline") needs.push({ ...base, kind: "ready", line: `Stopped at the outline. ${outlineRow(r.plan.back)}`, rank: 1 });
    else needs.push({ ...base, kind: "ready", line: r.waiting ? "Draft ready. Someone is waiting on this." : "Ready to read", rank: r.waiting ? 1 : 2 });
  }
  needs.sort((a, b) => a.rank - b.rank);
  return { needs: needs.map(({ rank: _r, ...x }) => x), moving, done };
}
