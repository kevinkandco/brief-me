import { sql, USER_ID } from "./db";
import { todaysPlans, type PlanTask } from "./firewall";
import { heldUntil, isQuestion, morningWords, type Back } from "./backto";

/**
 * Hand off a task from the user's task tool (Paper "Hand off a task (Dec 11)").
 *
 * Tasks live in the task tool (Sunsama for Kevin, whatever the user has tomorrow); Brief Me only keeps a copy of
 * today's plan. To hand one off, Brief Me gives the task a quiet item of its own (kind you_owe, snoozed, so it never
 * shows in the brief by itself) with context.task, and the existing panels do the rest: Hand to Claude
 * (lib/handoff.ts) and Hand to a person (lib/delegate.ts). When Claude finishes, the result is queued to be attached
 * back to the task as a comment; the check-in does that through the user's own connector (step 1b), never the app.
 */

export type TaskRef = { key: string | null; id: string | null; title: string; source: string | null; url: string | null; minutes?: number | null };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
export const taskKeyOf = (t: { id?: string | null; title: string; source?: string | null }) =>
  `task:${(t.source ?? "task").toLowerCase()}:${t.id ?? slug(t.title)}`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const cap = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "your task tool");

/** The task as today's plan has it (notes, objective, project, links), when it's there. */
async function findTask(id: string | null, title: string): Promise<{ source: string; task: PlanTask } | null> {
  const plans = await todaysPlans().catch(() => []);
  for (const p of plans) {
    const t = (p.plan.tasks ?? []).find((x) => (id && x.id === id) || (!id && x.title.trim().toLowerCase() === title.trim().toLowerCase()));
    if (t) return { source: p.source, task: t };
  }
  return null;
}

/** Find or make the quiet item a task's hand-off hangs on. Returns its loop id. */
export async function loopForTask(ref: TaskRef): Promise<{ ok: true; loopId: string } | { ok: false; error: string }> {
  const id = ref.id ?? (ref.key?.startsWith("task:") ? ref.key.slice(5) : null);
  const title = ref.title.trim().slice(0, 200);
  if (!title) return { ok: false, error: "No task to hand off" };
  // A pick from the focus call is already an item: hand that one off.
  if (ref.key?.startsWith("loop:")) return { ok: true, loopId: ref.key.slice(5) };
  const hit = await findTask(id, title);
  const t = hit?.task;
  const source = (hit?.source ?? ref.source ?? "task").toLowerCase();
  const url = t?.url ?? ref.url ?? null;
  const notes = [
    t?.notes ? `Notes: ${t.notes}` : null,
    t?.objective ? `Part of: ${t.objective}` : null,
    t?.project ? `Project: ${t.project}` : null,
    t?.minutes_planned ?? ref.minutes ? `Planned: ${t?.minutes_planned ?? ref.minutes} min` : null,
    t?.rolled_over_days ? `Rolled over ${t.rolled_over_days} days` : null,
    ...(t?.linked ?? []).map((l) => `Linked ${l.kind}: ${l.title ?? ""} ${l.url ?? ""}`.trim()),
  ].filter(Boolean).join("\n") || null;
  // A task you typed in Focus lives only in Brief Me: nothing gets attached back to a task tool for it.
  const typed = !!ref.key?.startsWith("own:") || (!!hit && source === await (await import("./tasks")).homeSource());
  const task = { source, id: t?.id ?? id, title, url, minutes: t?.minutes_planned ?? ref.minutes ?? null, project: t?.project ?? null, ...(typed ? { typed: true } : {}) };
  const db = sql();
  const [row] = await db<{ id: string }[]>`
    insert into loops (user_id, dedupe_key, kind, title, why, summary, source, source_url, urgency, status, snooze_until, context)
    values (${USER_ID}, ${taskKeyOf({ id: task.id, title, source })}, 'you_owe', ${title}, ${ref.key?.startsWith("own:") ? "A task you typed in Focus" : typed ? "A task on your list" : `A task in ${cap(source)}`}, ${notes}, ${source}, ${url},
            'later', 'snoozed', now() + interval '30 days', ${db.json({ task, from_task: true })})
    on conflict (user_id, dedupe_key) do update set title = excluded.title, summary = coalesce(excluded.summary, loops.summary),
      source_url = coalesce(excluded.source_url, loops.source_url), context = coalesce(loops.context, '{}'::jsonb) || excluded.context,
      status = case when loops.status in ('closed','dropped') then 'snoozed' else loops.status end,
      snooze_until = case when loops.status in ('closed','dropped') then now() + interval '30 days' else loops.snooze_until end,
      closed_reason = case when loops.status in ('closed','dropped') then null else loops.closed_reason end,
      last_seen_at = now()
    returning id`;
  return { ok: true, loopId: row.id };
}

