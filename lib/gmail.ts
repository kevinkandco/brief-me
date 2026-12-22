import { replyTarget } from "./noreply";
import { sql, USER_ID } from "./db";
import { getIntegration, saveIntegration, type Incoming } from "./realtime";
import { messageText } from "./mailtext";
import { assemble, buildMessage, partsOf, quoteBlock, stripActive, textToHtml, type GPart, type MailFile } from "./mime";

/**
 * Several Gmail accounts can be connected. Each is an integrations row: the first is provider
 * 'google', each extra one 'google:<email>'. A loop's context.account (an email) says which
 * account its thread lives in; no account means the first one.
 */
export type Acct = string;
export const PRIMARY: Acct = "google";

export async function gmailAccounts(): Promise<{ acct: Acct; email: string | null; watchExpires: number | null; canArchive: boolean; canCalendar: boolean; canBlock: boolean }[]> {
  const rows = await sql()<{ provider: string; data: GoogleData }[]>`
    select provider, data from integrations where user_id = ${USER_ID} and (provider = 'google' or provider like 'google:%') order by (provider <> 'google'), provider`;
  return rows.filter((r) => r.data?.refresh_token).map((r) => ({
    acct: r.provider, email: r.data.email ?? null, watchExpires: r.data.watch_expires ?? null,
    canArchive: (r.data.scope ?? "").split(" ").includes(MODIFY),
    canCalendar: /calendar(\.events)?(\.readonly)?\b/.test(r.data.scope ?? ""),
    // Write access, so Block it can put a busy event on this calendar.
    canBlock: (r.data.scope ?? "").split(" ").includes("https://www.googleapis.com/auth/calendar.events"),
  }));
}

/** The account for an email address (from a push or a loop), falling back to the first one. */
export async function acctFor(email?: string | null): Promise<Acct> {
  if (!email) return PRIMARY;
  const all = await gmailAccounts();
  return all.find((a) => a.email?.toLowerCase() === email.toLowerCase())?.acct ?? PRIMARY;
}

export const threadUrl = (threadId: string, email?: string | null) =>
  `https://mail.google.com/mail/${email ? `?authuser=${encodeURIComponent(email)}` : "u/0/"}#all/${threadId}`;

/**
 * Gmail push. Kevin connects once (read + compose scopes), Brief Me calls users.watch so Gmail
 * publishes to a Pub/Sub topic, and Pub/Sub pushes to /api/push/gmail. Watches expire after
 * 7 days, so a daily cron renews them.
 * Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GMAIL_PUBSUB_TOPIC (projects/<id>/topics/<name>).
 */

type GoogleData = { refresh_token?: string; access_token?: string; access_expires?: number; history_id?: string; email?: string; watch_expires?: number; scope?: string; cleared_label?: string };

// The callback registered with Google. Kept on the vercel.app host so moving the app to its own domain
// doesn't need a Google Cloud change; the callback hands the result back to whichever host started it.
const GOOGLE_BASE = process.env.GOOGLE_REDIRECT_BASE ?? "https://brief-me-beige.vercel.app";
export const GOOGLE_REDIRECT = `${GOOGLE_BASE}/api/google/callback`;
// Read to listen; compose to put reply drafts straight into Gmail; modify to archive noise (and undo it).
// Brief Me never deletes, and only sends from Kevin's confirmed tap.
const MODIFY = "https://www.googleapis.com/auth/gmail.modify";
// Calendar (read only) lets the welcome-back brief say where you were and what you had while away.
export const CALENDAR = "https://www.googleapis.com/auth/calendar.events.readonly";
// Calendar events (write) lets "Block it" put a busy Focus or Away event on the calendar, like a timebox.
export const CALENDAR_WRITE = "https://www.googleapis.com/auth/calendar.events";
// Calendar list (read only) lets Settings › Calendars show every calendar on the account, so you can pick which count.
export const CALENDAR_LIST = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
export const GMAIL_SCOPE = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", MODIFY, CALENDAR, CALENDAR_WRITE, CALENDAR_LIST].join(" ");

