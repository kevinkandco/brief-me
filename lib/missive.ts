import { sql, USER_ID } from "./db";
import { gmailAccounts } from "./gmail";
import { getIntegration, saveIntegration, type Incoming } from "./realtime";
import { htmlToText, safeHtml, tidy } from "./original";
import { replyTarget, type NoReply } from "./noreply";
import { effectFor, type MissiveEffect } from "./missiveeffect";
export { effectFor, type MissiveEffect };

/**
 * Missive in Brief Me (Paper "Missive in Brief Me (Dec 16)", Pb1S). Works with MISSIVE_API_TOKEN (Kevin's own token,
 * so everything happens as him). Three parts:
 *
 * 1. pollMissive(): every minute, new mail that only lands in Missive (inboxes Brief Me can't read through Gmail,
 *    like IMAP accounts and team inboxes), comments teammates leave, and conversations newly assigned to Kevin
 *    become Incoming items, sorted like everything else. Mail to a Gmail account Brief Me already reads is skipped,
 *    so nothing shows up twice.
 * 2. missiveThread() + the actions: read a conversation (email and comments together) and comment, reply, close,
 *    assign, or take yourself off it, right from the item panel.
 * 3. assignedOverview(): everything assigned to Kevin, split into still open vs looks done or went quiet, with a
 *    one-tap close for the stale ones that can be undone for 30 days.
 *
 * Docs: missiveapp.com/docs/developers/rest-api/endpoints.
 */

const API = "https://public.missiveapp.com/v1/";
export const missiveReady = () => !!process.env.MISSIVE_API_TOKEN;