/** The panel closed. If nothing was started or sent from it, the task's item goes away again. */
export async function settleTaskLoop(loopId: string) {
  const db = sql();
  const [l] = await db<{ from_task: boolean }[]>`select coalesce((context->>'from_task')::boolean, false) as from_task from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!l?.from_task) return { ok: true as const };
  const [busy] = await db<{ n: number }[]>`
    select (select count(*) from dispatches where loop_id = ${loopId} and status in ('queued','running','done','accepted','edited'))
         + (select count(*) from people_handoffs where loop_id = ${loopId} and state not in ('draft','cancelled')) as n`;
  if (Number(busy?.n ?? 0) === 0) {
    await db`update loops set status = 'dropped', closed_reason = 'Hand-off not started', closed_at = now() where id = ${loopId} and status = 'snoozed'`;
  }
  return { ok: true as const };
}

/**
 * Take a task back from Claude (Focus, Paper Pa1D "B"). Its open round is cancelled, so the check-in won't start it
 * and a late report from a session already running can't bring it back (dispatch_update skips cancelled rounds).
 * The task's quiet item is dropped, so the task shows as yours again. Nothing in the task tool changes.
 */
export async function takeBackFromClaude(loopId: string) {
  const db = sql();
  const rows = await db<{ id: string }[]>`
    update dispatches set status = 'cancelled', plan = coalesce(plan, '{}'::jsonb) || ${db.json({ taken_back: new Date().toISOString() })}
    where loop_id = ${loopId} and user_id = ${USER_ID} and status in ('queued','running','done','failed') returning id`;
  await db`update loops set status = 'dropped', closed_reason = 'Taken back from Claude', closed_at = now()
    where id = ${loopId} and user_id = ${USER_ID} and coalesce((context->>'from_task')::boolean, false)`;
  return { ok: true as const, n: rows.length };
}

export type TaskHand = {
  key: string; loop_id: string; kind: "claude" | "person"; tone: "working" | "ready" | "waiting" | "asked" | "quiet" | "done" | "failed";
  line: string; dispatch_id: string | null; result_title: string | null;
  /** Which round of replies this is (1 = the first hand-off; 2+ = Kevin replied, lib/followup.ts). */
  round: number;
  /** The task's own title, so a list of hand-offs can name them. */
  title?: string;
};

/**
 * Where each handed-off task stands, keyed by task id and by lowercase title, so any list of tasks can show
 * one line under the task. Claude: working (with the step) / ready / failed. Person: with them / asked you / quiet.
 */
export async function taskHands(): Promise<Record<string, TaskHand>> {
  const db = sql();
  const rows = await db<{
    loop_id: string; task: { id?: string | null; title?: string; source?: string } | null; d_id: string | null; d_status: string | null; d_progress: string | null;
    d_steps: number | null; d_total: number | null; d_round: number | null; d_title: string | null; d_plan_title: string | null; d_attached: string | null;
    d_back: Back | null; d_part: string | null;
    h_state: string | null; h_name: string | null; h_sent: Date | null; h_signal: string | null;
  }[]>`
    select l.id as loop_id,
      -- A note you captured that the check-in filed as a task (context.filed, e.g. a Sunsama link ?taid=<id>) is that task too.
      case when l.context ? 'task' then l.context->'task'
        else jsonb_build_object('id', coalesce(l.context->'filed'->>'id', substring(l.context->'filed'->>'url' from 'taid=([A-Za-z0-9]+)')),
          'title', l.title, 'source', l.context->'filed'->>'tool') end as task,
      d.id as d_id, d.status as d_status, d.progress as d_progress, d.steps_done as d_steps, jsonb_array_length(coalesce(d.plan->'steps','[]'::jsonb)) as d_total, (d.plan->>'round')::int as d_round,
      d.result_title as d_title, d.plan->>'title' as d_plan_title, case when d.plan ? 'task' then coalesce(d.plan->>'attached', 'pending') end as d_attached,
      d.plan->'back' as d_back, d.user_part as d_part,
      h.state as h_state, h.person_name as h_name, h.sent_at as h_sent, h.signal as h_signal
    from loops l
    left join lateral (select * from dispatches where loop_id = l.id and status in ('queued','running','done','failed','accepted','edited') order by created_at desc limit 1) d on true
    left join lateral (select * from people_handoffs where loop_id = l.id and state not in ('draft','cancelled','taken_back','closed') order by created_at desc limit 1) h on true
    where l.user_id = ${USER_ID} and ((l.context ? 'task' and coalesce((l.context->>'from_task')::boolean, false)) or l.context ? 'filed')
      and l.status <> 'dropped' and l.last_seen_at > now() - interval '14 days'
      and (d.id is not null or h.state is not null)`.catch(() => []);
  const out: Record<string, TaskHand> = {};
  const hm = (d: Date) => new Date(d).toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
  for (const r of rows) {
    if (!r.task?.title) continue;
    const tool = cap(r.task.source);
    let h: TaskHand | null = null;
    if (r.d_status) {
      const saved = r.d_attached === "done" ? ` · on the task in ${tool}` : r.d_attached === "pending" ? ` · saving it to ${tool}` : "";
      const again = (r.d_round ?? 1) > 1 ? ` round ${r.d_round}` : " it";
      if (r.d_status === "queued") h = { kind: "claude", tone: "working", line: (r.d_round ?? 1) > 1 ? `Claude is on round ${r.d_round} · starting in a minute` : "Claude starts in a minute" } as TaskHand;
      else if (r.d_status === "running") h = { kind: "claude", tone: "working", line: `Claude is on${again}${r.d_progress ? `: ${clip(r.d_progress, 70)}` : ""}${r.d_total ? ` · step ${Math.min((r.d_steps ?? 0) + 1, r.d_total)} of ${r.d_total}` : ""}` } as TaskHand;
      else if (r.d_status === "done" && r.d_back?.stage === "outline" && !isQuestion(r.d_part)) h = { kind: "claude", tone: "ready", line: "Claude stopped at the outline · OK it" } as TaskHand;
      else if (r.d_status === "done" && !isQuestion(r.d_part) && heldUntil(r.d_back)) h = { kind: "claude", tone: "done", line: `Claude finished · I'll bring it ${morningWords(heldUntil(r.d_back)!)}` } as TaskHand;
      else if (r.d_status === "done") h = { kind: "claude", tone: "ready", line: `Claude's draft is ready · read it${saved}` } as TaskHand;
      else if (r.d_status === "accepted" || r.d_status === "edited") h = { kind: "claude", tone: "done", line: `Done with Claude${saved}` } as TaskHand;
      else if (r.d_status === "failed") h = { kind: "claude", tone: "failed", line: "Claude couldn't finish this one · see why" } as TaskHand;
    }
    if (!h && r.h_state && r.h_name) {
      const who = r.h_name.split(/\s+/)[0];
      if (r.h_state === "asked") h = { kind: "person", tone: "asked", line: `${who} asked you something` } as TaskHand;
      else if (r.h_state === "looks_done") h = { kind: "person", tone: "ready", line: `${who} says it's done · check it` } as TaskHand;
      else if (r.h_state === "quiet") h = { kind: "person", tone: "quiet", line: `Nothing from ${who} yet · nudge?` } as TaskHand;
      else h = { kind: "person", tone: "waiting", line: `With ${who}${r.h_sent ? ` since ${hm(r.h_sent)}` : ""}${r.h_signal ? ` · ${clip(r.h_signal, 50)}` : " · no reply yet"}` } as TaskHand;
    }
    if (!h) continue;
    const full: TaskHand = { ...h, key: taskKeyOf({ id: r.task.id ?? null, title: r.task.title, source: r.task.source }), loop_id: r.loop_id, dispatch_id: r.d_id, result_title: r.d_title ?? r.d_plan_title, round: r.d_round ?? 1, title: r.task.title };
    if (r.task.id) out[`id:${r.task.id}`] = full;
    out[`t:${r.task.title.trim().toLowerCase()}`] = full;
  }
  return out;
}

