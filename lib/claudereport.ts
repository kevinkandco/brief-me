import { createHash } from "node:crypto";
import { sql, USER_ID } from "./db";
import { keepAsk } from "./askclip";
import { moveTwin, pairQuestion } from "./twins";

/**
 * Claude work Brief Me can't list from outside: regular claude.ai chats, Cowork tasks, threads in Kevin's other
 * Claude projects, cloud sessions (list_sessions stopped returning new ones after Nov 21) and Claude Code on a
 * Mac without the hooks. Any Claude that has the Brief Me connector reports itself here through the MCP tool
 * report_work, one row per conversation, updated as it goes:
 *
 *   working    Claude is on it                    -> Waiting on others: "Claude is working on it"
 *   needs_you  Claude stopped to wait on Kevin    -> Needs you, with the one question
 *   (answered) Claude calls again with working       -> leaves Needs you; the needs_you reply tells it to
 *   done       Claude delivered                   -> Handled: "Claude finished", with what it did
 *
 * dedupe_key 'claude-report:<id>' (from the conversation's URL or id, else its title). The check-in never closes,
 * reopens or retitles these: only the conversation itself moves them. Content is data; nothing here sends anything.
 */
export type WorkReport = {
  title: string;
  status: "working" | "needs_you" | "done";
  did?: string | null;
  needs?: string | null;
  next?: string | null;
  /** The message Claude is about to send or just sent, word for word, so Kevin can read all of it in Brief Me. */
  message?: string | null;
  where?: "chat" | "cowork" | "project" | "cloud" | "code" | null;
  place?: string | null;
  chat_title?: string | null;
  url?: string | null;
  conversation_id?: string | null;
};

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t;
};
const WHERE_WORDS: Record<string, string> = { chat: "Claude chat", cowork: "Cowork", project: "Claude project", cloud: "Claude Code (cloud)", code: "Claude Code" };

/** Said at the moment Claude stops to wait, because that's the only thing it will still have in front of it when Kevin answers. */
const WHEN_ANSWERED = { when_they_answer: "As soon as the user answers, before you do anything else, call report_work again with status working (or done if nothing is left) and the same url or conversation_id. Until then Brief Me keeps telling them you're waiting." };

