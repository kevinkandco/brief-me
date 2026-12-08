import { sql, USER_ID } from "@/lib/db";

/**
 * Answering Claude items the way email works: Brief Me drafts a reply when one is needed, or shows
 * Claude's own choices (a decision card's options, Allow once / Deny on the Mac). Nothing goes out
 * until Kevin taps. Brief Me never answers anything by itself.
 *
 *   Project threads and cloud sessions: the confirmed text rides the existing session_reply path, so the
 *   check-in delivers it word for word (message_thread / send_message).
 *   Claude Code on the Mac: while Kevin is away, the PermissionRequest and Stop hooks hold for a few
 *   minutes (see /api/claude-hook). His tap lands in context.mac_answer and the held hook hands it to
 *   Claude Code right away. If he doesn't tap in time, Claude Code asks on the Mac as usual.
 */

/** How long a held Mac hook waits for Kevin. The installed hook timeout is a little longer (295s). */
export const MAC_HOLD_MS = 275_000;

export type MacAsk = { kind: "permission" | "question"; at: string; until: string; what?: string };
export type MacAnswer = { kind: "allow" | "deny" | "reply"; text?: string; at: string };

/** Away mode is on right now (Focus, Offline, Vacation...). Only then does a Mac hook wait for a tap. */
export async function awayLive(): Promise<boolean> {
  const [s] = await sql()<{ live: boolean }[]>`
    select (ended_at is null and (planned_until is null or planned_until > now())) as live
    from away_sessions where user_id = ${USER_ID} order by started_at desc limit 1`.catch(() => [] as { live: boolean }[]);
  return !!s?.live;
}

export const macAskLive = (ask?: MacAsk | null) => !!ask?.until && new Date(ask.until).getTime() > Date.now();

/**
 * Wait for Kevin's tap on a held Mac item. Returns null on timeout, or as soon as he ends away mode
 * (he's back at a screen, so Claude Code should ask him there instead).
 */
export async function waitForMacAnswer(key: string, askedAt: string, ms = MAC_HOLD_MS): Promise<MacAnswer | null> {
  const db = sql();
  const end = Date.now() + ms;
  let tick = 0;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 2000));
    const [row] = await db<{ ans: MacAnswer | null; ask: MacAsk | null }[]>`
      select context->'mac_answer' as ans, context->'mac_ask' as ask from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
    if (!row || row.ask?.at !== askedAt) return null; // superseded by a newer event in that session
    if (row.ans?.at && row.ans.at >= askedAt) return row.ans;
    if (++tick % 5 === 0 && !(await awayLive())) break;
  }
  // Nobody tapped: mark it so the app says "answer it on your Mac" instead of offering buttons that can't land.
  await db`update loops set context = jsonb_set(context, '{mac_ask,until}', to_jsonb(now()::text))
    where user_id = ${USER_ID} and dedupe_key = ${key} and context->'mac_ask'->>'at' = ${askedAt}`;
  return null;
}

/** Kevin tapped Allow once, Deny, or sent a reply for a held Mac item. */
export async function answerMac(loopId: string, kind: MacAnswer["kind"], text?: string): Promise<{ ok: boolean; error?: string }> {
  const db = sql();
  const [row] = await db<{ context: { mac_ask?: MacAsk } | null }[]>`select context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  const ask = row?.context?.mac_ask;
  if (!ask) return { ok: false, error: "This one can only be answered on your Mac" };
  if (!macAskLive(ask)) return { ok: false, error: "Too late from here. Claude Code is asking on your Mac now." };
  if (kind === "reply" && !text?.trim()) return { ok: false, error: "Nothing to send" };
  if (ask.kind === "question" && kind !== "reply") return { ok: false, error: "Claude asked a question. Reply to it." };
  const ans: MacAnswer = { kind, ...(text?.trim() ? { text: text.trim() } : {}), at: new Date().toISOString() };
  await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ mac_answer: ans } as unknown as Record<string, string>)}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true };
}

/**
 * Kevin picked one of a decision card's options in Brief Me. It goes to the thread at the next check-in,
 * in his words, through the same path as any reply he confirms.
 */
export async function chooseCardOption(loopId: string, index: number): Promise<{ ok: boolean; later?: boolean; label?: string; error?: string }> {
  const db = sql();
  const [row] = await db<{ title: string; context: { card?: { question?: string; options?: { label?: string }[] }; where?: string; thread_id?: string } | null }[]>`
    select title, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  const card = row?.context?.card;
  const label = card?.options?.[index]?.label?.trim();
  if (!card?.question || !label) return { ok: false, error: "That choice isn't there anymore" };
  if (!(row!.context?.where === "project" && row!.context?.thread_id)) return { ok: false, error: "Choose this one in Claude" };
  const text = `I choose "${label}" for your question: ${card.question}`;
  const now = new Date().toISOString();
  await db`update loops set draft_text = ${text},
    context = (coalesce(context, '{}'::jsonb) - 'draft_request') || ${db.json({ session_reply: "pending", session_reply_confirmed_at: now, card_choice: label, card_choice_q: card.question })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  await db`insert into actions (user_id, loop_id, action, via, note, snapshot)
           values (${USER_ID}, ${loopId}, 'waiting', 'app', ${`Chose "${label}" in Brief Me`}, ${db.json({ title: row!.title, choice: label })})`.catch(() => null);
  return { ok: true, later: true, label };
}

/** Save a draft on a Claude question so the row shows "Draft reply" like an email does. Never sends. */
export async function draftClaudeReply(loopId: string): Promise<void> {
  const { writeReply } = await import("@/lib/reply"); // lazy: reply.ts imports this file
  const r = await writeReply(loopId).catch(() => null);
  const db = sql();
  if (r?.ok && r.text) {
    await db`update loops set draft_text = ${r.text}, context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_auto: "1" })}
      where id = ${loopId} and user_id = ${USER_ID} and draft_text is null`;
  } else {
    await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_auto: "failed" })} where id = ${loopId} and user_id = ${USER_ID}`;
  }
}

/**
 * Draft replies for open Claude questions that can be answered from Brief Me and have no draft yet:
 * project threads and cloud sessions (not decision cards, which get buttons), and held Mac questions.
 * Runs after a page load, a few at a time, once per item.
 */
export async function draftClaudeQuestions(limit = 3): Promise<number> {
  const rows = await sql()<{ id: string }[]>`
    select id from loops where user_id = ${USER_ID} and source = 'claude' and kind = 'you_owe' and status = 'open'
      and draft_text is null and context->>'draft_auto' is null and context->'card' is null
      and dedupe_key like 'claude:%' and dedupe_key not like 'claude:card:%'
    order by last_seen_at desc nulls last limit ${limit}`.catch(() => [] as { id: string }[]);
  for (const r of rows) await draftClaudeReply(r.id);
  return rows.length;
}
