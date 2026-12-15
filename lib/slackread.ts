import { sql, USER_ID } from "./db";
import { slackTarget } from "./slackpost";

/**
 * Reading a Slack conversation inside the item panel (Paper Pa1G B, Dec 11): the whole thread (or the DM
 * around the message), names, formatting, files and reactions, with SLACK_USER_TOKEN. Needs the user
 * scopes channels/groups/im/mpim:history, users:read, reactions:read/write and files:read.
 */

export const READ_SCOPES = ["channels:history", "groups:history", "im:history", "mpim:history", "users:read", "reactions:read", "reactions:write", "files:read"];

type Api = { ok: boolean; error?: string; [k: string]: unknown };
export async function slackApi<T extends Api>(method: string, params: Record<string, string | number | boolean | undefined>, post = false): Promise<T> {
  const token = process.env.SLACK_USER_TOKEN;
  if (!token) return { ok: false, error: "no_token" } as T;
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
  const r = post
    ? await fetch(`https://slack.com/api/${method}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: qs, cache: "no-store" })
    : await fetch(`https://slack.com/api/${method}?${qs}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  return (await r.json().catch(() => ({ ok: false, error: `http_${r.status}` }))) as T;
}

/** Which of the reading scopes the token is missing (Slack lists granted scopes in a header). */
export async function missingReadScopes(): Promise<string[] | null> {
  const token = process.env.SLACK_USER_TOKEN;
  if (!token) return null;
  const r = await fetch("https://slack.com/api/auth.test", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }).catch(() => null);
  const got = (r?.headers.get("x-oauth-scopes") ?? "").split(",").map((s) => s.trim());
  return READ_SCOPES.filter((s) => !got.includes(s));
}

type SUser = { id: string; name: string; image: string | null };
const users = new Map<string, { at: number; u: SUser }>();
export async function slackUser(id: string): Promise<SUser> {
  const c = users.get(id);
  if (c && Date.now() - c.at < 3600_000) return c.u;
  const j = await slackApi<Api & { user?: { real_name?: string; name?: string; profile?: { display_name?: string; real_name?: string; image_48?: string } } }>("users.info", { user: id }).catch(() => null);
  const p = j?.user?.profile;
  const u = { id, name: (j?.ok && (p?.display_name || p?.real_name || j.user?.real_name || j.user?.name)) || "Someone", image: p?.image_48 ?? null };
  users.set(id, { at: Date.now(), u });
  return u;
}

// A few common emoji by name; anything else stays as :name:.
export const EMOJI: Record<string, string> = {
  white_check_mark: "✅", heavy_check_mark: "✔️", eyes: "👀", "+1": "👍", thumbsup: "👍", "-1": "👎", pray: "🙏", raised_hands: "🙌", tada: "🎉",
  fire: "🔥", heart: "❤️", joy: "😂", smile: "😄", slightly_smiling_face: "🙂", thinking_face: "🤔", rocket: "🚀", clap: "👏", muscle: "💪",
  ok_hand: "👌", wave: "👋", 100: "💯", warning: "⚠️", x: "❌", question: "❓", exclamation: "❗", sweat_smile: "😅", grimacing: "😬",
  sob: "😭", star: "⭐", point_up: "☝️", point_right: "👉", white_circle: "⚪", red_circle: "🔴", large_green_circle: "🟢", hourglass: "⌛",
  memo: "📝", calendar: "📆", moneybag: "💰", chart_with_upwards_trend: "📈", bulb: "💡", speech_balloon: "💬", heart_eyes: "😍", saluting_face: "🫡",
};
const emoji = (n: string) => EMOJI[n.replace(/::skin-tone-\d/, "")] ?? null;