export async function mapi<T>(path: string, init?: RequestInit): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${process.env.MISSIVE_API_TOKEN}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
    if (r.status === 429 && attempt < 2) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); continue; }
    if (!r.ok) throw new Error(`Missive ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const t = await r.text();
    return (t ? JSON.parse(t) : {}) as T;
  }
}

// ---------- shapes ----------

type Field = { name?: string | null; address?: string | null };
type MUser = { id: string; name?: string; email?: string; me?: boolean };
type ConvUser = { id: string; name?: string; email?: string; assigned?: boolean; closed?: boolean; archived?: boolean };
export type MConv = {
  id: string; subject?: string | null; latest_message_subject?: string | null; last_activity_at?: number; created_at?: number;
  web_url?: string; app_url?: string; users?: ConvUser[]; assignees?: { id: string; name?: string; email?: string }[];
  team?: { id: string; name?: string } | null; organization?: { id: string; name?: string } | null;
  messages_count?: number; external_authors?: Field[]; authors?: Field[];
};
type MMsg = {
  id: string; subject?: string | null; preview?: string | null; body?: string | null; delivered_at?: number; created_at?: number;
  from_field?: Field | null; to_fields?: Field[]; cc_fields?: Field[]; reply_to_fields?: Field[] | null; email_message_id?: string | null; author?: { id?: string } | null;
  attachments?: MFile[];
};
export type MFile = { id: string; filename?: string | null; extension?: string | null; media_type?: string | null; sub_type?: string | null; size?: number | null; url?: string | null };
type MComment = { id: string; body?: string | null; created_at: number; mentions?: { id: string }[]; author?: { id?: string; name?: string; email?: string } };

/** What we keep between polls (integrations row "missive"). */
type MState = {
  cursor?: number; me?: string; org?: string | null; users?: { id: string; name: string; email: string | null }[]; users_at?: number;
  /** Every address of Kevin's in Missive (all accounts and aliases), so his own mail never reads as new. */
  addresses?: string[];
  /** Team inboxes to watch (seeded once; teams seen on conversations are added). */
  teams?: string[];
  /** Conversations already assigned to Kevin, so only new assignments become items. */
  assigned?: string[];
  summary?: { open: number; stale: number; total: number; at: number };
  /** The last "close these" batch, for undo. */
  closed_batch?: { ids: string[]; at: number };
};

const low = (s?: string | null) => (s ?? "").trim().toLowerCase();
const fmt = (f?: Field | null) => (f ? (f.name ? `${f.name} <${f.address ?? ""}>` : f.address ?? "") : "");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plain = (html?: string | null) => tidy(htmlToText(html ?? "")).replace(/\s+\n/g, "\n").trim();

async function state(): Promise<MState> { return (await getIntegration<MState>("missive")) ?? {}; }
async function save(patch: Partial<MState>) { await saveIntegration("missive", patch as Record<string, unknown>); }

/** Kevin's Missive user, his organization, and the people in it (cached a day). */
export async function whoAmI(): Promise<{ me: string | null; org: string | null; users: { id: string; name: string; email: string | null }[] }> {
  const st = await state();
  if (st.me && st.users && st.users_at && Date.now() - st.users_at < 86_400_000) return { me: st.me, org: st.org ?? null, users: st.users };
  const [u, o] = await Promise.all([
    mapi<{ users?: MUser[] }>("users").catch(() => ({ users: [] as MUser[] })),
    mapi<{ organizations?: { id: string }[] }>("organizations").catch(() => ({ organizations: [] as { id: string }[] })),
  ]);
  const me = u.users?.find((x) => x.me)?.id ?? st.me ?? null;
  const users = (u.users ?? []).map((x) => ({ id: x.id, name: x.name ?? x.email ?? "Someone", email: x.email ?? null }));
  const org = o.organizations?.[0]?.id ?? st.org ?? null;
  await save({ me: me ?? undefined, org, users, users_at: Date.now() });
  return { me, org, users };
}

async function gmailAddrs(): Promise<Set<string>> {
  return new Set((await gmailAccounts().catch(() => [])).map((a) => low(a.email)).filter(Boolean));
}

/** Kevin's own addresses in Missive, in the order they were saved; Gmail's when none are. The first Gmail account leads. */
async function myAddresses(): Promise<{ list: string[]; first: string | null }> {
  const [st, gm] = [await state(), [...(await gmailAddrs())]];
  const list = st.addresses?.length ? [...new Set(st.addresses.map(low))] : gm;
  return { list, first: gm.find((a) => list.includes(a)) ?? list[0] ?? null };
}

async function convs(q: string): Promise<MConv[]> {
  return (await mapi<{ conversations?: MConv[] }>(`conversations?${q}`).catch((e) => { console.error("missive list", q, (e as Error).message); return { conversations: [] }; })).conversations ?? [];
}

// ---------- 1. new mail, comments and assignments ----------

/** New Missive activity since the last poll, as Incoming items. The first run only sets the cursor. */
export async function pollMissive(): Promise<Incoming[]> {
  if (!missiveReady()) return [];
  const st = await state();
  const { me } = await whoAmI();
  if (!me) return [];
  const teams = new Set(st.teams ?? []);
  const lists = ["inbox=true&limit=50", "assigned=true&limit=50", ...[...teams].map((t) => `team_inbox=${t}&limit=50`)];
  const seen = new Map<string, MConv>();
  for (const q of lists) for (const c of await convs(q)) { seen.set(c.id, c); if (c.team?.id) teams.add(c.team.id); }
  const all = [...seen.values()];
  const assignedNow = all.filter((c) => c.users?.find((u) => u.id === me)?.assigned || c.assignees?.some((a) => a.id === me)).map((c) => c.id);
  const top = Math.max(st.cursor ?? 0, ...all.map((c) => c.last_activity_at ?? 0));

  if (!st.cursor) {
    // First run: remember where we are and what's already assigned, so the backlog doesn't flood the brief.
    await save({ cursor: top || Math.floor(Date.now() / 1000), assigned: assignedNow, teams: [...teams] });
    return [];
  }
  const since = st.cursor;
  const changed = all.filter((c) => (c.last_activity_at ?? 0) > since).sort((a, b) => (a.last_activity_at ?? 0) - (b.last_activity_at ?? 0)).slice(0, 15);
  const mine = new Set([...(st.addresses ?? []).map(low), ...(await gmailAddrs())]);
  const gmail = await gmailAddrs();
  const known = new Set(st.assigned ?? []);
  const out: Incoming[] = [];

  for (const c of changed) {
    const subject = c.subject || c.latest_message_subject || "(no subject)";
    const [ml, cl] = await Promise.all([
      mapi<{ messages?: MMsg[] }>(`conversations/${c.id}/messages?limit=10`).catch(() => ({ messages: [] as MMsg[] })),
      mapi<{ comments?: MComment[] }>(`conversations/${c.id}/comments?limit=10`).catch(() => ({ comments: [] as MComment[] })),
    ]);
    const msgs = (ml.messages ?? []).sort((a, b) => (a.delivered_at ?? 0) - (b.delivered_at ?? 0));
    const assignedToMe = assignedNow.includes(c.id);
    const others = (c.assignees ?? []).filter((a) => a.id !== me).map((a) => a.name ?? a.email ?? "someone");
    const where = c.team?.name ? `${c.team.name} inbox` : null;
    let made = 0;

    for (const m of msgs) {
      if ((m.delivered_at ?? 0) <= since) continue;
      if (m.author?.id === me || mine.has(low(m.from_field?.address))) continue; // Kevin's own
      const rcpt = [...(m.to_fields ?? []), ...(m.cc_fields ?? [])].map((f) => low(f.address));
      if (rcpt.some((a) => gmail.has(a))) continue; // Brief Me already reads this inbox through Gmail
      const to = rcpt.find((a) => mine.has(a)) ?? rcpt[0] ?? null;
      // The list only carries a preview; the words come with the message itself.
      const whole = m.body ? m : await mapi<{ messages?: MMsg | MMsg[] }>(`messages/${m.id}`).then((r) => (Array.isArray(r.messages) ? r.messages[0] : r.messages) ?? m).catch(() => m);
      const came = where ? `\n\n(Came in to the ${where}${to ? `, ${to}` : ""}${assignedToMe ? ", assigned to Kevin" : ""}.)` : "";
      out.push({
        provider: "missive", msgId: `m:${m.id}`, dedupeKey: `missive:${c.id}`, from: fmt(m.from_field), subject: m.subject ?? subject,
        text: `${m.preview ?? ""}${came}`, body: whole.body ? `${plain(whole.body)}${came}` : undefined,
        receivedAt: m.delivered_at ? m.delivered_at * 1000 : undefined, sourceUrl: c.web_url ?? null, account: to ?? undefined,
      });
      made++;
    }
    for (const k of cl.comments ?? []) {
      if (k.created_at <= since || k.author?.id === me) continue;
      const mention = k.mentions?.some((x) => x.id === me);
      out.push({
        provider: "missive", msgId: `c:${k.id}`, dedupeKey: `missive:${c.id}`,
        from: k.author?.email ? `${k.author.name ?? k.author.email} <${k.author.email}>` : k.author?.name ?? "A teammate",
        subject: `Comment on "${subject}"`,
        text: `Internal team comment (only Kevin's team sees it) from ${k.author?.name ?? "a teammate"} on the Missive conversation "${subject}"`
          + `${mention ? ", mentioning Kevin" : ""}${assignedToMe ? `, assigned to Kevin${others.length ? ` and ${others.join(", ")}` : ""}` : ""}:\n${plain(k.body)}`,
        receivedAt: k.created_at * 1000, sourceUrl: c.web_url ?? null,
      });
      made++;
    }
    if (assignedToMe && !known.has(c.id) && !made) {
      const last = msgs[msgs.length - 1];
      out.push({
        provider: "missive", msgId: `a:${c.id}`, dedupeKey: `missive:${c.id}`, from: last ? fmt(last.from_field) : "Missive",
        subject: `Assigned to you: ${subject}`,
        text: `This Missive conversation was just assigned to Kevin${others.length ? ` (also assigned to ${others.join(", ")})` : ""}.${last?.preview ? ` Latest message: ${last.preview}` : ""}`,
        receivedAt: (c.last_activity_at ?? Date.now() / 1000) * 1000, sourceUrl: c.web_url ?? null,
      });
    }
  }
  const nextAssigned = [...new Set([...assignedNow, ...(st.assigned ?? [])])].slice(0, 600);
  await save({ cursor: top, assigned: nextAssigned, teams: [...teams] });
  return out;
}

