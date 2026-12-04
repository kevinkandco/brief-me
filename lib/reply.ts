import Anthropic from "@anthropic-ai/sdk";
import { sql, USER_ID } from "./db";
import { getItem } from "./triage";
import { gmailConnected, replyRecipient, sendDraft, upsertReplyDraft } from "./gmail";

/**
 * Replies for any item, drafted on demand. Brief Me never sends: a saved reply is flagged
 * draft_save=pending and the next check-in puts it in Gmail or Slack drafts in the right thread.
 */

import { getVercelOidcToken } from "@vercel/oidc";

/**
 * Instant drafts need a way to reach Claude from the app. On Vercel that is always true:
 * AI Gateway accepts the deployment's own OIDC token, so no key has to be added.
 * A direct ANTHROPIC_API_KEY or an AI_GATEWAY_API_KEY wins when one is set.
 */
export const canWriteNow = () => !!(process.env.ANTHROPIC_API_KEY || process.env.AI_GATEWAY_API_KEY || process.env.VERCEL);

// Best first. Vercel's free AI Gateway tier refuses some models with a 403, so fall through
// to the next one; once Gateway credit is added the best model is used with no code change.
const GATEWAY_MODELS = (process.env.REPLY_MODELS ?? "anthropic/claude-opus-5.5,anthropic/claude-sonnet-5.5,anthropic/claude-haiku-5.5").split(",");

type Params = Omit<Anthropic.MessageCreateParamsNonStreaming, "model">;

async function ask(params: Params, only?: string) {
  if (process.env.ANTHROPIC_API_KEY) {
    const model = "claude-opus-5-5";
    return { model, msg: await new Anthropic().messages.create({ ...params, model }) };
  }
  const apiKey = process.env.AI_GATEWAY_API_KEY || (await getVercelOidcToken());
  const client = new Anthropic({ apiKey, baseURL: "https://ai-gateway.vercel.sh" });
  let last: unknown;
  for (const model of only ? [only] : GATEWAY_MODELS) {
    try {
      return { model, msg: await client.messages.create({ ...params, model }) };
    } catch (e) {
      last = e;
      if ((e as { status?: number })?.status !== 403) throw e;
    }
  }
  throw last;
}

export async function saveReply(loopId: string, text: string): Promise<{ ok: boolean; placed?: boolean; url?: string }> {
  const body = text.trim();
  if (!body) return { ok: false };
  const db = sql();
  const [row] = await db<{ dedupe_key: string; source: string | null; context: Record<string, unknown> | null }[]>`
    update loops set draft_text = ${body},
      context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_save: "pending", draft_saved_at: new Date().toISOString() })}
    where id = ${loopId} and user_id = ${USER_ID} returning dedupe_key, source, context`;
  // With Gmail connected, the draft lands in Gmail right now; otherwise the next check-in places it.
  const thread = row?.dedupe_key?.startsWith("gmail:") ? row.dedupe_key.slice(6) : null;
  if (thread && (await gmailConnected())) {
    try {
      const d = await upsertReplyDraft(thread, body, (row.context?.gmail_draft_id as string | undefined) ?? null);
      await db`update loops set draft_url = ${d.url},
        context = (coalesce(context, '{}'::jsonb) - 'draft_request') || ${db.json({ draft_save: "done", gmail_draft_id: d.draftId })}
        where id = ${loopId} and user_id = ${USER_ID}`;
      return { ok: true, placed: true, url: d.url };
    } catch (e) {
      console.error("gmail draft", (e as Error).message);
    }
  }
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

  const { msg } = await ask({
    max_tokens: 1200,
    system:
      "You draft replies for Kevin, a founder, in his voice: short, warm, direct, no filler. " +
      "For email, end with the signature his lessons below say to use for this kind of contact; for Slack, no signature. " +
      "Write only the reply body, ready to paste. For Slack, one to three sentences and no greeting line. " +
      "If you don't know a fact, leave a [bracketed blank] instead of inventing it. Never promise things he hasn't agreed to." +
      (voice.length ? `\n\nHow Kevin likes to sound:\n- ${voice.map((v) => v.rule).join("\n- ")}` : ""),
    messages: [{ role: "user", content: `Draft Kevin's reply.\n\n${facts}` }],
  });
  if (msg.stop_reason === "refusal") return { ok: false, error: "Claude wouldn't draft this one" };
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  if (!text) return { ok: false, error: "Empty draft" };
  // Written now, so the check-in doesn't need to write it again.
  await sql()`update loops set context = coalesce(context, '{}'::jsonb) - 'draft_request' where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true, text };
}

/** Tiny round trip to prove the app can reach Claude (used by /api/claude-check). */
export async function pingClaude(only?: string) {
  const { model, msg: m } = await ask({ max_tokens: 8, messages: [{ role: "user", content: "Reply with just: ok" }] }, only);
  return { model, text: m.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim() };
}

/** Can this item be sent from the app? Gmail items only, once Gmail is connected. Returns the recipient to confirm. */
export async function sendTarget(loopId: string): Promise<{ ok: boolean; to?: string; error?: string }> {
  const [row] = await sql()<{ dedupe_key: string }[]>`select dedupe_key from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!row?.dedupe_key?.startsWith("gmail:")) return { ok: false, error: "Only email replies can be sent from here" };
  if (!(await gmailConnected())) return { ok: false, error: "Connect Gmail in Settings first" };
  const to = await replyRecipient(row.dedupe_key.slice(6)).catch(() => null);
  return to ? { ok: true, to } : { ok: false, error: "Couldn't find who to reply to" };
}

/**
 * Send Kevin's reply. Called only after he taps Send and then confirms the recipient.
 * Puts the exact text in the thread's draft first, then sends that draft, then records it.
 */
export async function sendReply(loopId: string, text: string, confirmedTo: string): Promise<{ ok: boolean; error?: string }> {
  const body = text.trim();
  if (!body) return { ok: false, error: "Nothing to send" };
  const db = sql();
  const [row] = await db<{ dedupe_key: string; title: string; context: Record<string, unknown> | null }[]>`
    select dedupe_key, title, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!row?.dedupe_key?.startsWith("gmail:")) return { ok: false, error: "Only email replies can be sent from here" };
  const thread = row.dedupe_key.slice(6);
  const d = await upsertReplyDraft(thread, body, (row.context?.gmail_draft_id as string | undefined) ?? null);
  // The recipient must still be the one Kevin confirmed; otherwise leave it as a draft.
  if (d.to.trim() !== confirmedTo.trim()) {
    await db`update loops set draft_text = ${body}, draft_url = ${d.url},
      context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_save: "done", gmail_draft_id: d.draftId })} where id = ${loopId}`;
    return { ok: false, error: `The recipient changed to ${d.to}. Saved as a draft instead; check it in Gmail.` };
  }
  await sendDraft(d.draftId);
  await db`update loops set draft_text = ${body}, draft_url = null, kind = 'they_owe', status = 'waiting', snooze_until = null,
    context = (coalesce(context, '{}'::jsonb) - 'gmail_draft_id' - 'draft_request') || ${db.json({ draft_save: "sent", sent_at: new Date().toISOString(), sent_to: d.to })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  await db`insert into actions (user_id, loop_id, action, via, note, snapshot)
           values (${USER_ID}, ${loopId}, 'waiting', 'app', ${`Sent reply from Brief Me to ${d.to}`}, ${db.json({ title: row.title, sent_to: d.to })})`.catch(() => null);
  await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`Sent your reply to ${d.to}: ${row.title}`}, ${loopId}, 'gmail')`;
  return { ok: true };
}