export function googleAuthUrl(state: string) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: GOOGLE_REDIRECT,
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function exchangeCode(code: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: GOOGLE_REDIRECT, grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`token exchange ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
  const prof = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: `Bearer ${t.access_token}` } }).then((r) => r.json() as Promise<{ emailAddress?: string }>);
  const email = prof.emailAddress ?? null;
  const all = await gmailAccounts();
  const same = all.find((a) => email && a.email?.toLowerCase() === email.toLowerCase());
  const acct: Acct = same?.acct ?? (all.length ? `google:${(email ?? "other").toLowerCase()}` : PRIMARY);
  await saveIntegration(acct, {
    email,
    access_token: t.access_token,
    access_expires: Date.now() + (t.expires_in - 60) * 1000,
    ...(t.scope ? { scope: t.scope } : {}),
    ...(t.refresh_token ? { refresh_token: t.refresh_token } : {}),
  });
  return acct;
}

export async function accessToken(acct: Acct): Promise<string> {
  const g = await getIntegration<GoogleData>(acct);
  if (!g?.refresh_token) throw new Error("Gmail not connected");
  if (g.access_token && g.access_expires && g.access_expires > Date.now()) return g.access_token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: g.refresh_token, grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`refresh ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const t = (await res.json()) as { access_token: string; expires_in: number; scope?: string };
  await saveIntegration(acct, { access_token: t.access_token, access_expires: Date.now() + (t.expires_in - 60) * 1000, ...(t.scope ? { scope: t.scope } : {}) });
  return t.access_token;
}