const esc = (s: string) => s.replace(/&(?!(amp|lt|gt|quot);)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Slack mrkdwn as safe HTML: *bold* _italic_ ~strike~ `code` ```blocks```, > quotes, links, @people, #channels, :emoji:. */
export async function mrkdwnToHtml(text: string): Promise<string> {
  // Slack sends &, < and > already escaped; real tags only appear as <...> link/mention tokens.
  const ids = [...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]);
  const names = new Map((await Promise.all([...new Set(ids)].map(async (id) => [id, (await slackUser(id)).name] as const))));
  const blocks: string[] = [];
  let s = text.replace(/```([\s\S]*?)```/g, (_, c: string) => { blocks.push(`<pre>${esc(c.replace(/^\n/, ""))}</pre>`); return `\u0000${blocks.length - 1}\u0000`; });
  const codes: string[] = [];
  s = s.replace(/`([^`\n]+)`/g, (_, c: string) => { codes.push(`<code>${esc(c)}</code>`); return `\u0001${codes.length - 1}\u0001`; });
  // Every <...> token becomes finished HTML behind a placeholder; anything else that looks like a tag is escaped.
  const toks: string[] = [];
  const tok = (h: string) => { toks.push(h); return `\u0002${toks.length - 1}\u0002`; };
  s = s.replace(/<([^<>\n]+)>/g, (all, inner: string) => {
    let m;
    if ((m = /^@([UW][A-Z0-9]+)(?:\|.*)?$/.exec(inner))) return tok(`<b class="sl-at">@${esc(names.get(m[1]) ?? "someone")}</b>`);
    if ((m = /^#[A-Z0-9]+\|(.*)$/.exec(inner))) return tok(`<b class="sl-at">#${esc(m[1])}</b>`);
    if ((m = /^!(here|channel|everyone)\b/.exec(inner))) return tok(`<b class="sl-at">@${m[1]}</b>`);
    if ((m = /^!subteam\^[A-Z0-9]+\|?(.*)$/.exec(inner))) return tok(`<b class="sl-at">${esc(m[1] || "@group")}</b>`);
    if ((m = /^((?:https?:\/\/|mailto:)[^|]+)(?:\|(.+))?$/.exec(inner))) return tok(`<a href="${esc(m[1].replace(/&amp;/g, "&"))}" target="_blank" rel="noreferrer">${esc(m[2] ?? m[1])}</a>`);
    return all;
  }).replace(/</g, "&lt;").replace(/>/g, "&gt;");
  s = s
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?:;])/gm, "$1<b>$2</b>")
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/gm, "$1<i>$2</i>")
    .replace(/(^|[\s(])~([^~\n]+)~(?=$|[\s).,!?:;])/gm, "$1<s>$2</s>")
    .replace(/:([a-z0-9_+\-]+(?:::skin-tone-\d)?):/g, (m, n: string) => emoji(n) ?? m);
  // Quotes and line breaks.
  s = s.split("\n").map((l) => (l.startsWith("&gt; ") || l === "&gt;" ? `<blockquote>${l.replace(/^&gt; ?/, "")}</blockquote>` : l)).join("\n")
    .replace(/<\/blockquote>\n<blockquote>/g, "<br>").replace(/\n/g, "<br>");
  return s.replace(/\u0002(\d+)\u0002/g, (_, i: string) => toks[Number(i)]).replace(/\u0001(\d+)\u0001/g, (_, i: string) => codes[Number(i)]).replace(/\u0000(\d+)\u0000/g, (_, i: string) => blocks[Number(i)]);
}

export type SlackFile = { id: string; name: string; mime: string; size: number; url: string; thumb: string | null };
export type SlackMsg = { ts: string; user: string; name: string; image: string | null; mine: boolean; html: string; files: SlackFile[]; reactions: { name: string; emoji: string | null; count: number; mine: boolean }[]; edited: boolean };
export type SlackThread = { ok: true; channel: string; dm: boolean; channelName: string | null; msgs: SlackMsg[]; more: number; me: string | null; people: { id: string; name: string }[] } | { ok: false; error: string; missing?: string[] };

type RawMsg = { ts: string; user?: string; bot_id?: string; username?: string; text?: string; subtype?: string; edited?: unknown; files?: { id: string; name?: string; title?: string; mimetype?: string; size?: number; thumb_360?: string }[]; reactions?: { name: string; count: number; users?: string[] }[] };

async function loopKey(loopId: string) {
  const [row] = await sql()<{ dedupe_key: string | null }[]>`select dedupe_key from loops where id = ${loopId} and user_id = ${USER_ID}`;
  return row?.dedupe_key ?? null;
}

let meId: string | null = null;
export async function slackMe() {
  if (meId) return meId;
  const j = await slackApi<Api & { user_id?: string }>("auth.test", {});
  meId = process.env.SLACK_USER_ID ?? (j.ok ? j.user_id ?? null : null);
  return meId;
}