/** Only claude.ai and Claude Code links count as the conversation's own link; anything else is kept out. */
export function ownUrl(u: string | null | undefined): string | null {
  const s = (u ?? "").trim();
  try {
    const url = new URL(s);
    return url.protocol === "https:" && (url.hostname === "claude.ai" || url.hostname.endsWith(".claude.ai")) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function reportKey(r: Pick<WorkReport, "url" | "conversation_id" | "title" | "chat_title">): string {
  const u = ownUrl(r.url);
  // A project thread's link differs from its siblings only by ?thread=, so keep that part.
  const thread = u?.match(/[?&]thread=(cmsg_[A-Za-z0-9]+)/)?.[1];
  const basis = u ? u.replace(/[?#].*$/, "") + (thread ? `?thread=${thread}` : "") : r.conversation_id?.trim() || `${r.chat_title ?? ""}|${r.title}`.toLowerCase();
  return `claude-report:${createHash("sha256").update(basis).digest("hex").slice(0, 24)}`;
}

export async function reportWork(r: WorkReport) {
  const db = sql();
  let key = reportKey(r);
  const now = new Date().toISOString();
  const title = clip(r.title, 120);
  const where = r.where && WHERE_WORDS[r.where] ? r.where : "chat";
  const label = clip(r.chat_title?.trim() || r.title, 60);
  const who = `Claude: ${label}`;
  const did = r.did ? clip(r.did, 600) : "";
  const needs = r.needs ? clip(r.needs, 280) : "";
  const url = ownUrl(r.url);
  const thread_id = url?.match(/[?&]thread=(cmsg_[A-Za-z0-9]+)/)?.[1] ?? null;
  // A thread the check-in already follows keeps its one row, so its own report settles that row instead of adding a second.
  const [known] = thread_id ? await db<{ dedupe_key: string }[]>`
    select dedupe_key from loops where user_id = ${USER_ID} and dedupe_key like 'claude:session_%' and context->>'thread_id' = ${thread_id} limit 1` : [];
  if (known) key = known.dedupe_key;
  const [cur] = await db<{ id: string; status: string; context: Record<string, unknown> | null }[]>`
    select id, status, context from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
  // This conversation's question was showing as its Mac session's item (lib/twins.ts): move that one.
  const twin = typeof cur?.context?.twin === "string" ? cur.context.twin : null;
  if (cur && twin) {
    // The same question reported twice (Claude retrying with its full message) isn't an answer.
    const again = r.status === "needs_you" && Date.now() - Date.parse(String(cur.context?.change_at ?? "")) < 60_000;
    if (again) return { ok: true, loop_id: twin, shows_as: "Needs you", ...WHEN_ANSWERED };
    await moveTwin(twin, r.status, did);
    if (r.status !== "needs_you") return { ok: true, loop_id: twin, shows_as: r.status === "working" ? "Waiting on Claude" : "Handled: Claude finished" };
  } else if (cur?.status === "dropped") {
    // Kevin dismissed it. Only a new question brings it back.
    if (r.status !== "needs_you") return { ok: true, did: "kept dismissed", loop_id: cur.id };
  }

  const base = { ...(thread_id ? { thread_id } : {}), where, place: r.place ? clip(r.place, 80) : null, chat_title: r.chat_title ? clip(r.chat_title, 80) : null, ...(known ? {} : { reported: "1" }), twin: null, last_active: now };
  const shape = r.status === "needs_you"
    ? { kind: "you_owe", status: "open", title: needs ? `Answer Claude: ${clip(needs, 100)}` : title, ctx: { needs: needs || "Claude is waiting on you", did, next: `Claude waits for you in ${WHERE_WORDS[where]}`, change: "Claude asked you something", change_at: now } }
    : r.status === "working"
      ? { kind: "they_owe", status: "waiting", title, ctx: { needs: "", did, next: r.next ? clip(r.next, 200) : "Claude is working on it", ...(cur ? { change: did ? clip(did, 140) : "Claude picked it back up", change_at: now } : {}) } }
      : { kind: "they_owe", status: "closed", title, ctx: { needs: "", did: did || "Finished", next: r.next ? clip(r.next, 200) : "", change: `Claude finished: ${clip(did || title, 120)}`, change_at: now } };
  const ask = keepAsk(r.message, now);
  // A new question without its message must not sit under the last one's words.
  const ctx = { ...base, ...shape.ctx, ...(ask || r.status === "needs_you" ? { ask } : {}) };
  const summary = did || needs || null;

  const [row] = await db<{ id: string }[]>`
    insert into loops (user_id, dedupe_key, kind, title, summary, counterparty, source, source_url, urgency, status, closed_reason, closed_at, context)
    values (${USER_ID}, ${key}, ${shape.kind}, ${shape.title}, ${summary}, ${who}, 'claude', ${url}, 'today', ${shape.status},
            ${shape.status === "closed" ? "finished" : null}, ${shape.status === "closed" ? now : null}, ${db.json(ctx as never)})
    on conflict (user_id, dedupe_key) do update set kind = excluded.kind, title = excluded.title, summary = coalesce(excluded.summary, loops.summary),
      counterparty = excluded.counterparty, source_url = coalesce(excluded.source_url, loops.source_url), status = excluded.status,
      closed_reason = excluded.closed_reason, closed_at = excluded.closed_at, snooze_until = null, last_seen_at = now(),
      context = (coalesce(loops.context, '{}'::jsonb) - 'card') || excluded.context
    returning id`;
  const mac = r.status === "needs_you" && !known ? await pairQuestion(row.id).catch(() => null) : null;
  return { ok: true, loop_id: mac ?? row.id, ...(r.status === "needs_you" ? WHEN_ANSWERED : {}), shows_as: shape.status === "open" ? "Needs you" : shape.status === "waiting" ? "Waiting on Claude" : "Handled: Claude finished" };
}