// ---------- 2. read a conversation + act on it ----------

export type MEntry = {
  kind: "email" | "comment"; id: string; at: number; from: string; fromAddr: string | null; to: string | null;
  mine: boolean; html: string | null; text: string; preview: string;
};
export type MThread = {
  ok: true; id: string; subject: string; where: string | null; url: string | null; assignees: { id: string; name: string }[];
  assignedToMe: boolean; closed: boolean; entries: MEntry[]; more: number;
  /**
   * Who a reply goes to by default: the latest email someone else sent. sender is who wrote it; to is empty when they
   * wrote from an address that doesn't take replies and the email gives no other (lib/noreply.ts).
   */
  reply: { messageId: string; ref: string | null; sender: Field | null; noReply: NoReply | null; to: Field[]; cc: Field[]; from: string | null; subject: string } | null;
  /** The teammate who asked something last in a comment, when that's the newest thing. */
  askedBy: string | null;
  people: { id: string; name: string }[]; me: string | null;
};

export async function missiveThread(convId: string): Promise<MThread | { ok: false; error: string }> {
  if (!missiveReady()) return { ok: false, error: "Missive isn't connected." };
  const { me, users } = await whoAmI();
  const st = await state();
  const mineAddr = new Set([...(st.addresses ?? []).map(low), ...(await gmailAddrs())]);
  const [cv, ml, cl] = await Promise.all([
    mapi<{ conversations?: MConv[] }>(`conversations/${convId}`),
    mapi<{ messages?: MMsg[] }>(`conversations/${convId}/messages?limit=10`).catch(() => ({ messages: [] as MMsg[] })),
    mapi<{ comments?: MComment[] }>(`conversations/${convId}/comments?limit=10`).catch(() => ({ comments: [] as MComment[] })),
  ]);
  const c = cv.conversations?.[0];
  if (!c) return { ok: false, error: "That conversation isn't in your Missive anymore." };
  const msgs = (ml.messages ?? []).sort((a, b) => (a.delivered_at ?? 0) - (b.delivered_at ?? 0));
  // Bodies only come with one message at a time: read the last three in full, the rest stay one line.
  const full = await Promise.all(msgs.slice(-3).map((m) => mapi<{ messages?: MMsg | MMsg[] }>(`messages/${m.id}`).then((r) => (Array.isArray(r.messages) ? r.messages[0] : r.messages) ?? m).catch(() => m)));
  const body = new Map(full.map((m) => [m.id, m]));
  const isMine = (m: MMsg) => m.author?.id === me || mineAddr.has(low(m.from_field?.address));
  const entries: MEntry[] = [
    ...msgs.map((m): MEntry => {
      const b = body.get(m.id);
      const html = b?.body ? safeHtml(b.body) : null;
      return {
        kind: "email", id: m.id, at: m.delivered_at ?? 0, from: isMine(m) ? "You" : m.from_field?.name || m.from_field?.address || "Unknown",
        fromAddr: m.from_field?.address ?? null, to: (m.to_fields ?? []).map((f) => f.name || f.address).filter(Boolean).join(", ") || null,
        mine: isMine(m), html, text: b?.body ? plain(b.body) : m.preview ?? "", preview: clip((m.preview ?? "").replace(/\s+/g, " "), 140),
      };
    }),
    ...(cl.comments ?? []).map((k): MEntry => ({
      kind: "comment", id: k.id, at: k.created_at, from: k.author?.id === me ? "You" : k.author?.name ?? "A teammate", fromAddr: k.author?.email ?? null,
      to: null, mine: k.author?.id === me, html: null, text: plain(k.body), preview: clip(plain(k.body).replace(/\s+/g, " "), 140),
    })),
  ].sort((a, b) => a.at - b.at);
  const lastIn = [...msgs].reverse().find((m) => !isMine(m)) ?? null;
  const subject = c.subject || c.latest_message_subject || lastIn?.subject || "(no subject)";
  let reply: MThread["reply"] = null;
  let cameTo: string | null = null;
  if (lastIn) {
    const rcpt = [...(lastIn.to_fields ?? []), ...(lastIn.cc_fields ?? [])];
    cameTo = rcpt.find((f) => mineAddr.has(low(f.address)))?.address ?? null;
    // Missive only sends from one of your own addresses. Mail that came to a teammate's goes from your main one.
    const from = cameTo ?? (await myAddresses()).first;
    // The list may leave out Reply-To and the body; the message read in full has them.
    const whole = body.get(lastIn.id) ?? await mapi<{ messages?: MMsg | MMsg[] }>(`messages/${lastIn.id}`).then((r) => (Array.isArray(r.messages) ? r.messages[0] : r.messages) ?? lastIn).catch(() => lastIn);
    const { to, noReply } = await replyTarget({
      from: lastIn.from_field ? [lastIn.from_field] : [], replyTo: whole.reply_to_fields ?? lastIn.reply_to_fields ?? [],
      body: async () => whole.body, own: [...mineAddr],
    });
    const skip = new Set([low(lastIn.from_field?.address), ...to.map((f) => low(f.address))]);
    const cc = rcpt.filter((f) => f.address && !mineAddr.has(low(f.address)) && !skip.has(low(f.address)));
    reply = {
      messageId: lastIn.id, ref: lastIn.email_message_id ?? null, sender: lastIn.from_field ?? null, noReply, to, cc, from,
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    };
  }
  const newest = entries[entries.length - 1];
  const meUser = c.users?.find((u) => u.id === me);
  return {
    ok: true, id: c.id, subject, where: c.team?.name ? `${c.team.name} inbox` : cameTo, url: c.web_url ?? null,
    assignees: (c.assignees ?? []).map((a) => ({ id: a.id, name: a.id === me ? "you" : a.name ?? a.email ?? "someone" })),
    assignedToMe: !!(meUser?.assigned || c.assignees?.some((a) => a.id === me)), closed: !!meUser?.closed,
    entries: entries.slice(-12), more: Math.max(0, (c.messages_count ?? msgs.length) - msgs.length),
    reply, askedBy: newest?.kind === "comment" && !newest.mine ? newest.from : null,
    people: users.filter((u) => u.id !== me).map((u) => ({ id: u.id, name: u.name })), me,
  };
}

