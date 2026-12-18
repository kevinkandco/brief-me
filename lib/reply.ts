import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { sql, USER_ID } from "./db";
import { waitingTitle } from "./waiting";
import { getItem } from "./triage";
import { gmailConnected, replyRecipient, sendDraft, upsertReplyDraft } from "./gmail";
import { commentTarget, isTool, postComment, TOOL_NAME, toolReady, type Tool } from "./comments";
import { answerMac, macAskLive, type MacAsk } from "./claudeanswer";
import { postSlackReply } from "./slackpost";
import { draftContext } from "./draftctx";
import { type Blank, draftPrompt, readDraft, type Used } from "./draftnote";
import { learnLater } from "./draftlearn";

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

export async function ask(params: Params, only?: string) {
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

/** For small writing jobs a person is waiting on (a few steps, a few suggested replies): a quick model, not Opus. */
export async function askFast(params: Params) {
  if (process.env.ANTHROPIC_API_KEY) {
    const model = "claude-haiku-5-5";
    return { model, msg: await new Anthropic().messages.create({ ...params, model }) };
  }
  try { return await ask(params, "anthropic/claude-haiku-5.5"); } catch { return ask(params); }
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
      const d = await upsertReplyDraft(thread, body, (row.context?.gmail_draft_id as string | undefined) ?? null, (row.context?.account as string | undefined) ?? null);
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
export async function queueReply(loopId: string, note?: string | null) {
  const db = sql();
  await db`update loops set context = (coalesce(context, '{}'::jsonb) - 'draft_note') || ${db.json({ draft_request: "pending", ...(note?.trim() ? { draft_note: note.trim().slice(0, 4000) } : {}) })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true };
}

/** A short follow-up for something Kevin is waiting on. Drafted only; he saves or copies it himself. */
export async function writeNudge(loopId: string): Promise<{ ok: boolean; text?: string; error?: string }> {
  if (!canWriteNow()) return { ok: false, error: "no key" };
  const item = await getItem(loopId);
  if (!item) return { ok: false, error: "No such item" };
  const voice = await sql()<{ rule: string }[]>`
    select rule from lessons where user_id = ${USER_ID} and active and kind in ('voice','other') order by created_at desc limit 12`;
  const days = Math.max(1, Math.round((Date.now() - new Date(item.first_seen_at).getTime()) / 86_400_000));
  const facts = [
    `Waiting on: ${item.title}`,
    item.counterparty ? `From: ${item.counterparty}` : "",
    item.source ? `Channel: ${item.source === "slack" ? "Slack thread" : item.source === "gmail" ? "Email" : item.source}` : "",
    item.summary ? `Context: ${item.summary}` : "",
    `Waiting for about ${days} ${days === 1 ? "day" : "days"}.`,
  ].filter(Boolean).join("\n");
  const { msg } = await ask({
    max_tokens: 400,
    system: "You draft a short, friendly follow-up for Kevin, a founder, to someone he's waiting on. One or two sentences, warm and direct, no guilt, " +
      "no greeting line for Slack. Write only the body. If a fact is missing, leave a [bracketed blank]." +
      (voice.length ? `\n\nHow Kevin likes to sound:\n- ${voice.map((v) => v.rule).join("\n- ")}` : ""),
    messages: [{ role: "user", content: `Draft the nudge.\n\n${facts}` }],
  });
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  return text ? { ok: true, text } : { ok: false, error: "Empty draft" };
}

/** What Kevin gave it to work from: his rough note, the draft he has now, and who it goes to on screen. */
export type DraftAsk = { note?: string | null; previous?: string | null; to?: string[] };
export type Written = { ok: true; text: string; used: Used[]; blanks: Blank[] } | { ok: false; error: string };

/**
 * Write a reply now with Claude. With a note ("tell Steve yes, but after the 20th") it says what the note says,
 * written out the way Kevin would, from the whole thread, past messages with this person, who they are to him,
 * and his calendar when dates come up (Paper "Draft from a note", Pb1W). Nothing is ever sent from here.
 */
export async function writeReply(loopId: string, inp: DraftAsk = {}): Promise<Written> {
  if (!canWriteNow()) return { ok: false, error: "no key" };
  const item = await getItem(loopId);
  if (!item) return { ok: false, error: "No such item" };
  const note = inp.note?.trim().slice(0, 4000) || null;
  const previous = inp.previous?.trim().slice(0, 12_000) || null;
  const [voice, ctx] = await Promise.all([
    sql()<{ rule: string }[]>`
      select rule from lessons where user_id = ${USER_ID} and active and kind in ('voice','other') order by created_at desc limit 12`,
    item.source === "claude" || item.source === "codex" ? null : draftContext(loopId, note, inp.to ?? []),
  ]);
  // What the app keeps on the item for itself says nothing about the conversation.
  const notes = Object.fromEntries(Object.entries((item as unknown as { context?: Record<string, unknown> }).context ?? {})
    .filter(([k]) => !/^(ai_draft|draft_|send_claim|gmail_draft_id|slack_post|comment_post|session_reply|mac_ask_token)/.test(k)));
  const facts = [
    `Item: ${item.title}`,
    item.counterparty ? `From / with: ${item.counterparty}` : "",
    item.source ? `Channel: ${item.source === "slack" ? "Slack" : item.source === "gmail" || item.source === "missive" ? "Email" : item.source}` : "",
    item.summary ? `What it says: ${item.summary}` : "",
    item.why ? `Why it matters: ${item.why}` : "",
    Object.keys(notes).length ? `Notes: ${JSON.stringify(notes)}` : "",
  ].filter(Boolean).join("\n");

  const { system, user } = draftPrompt({ agent: !ctx, facts, ctx, voice: voice.map((v) => v.rule), note, previous });
  const { msg } = await ask({ max_tokens: 8000, system, messages: [{ role: "user", content: user }] });
  if (msg.stop_reason === "refusal") return { ok: false, error: "Claude wouldn't draft this one" };
  if (msg.stop_reason === "max_tokens") return { ok: false, error: "Draft was cut off" };
  const d = readDraft(msg.content.map((b) => (b.type === "text" ? b.text : "")).join(""), ctx);
  if (!d.text) return { ok: false, error: "Empty draft" };
  // Written now, so the check-in doesn't need to write it again. Kept as written, so his edits can teach it.
  const db = sql();
  await db`update loops set context = (coalesce(context, '{}'::jsonb) - 'draft_request' - 'draft_note') || ${db.json({ ai_draft: d.text.slice(0, 8000) })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true, ...d };
}

/** Tiny round trip to prove the app can reach Claude (used by /api/claude-check). */
export async function pingClaude(only?: string) {
  const { model, msg: m } = await ask({ max_tokens: 8, messages: [{ role: "user", content: "Reply with just: ok" }] }, only);
  return { model, text: m.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim() };
}

type Target = { ok: boolean; to?: string; toAll?: string; cc?: string[]; channel?: "gmail" | "claude" | "slack" | Tool; later?: boolean; error?: string };

/**
 * What a send would do for this item, so the app can show it before Kevin confirms.
 * Gmail: reply in the thread (needs Gmail connected). Notion: comment on the page, now with
 * NOTION_TOKEN, otherwise at the next check-in through Kevin's Notion connector.
 */
export async function sendTarget(loopId: string): Promise<Target> {
  const [row] = await sql()<{ dedupe_key: string; source: string | null; source_url: string | null; counterparty: string | null; context: Record<string, unknown> | null }[]>`
    select dedupe_key, source, source_url, counterparty, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!row) return { ok: false, error: "No such item" };
  if (row.source === "claude" && row.dedupe_key?.startsWith("claude-local:")) {
    if (!macAskLive(row.context?.mac_ask as MacAsk | undefined)) return { ok: false, error: "Answer this one on your Mac" };
    return { ok: true, channel: "claude", to: "a reply to Claude Code on your Mac" };
  }
  if (row.source === "claude" && row.dedupe_key?.startsWith("claude:")) {
    const name = row.counterparty?.replace(/^Claude: /, "") ?? "that session";
    return { ok: true, channel: "claude", later: true, to: `a reply to Claude in "${name}"` };
  }
  if (row.source === "slack" && row.dedupe_key?.startsWith("slack:")) {
    const dm = row.dedupe_key.split(":")[1]?.startsWith("D");
    const to = dm ? `a reply in your Slack DM${row.counterparty ? ` with ${row.counterparty.replace(/\s*\((DM|mention)\)$/, "")}` : ""}` : `a reply in the Slack thread${row.counterparty ? ` with ${row.counterparty.replace(/\s*\((DM|mention)\)$/, "")}` : ""}`;
    return { ok: true, channel: "slack", later: !process.env.SLACK_USER_TOKEN, to };
  }
  if (isTool(row.source)) {
    const tool = row.source;
    const who = row.counterparty ? `${row.counterparty}'s comment` : "the comment";
    const now = toolReady(tool) && !!commentTarget(tool, row);
    return { ok: true, channel: tool, later: !now, to: `a reply to ${who} in ${TOOL_NAME[tool]}` };
  }
  if (!row.dedupe_key?.startsWith("gmail:")) return { ok: false, error: "This one can't be sent from here yet" };
  if (!(await gmailConnected())) return { ok: false, error: "Connect Gmail in Settings first" };
  const r = await replyRecipient(row.dedupe_key.slice(6), (row.context?.account as string | undefined) ?? null).catch(() => null);
  return r ? { ok: true, channel: "gmail", to: r.to, toAll: r.toAll, cc: r.cc } : { ok: false, error: "Couldn't find who to reply to" };
}

/** Work tools: post the confirmed reply now with the tool's token, or hand it to the next check-in. */
async function postToTool(tool: Tool, loopId: string, body: string): Promise<{ ok: boolean; later?: boolean; error?: string }> {
  const db = sql();
  const [row] = await db<{ dedupe_key: string; source_url: string | null; title: string; context: Record<string, unknown> | null }[]>`
    select dedupe_key, source_url, title, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!row) return { ok: false, error: "No such item" };
  const target = commentTarget(tool, row);
  if (toolReady(tool) && target) {
    const extra = await postComment(tool, target, body, row);
    await db`update loops set draft_text = ${body}, kind = 'they_owe', status = 'waiting', snooze_until = null,
      context = (coalesce(context, '{}'::jsonb) - 'comment_post' - 'comment_post_error' - 'draft_request') || ${db.json({ draft_save: "sent", sent_at: new Date().toISOString(), ...extra } as Record<string, string>)}
      where id = ${loopId} and user_id = ${USER_ID}`;
    await db`insert into actions (user_id, loop_id, action, via, note, snapshot)
             values (${USER_ID}, ${loopId}, 'waiting', 'app', ${`Posted reply in ${TOOL_NAME[tool]} from Brief Me`}, ${db.json({ title: row.title, tool })})`.catch(() => null);
    await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`Posted your ${TOOL_NAME[tool]} reply: ${row.title}`}, ${loopId}, ${tool})`;
    return { ok: true };
  }
  // Confirmed by Kevin; the check-in posts exactly this text with his connector for that tool.
  await db`update loops set draft_text = ${body},
    context = (coalesce(context, '{}'::jsonb) - 'draft_request' - 'comment_post_error') || ${db.json({ comment_post: "pending", comment_confirmed_at: new Date().toISOString() })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true, later: true };
}

/**
 * Send Kevin's reply. Called only after he taps Send and then confirms the target on screen.
 * Gmail: the exact text goes into the thread's draft, then that draft is sent. Notion, Linear, Asana, GitHub: see postToTool.
 */
/** Kevin's part is done once he confirms: the item leaves Needs you and waits on the other side. */
async function movedToWaiting(loopId: string, title: string, note: string, person?: string | null) {
  const db = sql();
  if (person) {
    // A person now owes the reply: say that, not Kevin's old to-do.
    await db`update loops set kind = 'they_owe', status = 'waiting', snooze_until = null,
      title = ${waitingTitle(title, person)},
      context = coalesce(context, '{}'::jsonb) || ${db.json({ sent_at: new Date().toISOString(), your_part: title })}
      where id = ${loopId} and user_id = ${USER_ID}`;
  } else {
    await db`update loops set kind = 'they_owe', status = 'waiting', snooze_until = null where id = ${loopId} and user_id = ${USER_ID}`;
  }
  await db`insert into actions (user_id, loop_id, action, via, note, snapshot)
           values (${USER_ID}, ${loopId}, 'waiting', 'app', ${note}, ${db.json({ title })})`.catch(() => null);
}

export async function sendReply(loopId: string, text: string, confirmedTo: string, all = true, opts: { broadcast?: boolean } = {}): Promise<{ ok: boolean; later?: boolean; error?: string; url?: string }> {
  const body = text.trim();
  if (!body) return { ok: false, error: "Nothing to send" };
  const db = sql();
  const [row] = await db<{ dedupe_key: string; source: string | null; title: string; counterparty: string | null; context: Record<string, unknown> | null }[]>`
    select dedupe_key, source, title, counterparty, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (row && isTool(row.source)) return postToTool(row.source, loopId, body);
  if (row?.source === "slack" && row.dedupe_key?.startsWith("slack:")) {
    // Post it now as Kevin with the app's Slack token. Only a ts back from Slack counts as posted.
    const hash = createHash("sha1").update(body).digest("hex").slice(0, 16);
    const [claim] = await db<{ id: string }[]>`
      update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ send_claim: hash, send_claim_at: new Date().toISOString() })}
      where id = ${loopId} and user_id = ${USER_ID}
        and not (coalesce(context->>'send_claim', '') = ${hash} and (context->>'send_claim_at')::timestamptz > now() - interval '10 minutes')
      returning id`;
    if (!claim) return { ok: false, error: "Already trying to post this one. Give it a moment." };
    const p = await postSlackReply(row.dedupe_key, body, !!opts.broadcast);
    if (p.ok) {
      await db`update loops set draft_text = ${body},
        context = (coalesce(context, '{}'::jsonb) - 'draft_request' - 'slack_post' - 'slack_post_error' - 'send_claim' - 'send_claim_at')
          || ${db.json({ draft_save: "sent", slack_ts: p.ts, ...(p.permalink ? { slack_permalink: p.permalink } : {}) })}
        where id = ${loopId} and user_id = ${USER_ID}`;
      await movedToWaiting(loopId, row.title, "Posted your reply in Slack", row.counterparty);
      await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`Posted your Slack reply: ${row.title}`}, ${loopId}, 'slack')`;
      learnLater(loopId, body);
      return { ok: true, url: p.permalink ?? undefined };
    }
    await db`update loops set context = context - 'send_claim' - 'send_claim_at' where id = ${loopId} and user_id = ${USER_ID}`.catch(() => null);
    if (!p.handOff) return { ok: false, error: `Not posted. ${p.error}.` };
    // The app couldn't post it; the check-in tries with Kevin's Slack connector. It stays in Needs you,
    // marked "not posted yet", until the check-in says it's really in Slack.
    await db`update loops set draft_text = ${body},
      context = (coalesce(context, '{}'::jsonb) - 'draft_request' - 'slack_post_error') || ${db.json({ slack_post: "pending", slack_post_confirmed_at: new Date().toISOString(), slack_direct_error: p.error })}
      where id = ${loopId} and user_id = ${USER_ID}`;
    return { ok: true, later: true };
  }
  if (row?.source === "claude" && row.dedupe_key?.startsWith("claude-local:")) {
    // Claude Code on the Mac is holding for him right now; the hook hands this over within seconds.
    const r = await answerMac(loopId, "reply", body);
    if (!r.ok) return r;
    await db`update loops set draft_text = ${body} where id = ${loopId} and user_id = ${USER_ID}`;
    return { ok: true };
  }
  if (row?.source === "claude" && row.dedupe_key?.startsWith("claude:")) {
    // Kevin confirmed; the check-in delivers exactly this text to that Claude session as his message.
    await db`update loops set draft_text = ${body},
      context = (coalesce(context, '{}'::jsonb) - 'draft_request' - 'session_reply_error') || ${db.json({ session_reply: "pending", session_reply_confirmed_at: new Date().toISOString() })}
      where id = ${loopId} and user_id = ${USER_ID}`;
    // Not "sent" yet: the check-in delivers it and only then moves the item to waiting.
    return { ok: true, later: true };
  }
  if (!row?.dedupe_key?.startsWith("gmail:")) return { ok: false, error: "This one can't be sent from here yet" };
  // One send per tap, whatever the screen does. Claim the send atomically: a second call with the same
  // text within 10 minutes (a double tap, a replayed render, a retry) is told it already went, and never
  // sends again. On Dec 9 one tap sent the same reply to Ashutosh 18 times in 23 seconds.
  const hash = createHash("sha1").update(body).digest("hex").slice(0, 16);
  const [claim] = await db<{ id: string }[]>`
    update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ send_claim: hash, send_claim_at: new Date().toISOString() })}
    where id = ${loopId} and user_id = ${USER_ID}
      and not (coalesce(context->>'send_claim', '') = ${hash} and (context->>'send_claim_at')::timestamptz > now() - interval '10 minutes')
      and not (coalesce(context->>'draft_save', '') = 'sent' and draft_text = ${body} and (context->>'sent_at')::timestamptz > now() - interval '1 day')
    returning id`;
  if (!claim) return { ok: true };
  const unclaim = () => db`update loops set context = context - 'send_claim' - 'send_claim_at' where id = ${loopId} and user_id = ${USER_ID}`.catch(() => null);
  const thread = row.dedupe_key.slice(6);
  let went = false;
  try {
  const d = await upsertReplyDraft(thread, body, (row.context?.gmail_draft_id as string | undefined) ?? null, (row.context?.account as string | undefined) ?? null, all);
  // The recipient must still be the one Kevin confirmed; otherwise leave it as a draft.
  if (d.to.trim() !== confirmedTo.trim()) {
    await db`update loops set draft_text = ${body}, draft_url = ${d.url},
      context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_save: "done", gmail_draft_id: d.draftId })} where id = ${loopId}`;
    await unclaim();
    return { ok: false, error: `The recipient changed to ${d.to}. Saved as a draft instead; check it in Gmail.` };
  }
  await sendDraft(d.draftId, (row.context?.account as string | undefined) ?? null);
  went = true;
  // Now it's on them: the title says so ("Hear back from Ashutosh: ..."), and keeps his part for the record.
  const yourPart = (row.context?.your_part as string | undefined) ?? row.title;
  await db`update loops set draft_text = ${body}, draft_url = null, kind = 'they_owe', status = 'waiting', snooze_until = null,
    title = ${waitingTitle(yourPart, row.counterparty)},
    context = (coalesce(context, '{}'::jsonb) - 'gmail_draft_id' - 'draft_request') || ${db.json({ draft_save: "sent", sent_at: new Date().toISOString(), sent_to: d.to, your_part: yourPart })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  await db`insert into actions (user_id, loop_id, action, via, note, snapshot)
           values (${USER_ID}, ${loopId}, 'waiting', 'app', ${`Sent reply from Brief Me to ${d.to}`}, ${db.json({ title: row.title, sent_to: d.to })})`.catch(() => null);
  await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`Sent your reply to ${d.to}: ${row.title}`}, ${loopId}, 'gmail')`;
  learnLater(loopId, body);
  return { ok: true };
  } catch (e) {
    // Nothing went out (or we can't tell): let Kevin try again.
    if (!went) await unclaim();
    throw e;
  }
}