/** The thread behind a Slack item: replies in a channel thread, or the last stretch of a DM. */
export async function loadSlackThread(loopId: string): Promise<SlackThread> {
  const key = await loopKey(loopId);
  const t = key ? slackTarget(key) : null;
  if (!t) return { ok: false, error: "Can't tell which Slack conversation this is" };
  if (!process.env.SLACK_USER_TOKEN) return { ok: false, error: "Brief Me has no Slack token" };
  const dm = t.channel.startsWith("D");
  // A DM is one long conversation: show what's around the message (a little before, everything after).
  type Hist = Api & { messages?: RawMsg[]; has_more?: boolean };
  let res = await slackApi<Hist>("conversations.replies", { channel: t.channel, ts: t.threadTs, limit: 60 });
  let raw = res.ok ? res.messages ?? [] : [];
  if (dm && raw.length <= 1) {
    const before = await slackApi<Hist>("conversations.history", { channel: t.channel, latest: t.threadTs, inclusive: true, limit: 6 });
    const after = await slackApi<Hist>("conversations.history", { channel: t.channel, oldest: t.threadTs, limit: 30 });
    res = before.ok ? before : res;
    raw = [...(before.messages ?? []), ...(after.messages ?? [])];
  }
  if (!res.ok) {
    if (res.error === "missing_scope") return { ok: false, error: "Brief Me's Slack token can't read conversations yet.", missing: (await missingReadScopes()) ?? undefined };
    return { ok: false, error: res.error === "channel_not_found" ? "Brief Me can't see this Slack conversation" : `Slack said ${res.error}` };
  }
  const seen = new Set<string>();
  const list = raw.filter((m) => !seen.has(m.ts) && seen.add(m.ts) && (!m.subtype || m.subtype === "thread_broadcast" || m.subtype === "file_share"))
    .sort((a, b) => Number(a.ts) - Number(b.ts));
  const me = await slackMe();
  const shown = list.slice(-40);
  const msgs: SlackMsg[] = await Promise.all(shown.map(async (m) => {
    const u = m.user ? await slackUser(m.user) : { name: m.username ?? "App", image: null };
    return {
      ts: m.ts, user: m.user ?? "", name: m.user && m.user === me ? "You" : u.name, image: u.image, mine: !!me && m.user === me,
      html: await mrkdwnToHtml(m.text ?? ""), edited: !!m.edited,
      files: (m.files ?? []).filter((f) => f.id).map((f) => ({
        id: f.id, name: f.name || f.title || "file", mime: f.mimetype ?? "application/octet-stream", size: f.size ?? 0,
        url: `/api/slack/file?loop=${encodeURIComponent(loopId)}&f=${f.id}`, thumb: f.thumb_360 ? `/api/slack/file?loop=${encodeURIComponent(loopId)}&f=${f.id}&thumb=1` : null,
      })),
      reactions: (m.reactions ?? []).map((r) => ({ name: r.name, emoji: emoji(r.name), count: r.count, mine: !!me && !!r.users?.includes(me) })),
    };
  }));
  let channelName: string | null = null;
  if (!dm) {
    const info = await slackApi<Api & { channel?: { name?: string } }>("conversations.info", { channel: t.channel }).catch(() => null);
    channelName = info?.ok ? info.channel?.name ?? null : null;
  }
  const people = [...new Map(msgs.filter((m) => m.user && !m.mine).map((m) => [m.user, { id: m.user, name: m.name }])).values()];
  return { ok: true, channel: t.channel, dm, channelName, msgs, more: list.length - shown.length, me, people };
}

/** Add or take back a reaction on one message of the item's conversation. */
export async function reactSlack(loopId: string, ts: string, name: string, add: boolean) {
  const key = await loopKey(loopId);
  const t = key ? slackTarget(key) : null;
  if (!t || !/^[0-9.]+$/.test(ts) || !/^[a-z0-9_+\-]+$/.test(name)) return { ok: false, error: "Can't react here" };
  const r = await slackApi<Api>(add ? "reactions.add" : "reactions.remove", { channel: t.channel, timestamp: ts, name }, true);
  if (r.ok || r.error === "already_reacted" || r.error === "no_reaction") return { ok: true };
  return { ok: false, error: r.error === "missing_scope" ? "Brief Me's Slack token can't add reactions yet" : `Slack said ${r.error}` };
}

/** People to @mention: the thread's people first, then anyone in the workspace whose name matches. */
export async function searchSlackPeople(q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  type L = Api & { members?: { id: string; deleted?: boolean; is_bot?: boolean; real_name?: string; name?: string; profile?: { display_name?: string; real_name?: string } }[]; response_metadata?: { next_cursor?: string } };
  const out: { id: string; name: string }[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 3 && out.length < 8; page++) {
    const r = await slackApi<L>("users.list", { limit: 500, cursor });
    if (!r.ok) break;
    for (const m of r.members ?? []) {
      if (m.deleted || m.is_bot) continue;
      const n = m.profile?.display_name || m.profile?.real_name || m.real_name || m.name || "";
      if ([n, m.real_name ?? "", m.name ?? ""].some((x) => x.toLowerCase().includes(needle))) out.push({ id: m.id, name: n });
    }
    cursor = r.response_metadata?.next_cursor || undefined;
    if (!cursor) break;
  }
  return out.slice(0, 8);
}