export async function gmail<T>(acct: Acct, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken(acct)}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`gmail ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

/** Start or renew the Gmail watch. Safe to call repeatedly. */
export async function startWatch(acct: Acct = PRIMARY) {
  const topic = process.env.GMAIL_PUBSUB_TOPIC;
  if (!topic) throw new Error("GMAIL_PUBSUB_TOPIC is not set");
  const prof = await gmail<{ emailAddress: string; historyId: string }>(acct, "profile");
  const w = await gmail<{ historyId: string; expiration: string }>(acct, "watch", {
    method: "POST",
    body: JSON.stringify({ topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "INCLUDE" }),
  });
  const existing = await getIntegration<GoogleData>(acct);
  await saveIntegration(acct, {
    email: prof.emailAddress,
    watch_expires: Number(w.expiration),
    // Keep our cursor if we have one so nothing between renewals is skipped.
    history_id: existing?.history_id ?? w.historyId,
  });
  return { email: prof.emailAddress, expires: new Date(Number(w.expiration)) };
}

type Header = { name: string; value: string };
type Msg = { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: GPart };

const SKIP_LABELS = ["SENT", "DRAFT", "SPAM", "TRASH", "CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS"];

/**
 * Poll every account (called each minute by the database's scheduler, so mail is triaged within
 * about a minute even when Pub/Sub push isn't delivering). The first poll only sets the cursor to now.
 */
export async function pollAll(): Promise<Incoming[]> {
  const out: Incoming[] = [];
  for (const a of await gmailAccounts()) {
    const g = await getIntegration<GoogleData & { polling?: boolean }>(a.acct);
    if (!g?.polling) {
      const prof = await gmail<{ historyId: string }>(a.acct, "profile").catch(() => null);
      if (prof) await saveIntegration(a.acct, { history_id: prof.historyId, polling: true });
      continue;
    }
    out.push(...(await newMessagesSince(a.acct).catch((e) => { console.error("poll", a.acct, (e as Error).message); return [] as Incoming[]; })));
  }
  return out;
}

/** New inbox messages since our stored cursor, then advance the cursor. */
export async function newMessagesSince(acct: Acct, pushedHistoryId?: string): Promise<Incoming[]> {
  const g = await getIntegration<GoogleData>(acct);
  if (!g?.refresh_token) return [];
  const start = g.history_id ?? pushedHistoryId;
  if (!start) return [];
  const ids = new Set<string>();
  let pageToken: string | undefined;
  let latest = start;
  try {
    do {
      const q = new URLSearchParams({ startHistoryId: start, historyTypes: "messageAdded", labelId: "INBOX", ...(pageToken ? { pageToken } : {}) });
      const h = await gmail<{ history?: { messagesAdded?: { message: Msg }[] }[]; historyId: string; nextPageToken?: string }>(acct, `history?${q}`);
      for (const rec of h.history ?? []) for (const a of rec.messagesAdded ?? []) ids.add(a.message.id);
      latest = h.historyId ?? latest;
      pageToken = h.nextPageToken;
    } while (pageToken);
  } catch (e) {
    // A cursor older than about a week is rejected (404). Reset to the pushed one; the hourly sweep covers the gap.
    if (String((e as Error).message).includes(" 404")) {
      await saveIntegration(acct, { history_id: pushedHistoryId ?? null });
      return [];
    }
    throw e;
  }
  await saveIntegration(acct, { history_id: latest });

  const out: Incoming[] = [];
  for (const id of ids) {
    const m = await gmail<Msg>(acct, `messages/${id}?format=full`).catch(() => null);
    if (!m || m.labelIds?.some((l) => SKIP_LABELS.includes(l))) continue;
    const head = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? "";
    const from = head("From");
    if (g.email && from.toLowerCase().includes(g.email.toLowerCase())) continue; // Kevin's own mail
    const p = partsOf(m.payload);
    out.push({
      provider: "gmail",
      msgId: m.id,
      dedupeKey: `gmail:${m.threadId}`,
      from,
      subject: head("Subject"),
      // The snippet is Gmail's own preview, about 200 characters. Anything that judges or answers the email needs body.
      text: m.snippet ?? "",
      body: messageText(p.plain, p.html) || undefined,
      receivedAt: m.internalDate ? Number(m.internalDate) : undefined,
      sourceUrl: threadUrl(m.threadId, acct === PRIMARY ? null : g.email),
      account: acct === PRIMARY ? undefined : g.email ?? undefined,
    });
  }
  return out;
}

// ---------- drafts, and sending only when Kevin confirms in the app ----------

export async function gmailConnected() {
  const all = await gmailAccounts().catch(() => []);
  return all.length ? { email: all[0].email, watchExpires: all[0].watchExpires, accounts: all } : null;
}

type FullHeaders = { id: string; threadId: string; labelIds?: string[]; payload?: { headers?: Header[] } };

function b64url(s: string) {
  return Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Split an address header on commas that aren't inside quotes or angle brackets.
function addrs(h: string) {
  const out: string[] = []; let cur = "", q = false, ang = false;
  for (const ch of h) {
    if (ch === '"') q = !q; else if (ch === "<") ang = true; else if (ch === ">") ang = false;
    if (ch === "," && !q && !ang) { if (cur.trim()) out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const bare = (a: string) => (a.match(/<([^>]+)>/)?.[1] ?? a).trim().toLowerCase().replace(/^mailto:/, "");
const short = (a: string) => a.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim() || bare(a);

/**
 * Reply-all headers for the latest message someone else sent in this thread. When only Kevin has written,
 * a follow-up goes to the people he wrote to, not back to him.
 */
async function replyHeaders(acct: Acct, threadId: string) {
  const g = await getIntegration<GoogleData>(acct);
  const me = (g?.email ?? "").toLowerCase();
  const t = await gmail<{ messages: FullHeaders[] }>(
    acct,
    `threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=Reply-To&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`
  );
  const head = (m: FullHeaders, n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? "";
  const real = t.messages.filter((m) => !m.labelIds?.includes("DRAFT"));
  const mine = (m: FullHeaders) => !!m.labelIds?.includes("SENT") || !!(me && head(m, "From").toLowerCase().includes(me));
  const theirs = real.filter((m) => !mine(m));
  const last = theirs[theirs.length - 1] ?? real[real.length - 1];
  if (!last) throw new Error("no message to reply to");
  const wroteTo = mine(last) ? addrs(head(last, "To")).filter((a) => bare(a) && bare(a) !== me) : [];
  // A no-reply address is swapped for the real one the email gives, or left empty for Kevin to fill (lib/noreply.ts).
  const person = (a: string) => ({ name: short(a) === bare(a) ? null : short(a), address: bare(a), as: a });
  const target = wroteTo.length || mine(last) ? null : await replyTarget({
    from: addrs(head(last, "From")).map(person), replyTo: addrs(head(last, "Reply-To")).map(person),
    body: async () => (await fullMessage(acct, last.id)).html, own: [me],
  });
  const toList = target
    ? target.to.map((p) => (p as { as?: string }).as ?? (p.name ? `${p.name.replace(/[<>",]/g, "")} <${p.address}>` : p.address!))
    : wroteTo.length ? wroteTo : addrs(head(last, "Reply-To") || head(last, "From"));
  const seen = new Set([me, ...toList.map(bare)]);
  const ccList = [...addrs(head(last, "To")), ...addrs(head(last, "Cc"))].filter((a) => {
    const b = bare(a); if (!b || seen.has(b)) return false; seen.add(b); return true;
  });
  const subject = head(last, "Subject");
  const msgId = head(last, "Message-ID");
  const refs = [head(last, "References"), msgId].filter(Boolean).join(" ");
  // What the confirm step shows, and what the send checks against.
  const replyOnly = toList.join(", ");
  const replyAll = `${replyOnly}${ccList.length ? ` (cc ${ccList.map(short).join(", ")})` : ""}`;
  return { g, toList, ccList, subject, msgId, refs, replyOnly, replyAll, ccNames: ccList.map(short), lastId: last.id, me, noReply: target?.noReply ?? null };
}

export { replyHeaders, addrs, bare, short };

/** One message in full: who, when, its text and HTML, and its files. */
export async function fullMessage(acct: Acct, id: string) {
  const m = await gmail<{ id: string; threadId: string; labelIds?: string[]; internalDate?: string; payload?: GPart }>(acct, `messages/${id}?format=full`);
  const head = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? null;
  const p = partsOf(m.payload);
  return {
    id: m.id, threadId: m.threadId, from: head("from") ?? "", to: head("to"), cc: head("cc"), subject: head("subject") ?? "",
    date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
    html: stripActive(p.html), text: p.plain, files: p.files, mine: !!m.labelIds?.includes("SENT"),
  };
}

export type SendAs = { email: string; name: string; signature: string; isDefault: boolean };
const sendAsCache = new Map<Acct, { at: number; list: SendAs[] }>();
/**
 * The addresses an account can send as, each with its Gmail signature (users.settings.sendAs works with
 * the read scope every account already has, so no reconnect). Cached a few minutes per server instance.
 */
export async function sendAsList(acct: Acct): Promise<SendAs[]> {
  const c = sendAsCache.get(acct);
  if (c && Date.now() - c.at < 5 * 60_000) return c.list;
  const r = await gmail<{ sendAs?: { sendAsEmail: string; displayName?: string; signature?: string; isDefault?: boolean; isPrimary?: boolean; verificationStatus?: string }[] }>(acct, "settings/sendAs");
  const list = (r.sendAs ?? [])
    .filter((x) => x.isPrimary || x.verificationStatus === "accepted")
    .map((x) => ({ email: x.sendAsEmail, name: x.displayName ?? "", signature: x.signature ?? "", isDefault: !!x.isDefault }));
  sendAsCache.set(acct, { at: Date.now(), list });
  return list;
}

/** Save a draft from a raw message. Big ones (files) go through Gmail's upload endpoint. */
export async function putDraft(acct: Acct, raw: string, threadId: string | null, draftId: string | null) {
  type D = { id: string; message: { id: string; threadId?: string } };
  const meta = { message: { ...(threadId ? { threadId } : {}) } };
  if (raw.length < 4_000_000) {
    const payload = JSON.stringify({ ...(draftId ? { id: draftId } : {}), message: { raw: b64url(raw), ...(threadId ? { threadId } : {}) } });
    if (draftId) { const d = await gmail<D>(acct, `drafts/${draftId}`, { method: "PUT", body: payload }).catch(() => null); if (d) return d; }
    return gmail<D>(acct, "drafts", { method: "POST", body: payload });
  }
  const b = `bm_up_${Date.now().toString(36)}`;
  const body = [`--${b}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(meta), `--${b}`, "Content-Type: message/rfc822", "", raw, `--${b}--`, ""].join("\r\n");
  const send = async (method: string, path: string) => {
    const res = await fetch(`https://gmail.googleapis.com/upload/gmail/v1/users/me/${path}?uploadType=multipart`, {
      method, headers: { Authorization: `Bearer ${await accessToken(acct)}`, "Content-Type": `multipart/related; boundary=${b}` }, body,
    });
    if (!res.ok) throw new Error(`gmail upload ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<D>;
  };
  if (draftId) { const d = await send("PUT", `drafts/${draftId}`).catch(() => null); if (d) return d; }
  return send("POST", "drafts");
}

export const draftsUrl = (acct: Acct, email: string | null | undefined, msgId: string) =>
  `https://mail.google.com/mail/${acct === PRIMARY ? "u/0/" : `?authuser=${encodeURIComponent(email ?? "")}`}#drafts?compose=${msgId}`;

/**
 * Put a reply-all in Gmail drafts, threaded under the latest message someone else sent.
 * Reuses the Brief Me draft for this thread, or any draft already sitting in the thread, so there's never a duplicate. Never sends.
 */
export async function upsertReplyDraft(threadId: string, body: string, existingDraftId?: string | null, account?: string | null, all = true) {
  const acct = await acctFor(account);
  const h = await replyHeaders(acct, threadId);
  const { g, toList, subject, msgId, refs } = h;
  const ccList = all ? h.ccList : [];
  const shown = all ? h.replyAll : h.replyOnly;
  // A real email, not a text blob (Dec 11): HTML, the Gmail signature of the address it goes from, and
  // the message being answered quoted below, the way Gmail itself writes a reply.
  const me = (await sendAsList(acct).catch(() => [] as SendAs[])).find((x) => x.isDefault) ?? null;
  const q = await fullMessage(acct, h.lastId).catch(() => null);
  const html = assemble(textToHtml(body), me?.signature || null, q ? quoteBlock({ from: q.from, date: q.date, html: q.html, text: q.text }) : null);
  const raw = buildMessage({
    to: toList, cc: ccList, subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    inReplyTo: msgId || null, references: refs || null, html,
  });
  let draftId = existingDraftId ?? null;
  if (!draftId) {
    const list = await gmail<{ drafts?: { id: string; message: { threadId: string } }[] }>(acct, "drafts?maxResults=100").catch(() => ({ drafts: [] }));
    draftId = list.drafts?.find((x) => x.message?.threadId === threadId)?.id ?? null;
  }
  const d = await putDraft(acct, raw, threadId, draftId);
  return { draftId: d.id, url: `https://mail.google.com/mail/${acct === PRIMARY ? "u/0/" : `?authuser=${encodeURIComponent(g?.email ?? "")}`}#drafts?compose=${d.message.id}`, to: shown };
}

/** Who a reply in this thread would go to, so the app can show it before Kevin confirms. */
export async function replyRecipient(threadId: string, account?: string | null) {
  const h = await replyHeaders(await acctFor(account), threadId);
  return { to: h.replyOnly, toAll: h.replyAll, cc: h.ccNames, noReply: h.noReply };
}

/** Send a Brief Me draft. Only ever called from Kevin's explicit, confirmed tap in the app. */
export async function sendDraft(draftId: string, account?: string | null) {
  return gmail<{ id: string; threadId: string }>(await acctFor(account), "drafts/send", { method: "POST", body: JSON.stringify({ id: draftId }) });
}

// ---------- inbox cleanup: archive + label, always reversible ----------

export const CLEARED_LABEL = "Brief Me/Cleared";

/** Can Brief Me archive in this account? Accounts connected before cleanup only have read + compose. */
export async function canArchive(account?: string | null) {
  const acct = await acctFor(account);
  return (await gmailAccounts()).find((a) => a.acct === acct)?.canArchive ?? false;
}

/** The id of the "Brief Me/Cleared" label, created the first time it's needed. */
async function clearedLabel(acct: Acct): Promise<string> {
  const g = await getIntegration<GoogleData>(acct);
  if (g?.cleared_label) return g.cleared_label;
  const list = await gmail<{ labels?: { id: string; name: string }[] }>(acct, "labels");
  let id = list.labels?.find((l) => l.name === CLEARED_LABEL)?.id;
  if (!id) {
    const made = await gmail<{ id: string }>(acct, "labels", {
      method: "POST",
      body: JSON.stringify({ name: CLEARED_LABEL, labelListVisibility: "labelShow", messageListVisibility: "show" }),
    });
    id = made.id;
  }
  await saveIntegration(acct, { cleared_label: id });
  return id;
}

/** Take a thread out of the inbox and label it Brief Me/Cleared. Nothing is deleted or marked read. */
export async function archiveThread(threadId: string, account?: string | null) {
  const acct = await acctFor(account);
  const label = await clearedLabel(acct);
  await gmail(acct, `threads/${threadId}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: [label], removeLabelIds: ["INBOX"] }) });
}

/** Undo: put the thread back in the inbox and drop the Brief Me label. */
export async function unarchiveThread(threadId: string, account?: string | null) {
  const acct = await acctFor(account);
  const label = await clearedLabel(acct);
  await gmail(acct, `threads/${threadId}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: ["INBOX"], removeLabelIds: [label] }) });
}

