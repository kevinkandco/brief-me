import { sql, USER_ID } from "./db";

/**
 * One conversation, two reporters. A thread that works on Kevin's Mac is heard twice: by the Mac's hooks
 * ('claude-local:', instant and certain) and by the conversation itself through report_work ('claude-report:', only
 * when Claude remembers). The same question then shows up as two items, and answering it clears at most one
 * (Kevin, Jan 1: "never seems to know when I've already handled something").
 *
 * So the pair becomes one item. The Mac row stays, because its hooks hear him answer, and takes the thread's link. The
 * report row steps back (status 'dropped' with context.twin = the Mac row's id) and its later reports move the Mac row.
 */
const WINDOW_MS = 5 * 60_000;
const STOP = new Set("the a an and or of for to in on is it as i you me my should say whether if this that be with do does want can claude answer code now".split(" "));
const words = (s: string) => new Set(s.toLowerCase().replace(/https?:\/\/\S+/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)));
/** Links to one particular thing. A bare home page says nothing about which question it is. */
const links = (s: string) => new Set((s.match(/https?:\/\/[^\s)\]>"']+/g) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")).filter((u) => /^https?:\/\/[^/]+\/.{6,}/.test(u)));

export type Asked = { needs: string; text: string; at: string; place: string };

/** Pure: are these the same question, put to Kevin twice? Wrong pairs hide a real question, so it takes time, place and words. */
export function sameQuestion(a: Asked, b: Asked): boolean {
  const gap = Math.abs(Date.parse(a.at) - Date.parse(b.at));
  if (!(gap <= WINDOW_MS)) return false;
  const pa = words(a.place), pb = words(b.place);
  if (pa.size && pb.size && ![...pa].some((w) => pb.has(w))) return false;
  const wa = words(a.needs), wb = words(b.needs);
  const shared = [...wa].filter((w) => wb.has(w)).length;
  const lb = links(b.text);
  const link = [...links(a.text)].some((u) => lb.has(u));
  return (shared >= 3 && shared / Math.min(wa.size, wb.size) >= 0.6) || (link && shared >= 2);
}

type Row = { id: string; dedupe_key: string; counterparty: string | null; source_url: string | null; context: { needs?: string; change_at?: string; ask?: { text?: string } | null; place?: string | null; cwd?: string | null } | null };
const asked = (r: Row): Asked => ({
  needs: r.context?.needs ?? "", text: r.context?.ask?.text ?? "", at: r.context?.change_at ?? "",
  place: r.dedupe_key.startsWith("claude-local:") ? `${(r.context?.cwd ?? "").replace(/^\/Users\/[^/]+/, "")} ${(r.counterparty ?? "").replace(/^Claude: |\(Mac\)$/g, "")}` : r.context?.place ?? "",
});

/** A question just landed on this row. If its twin is open too, fold the two into the Mac row. */
export async function pairQuestion(loopId: string): Promise<string | null> {
  const db = sql();
  const open = await db<Row[]>`
    select id, dedupe_key, counterparty, source_url, context from loops
    where user_id = ${USER_ID} and status = 'open' and kind = 'you_owe' and (dedupe_key like 'claude-local:%' or dedupe_key like 'claude-report:%')
      and (id = ${loopId} or last_seen_at > now() - interval '10 minutes')`;
  const me = open.find((r) => r.id === loopId);
  if (!me) return null;
  const mine = me.dedupe_key.startsWith("claude-local:");
  const hits = open.filter((r) => r.id !== me.id && r.dedupe_key.startsWith("claude-local:") !== mine && sameQuestion(asked(me), asked(r)));
  if (hits.length !== 1) return null; // none, or too close to call: two rows beat a hidden question
  const [mac, rep] = mine ? [me, hits[0]] : [hits[0], me];
  await db`update loops set source_url = coalesce(source_url, ${rep.source_url}) where id = ${mac.id}`;
  await db`update loops set status = 'dropped', closed_at = null, closed_reason = null,
    context = coalesce(context, '{}'::jsonb) || ${db.json({ twin: mac.id })} where id = ${rep.id} and status = 'open'`;
  return mac.id;
}

/** The thread reported again. Whatever it says now, the question it asked before this is answered. */
export async function moveTwin(macId: string, status: "working" | "needs_you" | "done", did: string): Promise<void> {
  const db = sql();
  const now = new Date().toISOString();
  // A question the Mac asked a moment ago is a new one, not the one this report is past.
  const before = new Date(Date.now() - (status === "needs_you" ? WINDOW_MS : 15_000)).toISOString();
  const ctx = { needs: "", mac_ask: null, change_at: now, ...(status === "done" ? { change: "Claude finished" } : { next: "Claude is working on it", change: "You answered Claude" }), ...(did ? { did } : {}) };
  await db`update loops set kind = 'they_owe', status = ${status === "working" ? "waiting" : "closed"}, snooze_until = null,
      closed_reason = ${status === "working" ? null : "finished"}, closed_at = ${status === "working" ? null : now},
      title = coalesce(context->>'work', title), draft_text = null, last_seen_at = now(),
      context = coalesce(context, '{}'::jsonb) || ${db.json(ctx as never)}
    where id = ${macId} and user_id = ${USER_ID} and status in ('open','snoozed') and kind = 'you_owe'
      and (context->>'change_at')::timestamptz < ${before}`;
}
