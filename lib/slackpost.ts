/**
 * Post Kevin's confirmed Slack reply straight from the app, as him, with SLACK_USER_TOKEN
 * (the user token from the Brief Me Slack app, which lives in the workspace whose DMs and
 * mentions reach /api/push/slack). Needs the chat:write user scope.
 *
 * "ok" is only true when Slack answered with the new message's ts, so the app never says
 * "Posted" for something that isn't in Slack. Anything else comes back with a plain reason
 * and whether the check-in should try instead (it posts with Kevin's Slack connector in Claude,
 * which only reaches the workspace that connector is signed in to).
 */
export type SlackPost =
  | { ok: true; ts: string; permalink: string | null }
  | { ok: false; error: string; handOff: boolean };

/** slack:<channel>:<thread_ts> */
export function slackTarget(dedupeKey: string): { channel: string; threadTs: string } | null {
  const m = /^slack:([A-Z0-9]+):([0-9.]+)$/.exec(dedupeKey);
  return m ? { channel: m[1], threadTs: m[2] } : null;
}

const REASON: Record<string, string> = {
  missing_scope: "Brief Me's Slack token can't post yet (it needs the chat:write permission)",
  not_authed: "Brief Me isn't signed in to Slack",
  invalid_auth: "Brief Me's Slack sign-in expired",
  token_revoked: "Brief Me's Slack sign-in was revoked",
  account_inactive: "Brief Me's Slack sign-in was revoked",
  channel_not_found: "Brief Me can't see that Slack conversation",
  not_in_channel: "You're not in that Slack channel",
  is_archived: "That Slack channel is archived",
  msg_too_long: "The reply is too long for Slack",
  ratelimited: "Slack asked us to slow down",
};
// Errors where another route (the check-in's connector) might still get through.
const HAND_OFF = new Set(["no_token", "missing_scope", "not_authed", "invalid_auth", "token_revoked", "account_inactive", "channel_not_found", "network"]);

async function api(token: string, method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  return (await r.json().catch(() => ({ ok: false, error: `http_${r.status}` }))) as { ok: boolean; error?: string; ts?: string; permalink?: string };
}

export async function postSlackReply(dedupeKey: string, text: string, broadcast = false): Promise<SlackPost> {
  const t = slackTarget(dedupeKey);
  if (!t) return { ok: false, error: "Can't tell which Slack conversation this is", handOff: false };
  const token = process.env.SLACK_USER_TOKEN;
  if (!token) return { ok: false, error: "Brief Me has no Slack token", handOff: true };
  // A DM reads like a conversation: answer in the DM itself, like Kevin would. Channels: in the thread.
  const dm = t.channel.startsWith("D");
  let res;
  try {
    res = await api(token, "chat.postMessage", { channel: t.channel, text, ...(dm ? {} : { thread_ts: t.threadTs, ...(broadcast ? { reply_broadcast: true } : {}) }), unfurl_links: false });
  } catch {
    return { ok: false, error: "Couldn't reach Slack", handOff: true };
  }
  if (!res.ok || !res.ts) {
    const code = res.error ?? "unknown";
    return { ok: false, error: REASON[code] ?? `Slack said ${code}`, handOff: HAND_OFF.has(code) };
  }
  const link = await api(token, "chat.getPermalink", { channel: t.channel, message_ts: res.ts }).catch(() => null);
  return { ok: true, ts: res.ts, permalink: link?.ok ? link.permalink ?? null : null };
}