const convIdOf = async (loopId: string) => {
  const [r] = await sql()<{ dedupe_key: string }[]>`select dedupe_key from loops where user_id = ${USER_ID} and id = ${loopId}`;
  if (!r?.dedupe_key?.startsWith("missive:")) throw new Error("That isn't a Missive conversation.");
  return r.dedupe_key.slice(8);
};
export const threadForLoop = async (loopId: string) => missiveThread(await convIdOf(loopId));

async function patch(convId: string, change: Record<string, unknown>) {
  const { org } = await whoAmI();
  const needsOrg = ["add_assignees", "remove_assignees", "add_users"].some((k) => k in change);
  await mapi(`conversations/${convId}`, { method: "PATCH", body: JSON.stringify({ conversations: [{ id: convId, ...change, ...(needsOrg && org ? { organization: org } : {}) }] }) });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (text: string) => text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");

/** A comment only Kevin's team sees, posted on the conversation as him. Then optionally off it, or closed. */
export async function commentOn(loopId: string, text: string, opts: { unassignMe?: boolean; close?: boolean } = {}) {
  const convId = await convIdOf(loopId);
  const { me, org, users } = await whoAmI();
  const name = users.find((u) => u.id === me)?.name ?? "Kevin";
  // Anyone @named in the comment is added to the conversation so it reaches them.
  const named = users.filter((u) => u.id !== me && new RegExp(`@${u.name.split(/\s+/)[0]}\\b`, "i").test(text)).map((u) => u.id);
  await mapi("posts", {
    method: "POST",
    body: JSON.stringify({ posts: { conversation: convId, ...(org ? { organization: org } : {}), username: name, markdown: text, notification: { title: name, body: clip(text, 200) }, ...(named.length ? { add_users: named } : {}) } }),
  });
  if (opts.close) await patch(convId, { close: true });
  else if (opts.unassignMe && me) await patch(convId, { remove_assignees: [me] });
  return { ok: true as const };
}

/** Reply by email from the address it came in on, to the people Kevin saw on screen. */
export async function replyOn(loopId: string, input: { text: string; to: string[]; cc: string[]; all: boolean; close?: boolean }) {
  const convId = await convIdOf(loopId);
  const t = await missiveThread(convId);
  if (!t.ok) throw new Error(t.error);
  if (!t.reply) throw new Error("There's no email here to reply to. Leave a comment instead.");
  if (!input.to.length) throw new Error("Add who this goes to.");
  const { org } = await whoAmI();
  const field = (a: string) => ({ address: a.match(/<([^>]+)>/)?.[1] ?? a.trim() });
  await mapi("drafts", {
    method: "POST",
    body: JSON.stringify({
      drafts: {
        conversation: convId, ...(org ? { organization: org } : {}), subject: t.reply.subject, body: toHtml(input.text),
        ...(t.reply.ref ? { references: [t.reply.ref] } : {}), ...(t.reply.from ? { from_field: { address: t.reply.from } } : {}),
        to_fields: input.to.map(field), ...(input.all && input.cc.length ? { cc_fields: input.cc.map(field) } : {}),
        add_default_signature: true, send: true, ...(input.close ? { close: true } : {}),
      },
    }),
  });
  return { ok: true as const };
}

// ---------- forward ----------

/** Missive takes 10 MB for the whole request, files included, and 25 files. */
const MAX_REQUEST = 10_000_000;
const MAX_FILES = 25;
const fileName = (f: MFile) => f.filename || `file${f.extension ? `.${f.extension}` : ""}`;

/** What a forward needs: the latest email someone else sent, whole, and which of Kevin's addresses it can go from. */
export async function forwardSource(loopId: string) {
  const convId = await convIdOf(loopId);
  const [{ me }, mine, ml] = await Promise.all([whoAmI(), myAddresses(), mapi<{ messages?: MMsg[] }>(`conversations/${convId}/messages?limit=10`)]);
  const own = new Set([...mine.list, ...(await gmailAddrs())]);
  const last = (ml.messages ?? []).sort((a, b) => (b.delivered_at ?? 0) - (a.delivered_at ?? 0))
    .find((m) => m.author?.id !== me && !own.has(low(m.from_field?.address)) && (m.from_field?.address ?? "").includes("@"));
  if (!last) throw new Error("There's no email here to forward.");
  // Asked for again each time: the links to its files are signed, and only the message itself carries the words.
  const r = await mapi<{ messages?: MMsg | MMsg[] }>(`messages/${last.id}`);
  const m = (Array.isArray(r.messages) ? r.messages[0] : r.messages) ?? last;
  const rcpt = [...(m.to_fields ?? []), ...(m.cc_fields ?? [])];
  const cameTo = rcpt.map((f) => low(f.address)).find((a) => mine.list.includes(a));
  return {
    convId, addresses: mine.list, defaultFrom: cameTo ?? mine.first ?? "",
    others: rcpt.filter((f) => f.address && !own.has(low(f.address)) && low(f.address) !== low(m.from_field?.address)).map(fmt),
    from: fmt(m.from_field), to: (m.to_fields ?? []).map(fmt).join(", ") || null, cc: (m.cc_fields ?? []).map(fmt).join(", ") || null,
    date: m.delivered_at ? new Date(m.delivered_at * 1000).toISOString() : null,
    subject: m.subject ?? "", html: m.body ? safeHtml(m.body) : null, text: m.body ? plain(m.body) : m.preview ?? "",
    files: (m.attachments ?? []).map((f) => ({ id: f.id, name: fileName(f), size: f.size ?? 0, mime: [f.media_type, f.sub_type].filter(Boolean).join("/") || "application/octet-stream", url: f.url ?? null })),
  };
}

/** One of the original's files, as the API wants it back. */
export async function forwardFile(f: { name: string; url: string | null }): Promise<{ filename: string; base64_data: string }> {
  const r = f.url ? await fetch(f.url, { cache: "no-store" }).catch(() => null) : null;
  if (!r?.ok) throw new Error(`Couldn't get ${f.name} from Missive`);
  return { filename: f.name, base64_data: Buffer.from(await r.arrayBuffer()).toString("base64") };
}

/**
 * Send a forward. Missive has no forward call, so this is a new email in the same conversation (as in Missive itself)
 * with the original below the note and its files attached again. sendAt (ms) leaves it scheduled in Missive.
 */
export async function sendForward(d: {
  convId: string; from: string; name?: string | null; to: string[]; cc: string[]; bcc: string[]; subject: string; html: string;
  files: { filename: string; base64_data: string }[]; sendAt?: number | null;
}) {
  if (d.files.length > MAX_FILES) throw new Error(`Missive takes ${MAX_FILES} files at most. Leave some out`);
  const { org } = await whoAmI();
  const field = (a: string) => {
    const address = a.match(/<([^>]+)>/)?.[1]?.trim() ?? a.trim();
    const name = a.match(/^\s*"?([^"<]+?)"?\s*</)?.[1];
    return { address, ...(name ? { name } : {}) };
  };
  const body = JSON.stringify({
    drafts: {
      conversation: d.convId, ...(org ? { organization: org } : {}), subject: d.subject, body: d.html,
      from_field: { address: d.from, ...(d.name ? { name: d.name } : {}) }, to_fields: d.to.map(field),
      ...(d.cc.length ? { cc_fields: d.cc.map(field) } : {}), ...(d.bcc.length ? { bcc_fields: d.bcc.map(field) } : {}),
      ...(d.files.length ? { attachments: d.files } : {}),
      ...(d.sendAt ? { send_at: Math.round(d.sendAt / 1000) } : { send: true }),
    },
  });
  if (Buffer.byteLength(body) > MAX_REQUEST) throw new Error("The files are too big for Missive to take from here (about 7 MB). Leave one out, or forward it in Missive");
  await mapi("drafts", { method: "POST", body });
}