/** Mark a thread read. Comes back with the messages that were unread, so Undo only changes those. */
export async function markThreadRead(threadId: string, account?: string | null): Promise<string[]> {
  const acct = await acctFor(account);
  const t = await gmail<{ messages?: { id: string; labelIds?: string[] }[] }>(acct, `threads/${encodeURIComponent(threadId)}?format=minimal`);
  const ids = (t.messages ?? []).filter((m) => m.labelIds?.includes("UNREAD")).map((m) => m.id);
  if (ids.length) await gmail(acct, `threads/${encodeURIComponent(threadId)}/modify`, { method: "POST", body: JSON.stringify({ removeLabelIds: ["UNREAD"] }) });
  return ids;
}

/** Undo of markThreadRead. */
export async function markMessagesUnread(ids: string[], account?: string | null) {
  const acct = await acctFor(account);
  await Promise.all(ids.map((id) => gmail(acct, `messages/${encodeURIComponent(id)}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: ["UNREAD"] }) })));
}

/** A Gmail search link that shows everything Brief Me cleared in an account. */
export const clearedSearchUrl = (email?: string | null) =>
  `https://mail.google.com/mail/${email ? `?authuser=${encodeURIComponent(email)}` : "u/0/"}#search/${encodeURIComponent('label:"brief-me-cleared"')}`;
