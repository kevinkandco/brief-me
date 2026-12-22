import { activeMode, getProfile, sql, USER_ID } from "./db";
import { getIntegration, saveIntegration, type Incoming, type Verdict } from "./realtime";
import { senderName } from "./otp";
import { moveLine, proposeMove, type MeetMove } from "./meetmove";

/**
 * Replies in a conversation you're in (Paper "Live replies + move a meeting", Pa1R, Dec 15).
 *
 * Rule 1: one conversation, one item. A Slack DM has no threads, so each message used to start its own item and
 *   the one Kevin answered stayed on "Waiting". Now a DM message from the same person within a day joins the
 *   open item, and a new message on a waiting item brings it back to Needs you (lib/realtime.ts).
 * Rule 2: break through to where you are, not to your phone. For 20 minutes after Kevin replies from Brief Me
 *   he's mid-conversation. Their answer shows live in the open panel, or as a quiet corner card on any other
 *   page (app/livereplies.tsx). With Brief Me closed, a banner goes out only when Brief Me can take the next
 *   step (a meeting to move). In Focus or Away it waits. None of this uses the alert cooldown, and it never repeats.
 */

export const WARM_MIN = 20;
/** How recently the app must have been on screen to count as "you're in Brief Me". */
const PRESENT_MS = 90_000;

/** For a DM message with no thread: the open item in the same DM from the last day, so it joins that one. */
export async function dmConversationKey(channel: string, fallback: string): Promise<string> {
  const [r] = await sql()<{ dedupe_key: string }[]>`
    select dedupe_key from loops where user_id = ${USER_ID} and source = 'slack' and dedupe_key like ${`slack:${channel}:%`}
      and status in ('open', 'waiting', 'snoozed') and last_seen_at > now() - interval '1 day'
    order by last_seen_at desc limit 1`.catch(() => []);
  return r?.dedupe_key ?? fallback;
}

/** The item for this conversation, if Kevin replied to it from Brief Me in the last 20 minutes. */
export async function warmLoop(dedupeKey: string): Promise<{ id: string } | null> {
  const [r] = await sql()<{ id: string }[]>`
    select id from loops where user_id = ${USER_ID} and dedupe_key = ${dedupeKey}
      and (context->>'sent_at')::timestamptz > now() - make_interval(mins => ${WARM_MIN})
    limit 1`.catch(() => []);
  return r ?? null;
}

/** The conversation as plain lines for the move check: the Slack thread when it can be read, else what we have. */
async function convoText(loopId: string, item: Incoming): Promise<string> {
  if (item.provider === "slack") {
    try {
      const { loadSlackThread } = await import("./slackread");
      const t = await loadSlackThread(loopId);
      if (t.ok && t.msgs.length) {
        return t.msgs.slice(-10).map((m) => `${m.mine ? "Kevin" : m.name} (${new Date(Number(m.ts) * 1000).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })}): ${m.html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim()}`).join("\n");
      }
    } catch { /* fall through */ }
  }
  const [row] = await sql()<{ draft_text: string | null; context: { sent_at?: string } | null }[]>`select draft_text, context from loops where id = ${loopId}`.catch(() => []);
  const mine = row?.context?.sent_at && row.draft_text ? `Kevin: ${row.draft_text}\n` : "";
  return `${mine}${senderName(item.from)}: ${item.subject ? `[${item.subject}] ` : ""}${item.body ?? item.text}`;
}

/** Worth a look for a meeting move: a conversation Kevin is in, or anything the sorter called scheduling. */
export function mightMove(warm: boolean, v: Verdict | null) {
  return warm || v?.category === "scheduling";
}

/** Read the conversation and save a move proposal on the item if one was settled. Never changes the calendar. */
export async function checkMove(loopId: string, item: Incoming): Promise<MeetMove | null> {
  try { return await proposeMove(loopId, await convoText(loopId, item)); } catch (e) { console.error("checkMove", (e as Error).message); return null; }
}

/** The app says it's on screen (called by the live-replies poll). */
export async function markPresent() {
  await saveIntegration("app_presence", { at: Date.now() }).catch(() => null);
}
async function present() {
  const p = await getIntegration<{ at?: number }>("app_presence").catch(() => null);
  return !!p?.at && Date.now() - p.at < PRESENT_MS;
}

/**
 * Their answer arrived inside the warm window: mark it on the item (the app shows it live), then decide how far
 * it goes. In Focus or Away it waits. With the app open, the app shows it. Otherwise one banner, only when
 * there's a next step Brief Me can take.
 */
export async function liveReply(loopId: string, item: Incoming, move: MeetMove | null) {
  const db = sql();
  const p = await getProfile();
  const held = !!(p.mode && activeMode(p));
  const live = { at: new Date().toISOString(), from: senderName(item.from).replace(/\s*\((DM|mention)\)$/, ""), text: item.text.replace(/\s+/g, " ").slice(0, 240), held };
  await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ live_reply: live } as never)} where id = ${loopId}`;
  if (held || !move || move.done || !move.free) return;
  if (await present()) return;
  const first = live.from.split(/\s+/)[0];
  const said = item.text.replace(/\s+/g, " ").trim();
  const body = `${first}: "${said.length > 70 ? said.slice(0, 70) + "…" : said}" ${moveLine(move)}`;
  const base = process.env.PUBLIC_BASE_URL ?? "https://brief-me-beige.vercel.app";
  const { pushToPhone } = await import("./notify");
  const sent = await pushToPhone("Brief Me", body, `${base}/needs?open=${loopId}`, `live:${loopId}`).catch(() => 0);
  await db`update loops set context = jsonb_set(context, '{live_reply,pushed}', ${db.json(sent > 0)}) where id = ${loopId}`.catch(() => null);
}

/** For the app's poll: answers that came in live since `since`, and whether Kevin is heads-down. */
export async function liveSince(since: number) {
  await markPresent();
  const p = await getProfile();
  const held = !!(p.mode && activeMode(p));
  const rows = await sql()<{ id: string; title: string; counterparty: string | null; context: { live_reply?: { at: string; from: string; text: string }; move?: MeetMove } | null }[]>`
    select id, title, counterparty, context from loops where user_id = ${USER_ID} and status = 'open'
      and (context->'live_reply'->>'at')::timestamptz > ${new Date(Math.max(since, Date.now() - 30 * 60_000))}
    order by (context->'live_reply'->>'at')::timestamptz desc limit 5`.catch(() => []);
  return {
    held,
    items: rows.map((r) => {
      const m = r.context?.move && !r.context.move.done && !r.context.move.dismissed && r.context.move.free ? r.context.move : null;
      return { id: r.id, title: r.title, from: r.context?.live_reply?.from ?? r.counterparty ?? "They", text: r.context?.live_reply?.text ?? "", at: r.context?.live_reply?.at ?? "", move: m ? moveLine(m) : null };
    }),
  };
}