export async function closeConv(loopId: string) { await patch(await convIdOf(loopId), { close: true }); return { ok: true as const }; }
export async function assignConv(loopId: string, userId: string, unassignMe: boolean) {
  const convId = await convIdOf(loopId);
  const { me } = await whoAmI();
  await patch(convId, { add_assignees: [userId], ...(unassignMe && me ? { remove_assignees: [me] } : {}) });
  return { ok: true as const };
}

// ---------- what triage in Brief Me does in Missive ----------

/** Apply a triage choice to Missive. Remembers what it did on the item, so Reopen can put it back. */
export async function syncTriage(loopId: string, action: string): Promise<MissiveEffect> {
  if (!missiveReady()) return "none";
  const db = sql();
  const [row] = await db<{ dedupe_key: string; context: Record<string, unknown> | null }[]>`
    select dedupe_key, context from loops where user_id = ${USER_ID} and id = ${loopId}`;
  if (!row?.dedupe_key?.startsWith("missive:")) return "none";
  const convId = row.dedupe_key.slice(8);
  const { me } = await whoAmI();
  if (action === "reopen") {
    const did = row.context?.missive_did as MissiveEffect | undefined;
    if (did === "close") await patch(convId, { reopen: true });
    else if (did === "unassign" && me) await patch(convId, { add_assignees: [me] });
    if (did && did !== "none") await db`update loops set context = coalesce(context, '{}'::jsonb) - 'missive_did' where id = ${loopId}`;
    return "none";
  }
  const cv = await mapi<{ conversations?: MConv[] }>(`conversations/${convId}`);
  const c = cv.conversations?.[0];
  if (!c) return "none";
  const meAssigned = !!(c.users?.find((u) => u.id === me)?.assigned || c.assignees?.some((a) => a.id === me));
  const others = (c.assignees ?? []).filter((a) => a.id !== me).length;
  const eff = effectFor(action, { meAssigned, others });
  if (eff === "close") await patch(convId, { close: true });
  else if (eff === "unassign" && me) await patch(convId, { remove_assignees: [me] });
  if (eff !== "none") await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ missive_did: eff })} where id = ${loopId}`;
  return eff;
}

// ---------- 3. what's assigned to Kevin ----------

export type AssignedRow = { id: string; subject: string; who: string; with: string[]; at: number; url: string | null; loopId: string | null };
export type AssignedView = {
  ok: true; total: number; open: AssignedRow[];
  stale: { ids: string[]; groups: { label: string; n: number }[]; quiet: number };
  undo: { n: number; at: number } | null;
};

const QUIET_DAYS = 14;
const norm = (s: string) => s.replace(/^(re|fwd?):\s*/gi, "").replace(/[·\-–]\s*(mon|tue|wed|thu|fri|sat|sun)\w*\b.*$/i, "").replace(/\d+/g, "#").trim().toLowerCase();

async function assignedAll(me: string): Promise<MConv[]> {
  const out: MConv[] = [];
  let until: number | undefined;
  for (let page = 0; page < 8; page++) {
    const list = await convs(`assigned=true&limit=50${until ? `&until=${until}` : ""}`);
    out.push(...list.filter((c) => !out.some((x) => x.id === c.id)));
    if (list.length < 50) break;
    const oldest = Math.min(...list.map((c) => c.last_activity_at ?? 0));
    if (!oldest || oldest === until) break;
    until = oldest;
  }
  return out.filter((c) => !c.users?.find((u) => u.id === me)?.closed);
}

/** Everything assigned to Kevin: what still needs something, and what looks done or went quiet. */
export async function assignedOverview(): Promise<AssignedView | { ok: false; error: string }> {
  if (!missiveReady()) return { ok: false, error: "Missive isn't connected." };
  const { me } = await whoAmI();
  if (!me) return { ok: false, error: "Couldn't find you in Missive." };
  const list = await assignedAll(me);
  const now = Date.now() / 1000;
  // A subject that repeats three or more times is a recurring automated email (daily highlights, weekly prompts).
  const bySubj = new Map<string, MConv[]>();
  for (const c of list) { const k = norm(c.subject || c.latest_message_subject || ""); bySubj.set(k, [...(bySubj.get(k) ?? []), c]); }
  const repeat = new Map([...bySubj].filter(([k, v]) => k && v.length >= 3));
  const shared = (c: MConv) => (c.assignees ?? []).some((a) => a.id !== me);
  const isStale = (c: MConv) => !shared(c) && (repeat.has(norm(c.subject || c.latest_message_subject || "")) || now - (c.last_activity_at ?? now) > QUIET_DAYS * 86_400);
  const stale = list.filter(isStale);
  const open = list.filter((c) => !isStale(c)).sort((a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0));
  const loops = await sql()<{ id: string; dedupe_key: string }[]>`
    select id, dedupe_key from loops where user_id = ${USER_ID} and dedupe_key = any(${open.map((c) => `missive:${c.id}`)}) and status in ('open','waiting','snoozed')`;
  const groups = [...repeat].map(([, v]) => ({ label: v[0].subject || v[0].latest_message_subject || "Untitled", n: v.filter(isStale).length })).filter((g) => g.n).sort((a, b) => b.n - a.n);
  const inGroups = groups.reduce((s, g) => s + g.n, 0);
  const st = await state();
  // Remember every conversation already assigned (not just the newest 50 the poll sees), so an old one that
  // wakes up later isn't announced as "just assigned".
  const assigned = [...new Set([...(st.assigned ?? []), ...list.map((c) => c.id)])].slice(0, 600);
  await save({ summary: { open: open.length, stale: stale.length, total: list.length, at: Date.now() }, assigned });
  const fresh = st.closed_batch && Date.now() - st.closed_batch.at < 30 * 86_400_000 ? st.closed_batch : null;
  return {
    ok: true, total: list.length,
    open: open.map((c) => ({
      id: c.id, subject: c.subject || c.latest_message_subject || "(no subject)",
      who: c.team?.name ?? c.external_authors?.[0]?.name ?? c.authors?.[0]?.name ?? "", with: (c.assignees ?? []).filter((a) => a.id !== me).map((a) => a.name ?? "someone"),
      at: c.last_activity_at ?? 0, url: c.web_url ?? null, loopId: loops.find((l) => l.dedupe_key === `missive:${c.id}`)?.id ?? null,
    })),
    stale: { ids: stale.map((c) => c.id), groups: groups.slice(0, 3), quiet: stale.length - inGroups },
    undo: fresh ? { n: fresh.ids.length, at: fresh.at } : null,
  };
}

/** The one-line count for the brief, refreshed at most every 15 minutes from the poll. */
export async function assignedSummary(refresh = false): Promise<MState["summary"] | null> {
  if (!missiveReady()) return null;
  const st = await state();
  if (refresh && (!st.summary || Date.now() - st.summary.at > 15 * 60_000)) {
    const r = await assignedOverview().catch(() => null);
    if (r?.ok) return { open: r.open.length, stale: r.stale.ids.length, total: r.total, at: Date.now() };
  }
  return st.summary ?? null;
}

/** Close a batch of stale conversations (a slice at a time, so the page can show progress). Remembered for undo. */
export async function closeMany(ids: string[], first: boolean) {
  const done: string[] = [];
  for (const id of ids.slice(0, 25)) {
    await patch(id, { close: true }).then(() => done.push(id)).catch((e) => console.error("missive close", id, (e as Error).message));
  }
  const st = await state();
  const prior = first ? [] : st.closed_batch?.ids ?? [];
  await save({ closed_batch: { ids: [...prior, ...done], at: Date.now() } });
  return { ok: true as const, closed: done.length };
}

/** Reopen the last batch Brief Me closed. */
export async function reopenBatch() {
  const st = await state();
  const ids = st.closed_batch?.ids ?? [];
  let n = 0;
  for (const id of ids) await patch(id, { reopen: true }).then(() => n++).catch(() => null);
  await save({ closed_batch: { ids: [], at: Date.now() } });
  return { ok: true as const, reopened: n };
}
