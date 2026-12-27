import { sql, USER_ID } from "./db";
import { endingQuestion, settleHeld, type HookEvent } from "./claudehook";
import type { MacAnswer, MacAsk } from "./claudeanswer";

/**
 * Claude Code on the Mac, while Kevin is out (Paper Pa1E C).
 *
 * 1. Keep going. When Claude would stop on a question and Kevin has left (lib/leave.ts keepGoingNow), the Stop hook
 *    tells Claude he left and what it may do on its own, and Claude carries on. Kevin approved this on Dec 11
 *    ("Yes, build all of it"). It never answers Claude's question for him: it only says he's away and sets the
 *    limits. At most twice per session per stretch away, and never for scheduled runs.
 * 2. Late replies. A background Stop hook on the Mac (~/.briefme/claude-wait.sh, asyncRewake) asks here every
 *    20 seconds whether Kevin replied in Brief Me. When he has, it wakes the idle session with his words.
 */

const KEEP_GOING = (until: string | null, since: string | null) =>
  `Brief Me: Kevin stepped away${since ? ` at ${since}` : ""}${until ? ` and is out until about ${until}` : ""}. He hasn't answered your question, and Brief Me doesn't answer for him. ` +
  `Finish what he asked without him wherever you can: work in this folder, run tests, commit to a branch. ` +
  `Don't push, merge, deploy, send messages, buy anything or delete anything outside your own new work. ` +
  `If a choice is easy to undo, take the safer option and list it in your summary for him. ` +
  `If the rest truly needs him, stop and put your question in one line with the option you'd pick. He'll answer through Brief Me when he's back.`;

/** Stop hook, newer Mac hooks only: tell Claude Kevin left, or null to let it stop as usual. */
export async function keepGoingNote(e: HookEvent): Promise<string | null> {
  if (e.hook_event_name !== "Stop" || e.stop_hook_active) return null;
  const sid = e.session_id?.trim();
  if (!sid || !e.last_assistant_message || !endingQuestion(e.last_assistant_message)) return null;
  const { keepGoingNow } = await import("./leave");
  const k = await keepGoingNow();
  if (!k.on) return null;
  const db = sql();
  const key = `claude-local:${sid}`;
  const [l] = await db<{ id: string; context: { auto?: string; nudges?: string[] } | null }[]>`
    select id, context from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
  if (l?.context?.auto === "1" || (!l && (await (await import("./sched")).schedSession(sid)))) return null;
  // Twice per stretch away, so a session that keeps asking ends up waiting for Kevin rather than looping.
  const [s] = await db<{ started_at: Date }[]>`select started_at from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1`;
  const recent = (l?.context?.nudges ?? []).filter((t) => s && new Date(t) >= new Date(s.started_at));
  if (recent.length >= 2) return null;
  if (l) {
    await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ nudges: [...recent, new Date().toISOString()], next: "Claude keeps going while you're out", change: "You were away, so Claude kept going on its own", change_at: new Date().toISOString() } as never)}
      where id = ${l.id}`;
  }
  await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${"You were away, so Claude Code kept going within the limits"}, ${l?.id ?? null}, 'claude')`.catch(() => null);
  return KEEP_GOING(k.until, k.since);
}

/** The Mac's background waiter asks: did Kevin reply? */
export async function waitPoll(sessionId: string): Promise<{ answer?: string; wait?: boolean; done?: boolean }> {
  const sid = sessionId.trim();
  if (!/^[\w-]{6,80}$/.test(sid)) return { done: true };
  const db = sql();
  const key = `claude-local:${sid}`;
  const [row] = await db<{ id: string; ask: (MacAsk & { late?: boolean }) | null; ans: MacAnswer | null }[]>`
    select id, context->'mac_ask' as ask, context->'mac_answer' as ans from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
  // No open question (Kevin typed at the Mac, or the turn ended without one): nothing to wait for.
  if (!row?.ask || row.ask.kind !== "question") return { done: true };
  if (row.ans?.at && row.ans.at >= row.ask.at && row.ans.text?.trim()) {
    await settleHeld({ key, at: row.ask.at, kind: "question", loopId: row.id }, { kind: "reply", text: row.ans.text });
    return { answer: row.ans.text.trim() };
  }
  // Still waiting: keep the reply box live in Brief Me for another two minutes.
  await db`update loops set context = jsonb_set(context, '{mac_ask,until}', to_jsonb((now() + interval '2 minutes')::text))
    where id = ${row.id} and context->'mac_ask'->>'at' = ${row.ask.at}`;
  return { wait: true };
}

/** Is Claude Code working on the Mac right now? The Mac app keeps the Mac awake while it is. */
export async function macClaudeWorking(): Promise<boolean> {
  const [r] = await sql()<{ n: number }[]>`
    select count(*)::int as n from loops where user_id = ${USER_ID} and source in ('claude','codex') and status = 'waiting'
      and context->>'where' = 'mac' and (context->>'last_active')::timestamptz > now() - interval '45 minutes'`.catch(() => [{ n: 0 }]);
  if (r?.n) return true;
  const { allTasks } = await import("./sched");
  return (await allTasks()).some((t) => t.where === "mac" && t.runs.some((x) => x.state === "running" && Date.now() - Date.parse(x.at) < 45 * 60_000));
}