/**
 * Handed to a person and nothing for you to do yet (sent, or quiet while Brief Me nudges): it isn't yours to work on,
 * so it leaves your to-do lists. It comes back when they ask you something or say it's done.
 */
export const withSomeoneElse = (h: TaskHand | null | undefined) => h?.kind === "person" && (h.tone === "waiting" || h.tone === "quiet");

/** Look up a task's hand-off from what a list row knows (its key like task:<id>, and its title). */
export function handFor(hands: Record<string, TaskHand> | null | undefined, key: string | null | undefined, title: string | null | undefined): TaskHand | null {
  if (!hands) return null;
  const id = key?.startsWith("task:") ? key.slice(5) : null;
  return (id ? hands[`id:${id}`] : null) ?? (title ? hands[`t:${title.trim().toLowerCase()}`] : null) ?? null;
}

// ---------- attaching the result back to the task ----------

/** Claude finished a task's hand-off: queue the result to be attached to the task in its tool. */
export async function queueAttach(dispatchId: string) {
  const db = sql();
  await db`
    update dispatches d set plan = coalesce(d.plan, '{}'::jsonb) || jsonb_build_object('attached', 'pending', 'task', l.context->'task')
    from loops l where d.id = ${dispatchId} and d.user_id = ${USER_ID} and l.id = d.loop_id and l.context ? 'task'
      and coalesce((l.context->>'from_task')::boolean, false) and not coalesce((l.context->'task'->>'typed')::boolean, false)
      and coalesce(d.plan->>'attached', '') <> 'done' and coalesce(d.plan->'back'->>'stage', 'full') <> 'outline'`.catch(() => null);
}

