import Anthropic from "@anthropic-ai/sdk";
import { sql, USER_ID } from "./db";
import { getItem } from "./triage";

/**
 * Replies for any item, drafted on demand. Brief Me never sends: a saved reply is flagged
 * draft_save=pending and the next check-in puts it in Gmail or Slack drafts in the right thread.
 */

export const canWriteNow = () => !!process.env.ANTHROPIC_API_KEY;

export async function saveReply(loopId: string, text: string) {
  const body = text.trim();
  if (!body) return { ok: false };
  const db = sql();
  await db`update loops set draft_text = ${body},
    context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_save: "pending", draft_saved_at: new Date().toISOString() })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true };
}

/** Ask the next check-in to write the reply (used when there's no API key for an instant draft). */
export async function queueReply(loopId: string) {
  const db = sql();
  await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_request: "pending" })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true };
}

/** Write a reply now with Claude, from what Brief Me knows about the item and Kevin's voice lessons. */
export async function writeReply(loopId: string): Promise<{ ok: boolean; text?: string; error?: string }> {
  if (!canWriteNow()) return { ok: false, error: "no key" };
  const item = await getItem(loopId);
  if (!item) return { ok: false, error: "No such item" };
  const voice = await sql()<{ rule: string }[]>`
    select rule from lessons where user_id = ${USER_ID} and active and kind in ('voice','other') order by created_at desc limit 12`;
  const ctx = (item as unknown as { context?: Record<string, unknown> }).context ?? {};
  const facts = [
    `Item: ${item.title}`,
    item.counterparty ? `From / with: ${item.counterparty}` : "",
    item.source ? `Channel: ${item.source === "slack" ? "Slack thread" : item.source === "gmail" ? "Email" : item.source}` : "",
    item.summary ? `What it says: ${item.summary}` : "",
    item.why ? `Why it matters: ${item.why}` : "",
    Object.keys(ctx).length ? `Notes: ${JSON.stringify(ctx)}` : "",
  ].filter(Boolean).join("\n");

  const client = new Anthropic();
  const msg = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 1200,
    system:
      "You draft replies for Kevin, a founder, in his voice: short, warm, direct, no filler, no sign-off flourishes. " +
      "Write only the reply body, ready to paste. For Slack, one to three sentences and no greeting line. " +
      "If you don't know a fact, leave a [bracketed blank] instead of inventing it. Never promise things he hasn't agreed to." +
      (voice.length ? `\n\nHow Kevin likes to sound:\n- ${voice.map((v) => v.rule).join("\n- ")}` : ""),
    messages: [{ role: "user", content: `Draft Kevin's reply.\n\n${facts}` }],
  });
  if (msg.stop_reason === "refusal") return { ok: false, error: "Claude wouldn't draft this one" };
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  return text ? { ok: true, text } : { ok: false, error: "Empty draft" };
}
