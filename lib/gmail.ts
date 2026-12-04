import { getIntegration, saveIntegration, type Incoming } from "./realtime";

/**
 * Gmail push. Kevin connects once (read-only scope), Brief Me calls users.watch so Gmail
 * publishes to a Pub/Sub topic, and Pub/Sub pushes to /api/push/gmail. Watches expire after
 * 7 days, so a daily cron renews them.
 * Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GMAIL_PUBSUB_TOPIC (projects/<id>/topics/<name>).
 */

type GoogleData = { refresh_token?: string; access_token?: string; access_expires?: number; history_id?: string; email?: string; watch_expires?: number };

const BASE = process.env.PUBLIC_BASE_URL ?? "https://brief-me-beige.vercel.app";
export const GOOGLE_REDIRECT = `${BASE}/api/google/callback`;
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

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
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  await saveIntegration("google", {
    access_token: t.access_token,
    access_expires: Date.now() + (t.expires_in - 60) * 1000,
    ...(t.refresh_token ? { refresh_token: t.refresh_token } : {}),
  });
}

async function accessToken(): Promise<string> {
  const g = await getIntegration<GoogleData>("google");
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
  const t = (await res.json()) as { access_token: string; expires_in: number };
  await saveIntegration("google", { access_token: t.access_token, access_expires: Date.now() + (t.expires_in - 60) * 1000 });
  return t.access_token;
}

async function gmail<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`gmail ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

/** Start or renew the Gmail watch. Safe to call repeatedly. */
export async function startWatch() {
  const topic = process.env.GMAIL_PUBSUB_TOPIC;
  if (!topic) throw new Error("GMAIL_PUBSUB_TOPIC is not set");
  const prof = await gmail<{ emailAddress: string; historyId: string }>("profile");
  const w = await gmail<{ historyId: string; expiration: string }>("watch", {
    method: "POST",
    body: JSON.stringify({ topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "INCLUDE" }),
  });
  const existing = await getIntegration<GoogleData>("google");
  await saveIntegration("google", {
    email: prof.emailAddress,
    watch_expires: Number(w.expiration),
    // Keep our cursor if we have one so nothing between renewals is skipped.
    history_id: existing?.history_id ?? w.historyId,
  });
  return { email: prof.emailAddress, expires: new Date(Number(w.expiration)) };
}

type Header = { name: string; value: string };
type Msg = { id: string; threadId: string; labelIds?: string[]; snippet?: string; payload?: { headers?: Header[] } };

const SKIP_LABELS = ["SENT", "DRAFT", "SPAM", "TRASH", "CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS"];

/** New inbox messages since our stored cursor, then advance the cursor. */
export async function newMessagesSince(pushedHistoryId?: string): Promise<Incoming[]> {
  const g = await getIntegration<GoogleData>("google");
  if (!g?.refresh_token) return [];
  const start = g.history_id ?? pushedHistoryId;
  if (!start) return [];
  const ids = new Set<string>();
  let pageToken: string | undefined;
  let latest = start;
  try {
    do {
      const q = new URLSearchParams({ startHistoryId: start, historyTypes: "messageAdded", labelId: "INBOX", ...(pageToken ? { pageToken } : {}) });
      const h = await gmail<{ history?: { messagesAdded?: { message: Msg }[] }[]; historyId: string; nextPageToken?: string }>(`history?${q}`);
      for (const rec of h.history ?? []) for (const a of rec.messagesAdded ?? []) ids.add(a.message.id);
      latest = h.historyId ?? latest;
      pageToken = h.nextPageToken;
    } while (pageToken);
  } catch (e) {
    // A cursor older than about a week is rejected (404). Reset to the pushed one; the hourly sweep covers the gap.
    if (String((e as Error).message).includes(" 404")) {
      await saveIntegration("google", { history_id: pushedHistoryId ?? null });
      return [];
    }
    throw e;
  }
  await saveIntegration("google", { history_id: latest });

  const out: Incoming[] = [];
  for (const id of ids) {
    const m = await gmail<Msg>(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To`).catch(() => null);
    if (!m || m.labelIds?.some((l) => SKIP_LABELS.includes(l))) continue;
    const head = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? "";
    const from = head("From");
    if (g.email && from.toLowerCase().includes(g.email.toLowerCase())) continue; // Kevin's own mail
    out.push({
      provider: "gmail",
      msgId: m.id,
      dedupeKey: `gmail:${m.threadId}`,
      from,
      subject: head("Subject"),
      text: m.snippet ?? "",
      sourceUrl: `https://mail.google.com/mail/u/0/#all/${m.threadId}`,
    });
  }
  return out;
}