export type PendingAttach = { source: string; id: string | null; title: string; url: string | null; action: "attach"; dispatch_id: string; comment: string };

/** What the check-in has to attach to tasks: one comment per finished hand-off. */
export async function pendingAttaches(): Promise<PendingAttach[]> {
  const rows = await sql()<{ id: string; task: { source?: string; id?: string | null; title?: string; url?: string | null }; result: string | null; result_url: string | null; result_title: string | null; result_body: string | null }[]>`
    select id, plan->'task' as task, result, result_url, result_title, result_body from dispatches
    where user_id = ${USER_ID} and plan ? 'task' and coalesce(plan->>'attached', 'pending') = 'pending' and coalesce(plan->'back'->>'stage', 'full') <> 'outline' and status in ('done','accepted','edited') and finished_at > now() - interval '14 days'`.catch(() => []);
  return rows.filter((r) => r.task?.title).map((r) => ({
    source: (r.task.source ?? "task").toLowerCase(), id: r.task.id ?? null, title: r.task.title!, url: r.task.url ?? null, action: "attach" as const, dispatch_id: r.id,
    comment: [
      `Claude drafted this for you${r.result_title ? `: ${r.result_title}` : ""}.`,
      r.result ?? null,
      r.result_url ? `Link: ${r.result_url}` : null,
      r.result_body ? `\n${clip(r.result_body, 6000)}` : null,
    ].filter(Boolean).join("\n"),
  }));
}

/** The check-in attached (or couldn't attach) a result to its task. */
export async function attachWritten(dispatchId: string, ok: boolean, error?: string | null) {
  const db = sql();
  const patch = ok ? { attached: "done", attached_at: new Date().toISOString(), attach_error: null } : { attach_error: (error ?? "failed").slice(0, 200) };
  const [d] = await db<{ id: string }[]>`update dispatches set plan = coalesce(plan, '{}'::jsonb) || ${db.json(patch)} where id = ${dispatchId} and user_id = ${USER_ID} returning id`;
  return { ok: !!d };
}
