import { sql, USER_ID } from "./db";
import { PRIMARY, acctFor, gmail, gmailAccounts, threadUrl } from "./gmail";
import { extractArticle } from "./article";
import { partsOf, textToHtml } from "./mime";
import { senderName } from "./otp";
import { PLATFORM, alwaysList, bare, getRead, hdr, looksLikeReading, notAnIssue, put, type GMsg, type ReadItem } from "./reading";

/**
 * More to read (Dec 22, Paper Pa20). Reading holds one week. Older issues stay in Gmail and are looked up there when
 * you ask: everything from one sender, or a search across your newsletters. Nothing is copied over until you add an
 * issue or open it, and only newsletters come back, never other mail.
 */

export type Issue = Pick<ReadItem, "thread" | "account" | "title" | "from" | "sender" | "at" | "minutes"> & { state: ReadItem["state"] | null };
type Listed = { id: string; threadId: string };
type Box = Awaited<ReturnType<typeof gmailAccounts>>[number];

export const validSender = (s: unknown): s is string => typeof s === "string" && s.length < 200 && /^[^\s"(){}<>:,]+@[^\s"(){}<>:,]+$/.test(s);
const NOT_MINE = "-in:sent -in:trash -in:spam";
const list = (b: Box, q: string, max: number) =>
  gmail<{ messages?: Listed[] }>(b.acct, `messages?maxResults=${max}&includeSpamTrash=false&q=${encodeURIComponent(q)}`).then((r) => r.messages ?? []);
const accountOf = (b: Box) => (b.acct === PRIMARY ? null : b.email);

/** A few at a time, so a long list never runs into Gmail's limits. One that fails is left out. */
async function each<T, R>(all: T[], f: (t: T) => Promise<R | null>, lanes = 8): Promise<R[]> {
  const out: (R | null)[] = new Array(all.length).fill(null);
  let n = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, all.length) }, async () => {
    while (n < all.length) { const i = n++; out[i] = await f(all[i]).catch((e) => { console.error("readmore", (e as Error).message); return null; }); }
  }));
  return out.filter((x): x is R => x !== null);
}
/** Ask every inbox. One that's disconnected doesn't hide the rest, but if none answer it's an error, not "nothing found". */
async function everyBox<R>(f: (b: Box) => Promise<R>): Promise<R[]> {
  const got = await Promise.allSettled((await gmailAccounts()).map(f));
  const ok = got.filter((g): g is PromiseFulfilledResult<Awaited<R>> => g.status === "fulfilled").map((g) => g.value);
  if (!ok.length) { for (const g of got) if (g.status === "rejected") console.error("readmore", (g.reason as Error).message); throw new Error("Couldn't reach Gmail. Try again in a minute."); }
  return ok;
}

const toIssue = (m: GMsg, b: Box, minutes: number | null): Issue => {
  const from = hdr(m, "from") ?? "";
  const name = senderName(from) || bare(from);
  return { thread: m.threadId, account: accountOf(b), title: hdr(m, "subject")?.trim() || `From ${name}`, from: name, sender: bare(from), at: new Date(Number(m.internalDate) || Date.now()).toISOString(), minutes, state: null };
};
/** Newest first, once each: a conversation counts once, and so does the same issue sent to two of your inboxes. */
function tidy(all: Issue[]) {
  const seen = new Set<string>();
  return [...all].sort((a, b) => b.at.localeCompare(a.at)).filter((i) => {
    const copy = `${i.sender}|${i.title.toLowerCase()}|${i.at.slice(0, 10)}`;
    if (seen.has(i.thread) || seen.has(copy)) return false;
    seen.add(i.thread).add(copy);
    return true;
  });
}
/** What Reading already knows about them: picked, read, how long. */
async function known(all: Issue[]): Promise<Issue[]> {
  if (!all.length) return all;
  const rows = await sql()<{ thread_id: string; state: ReadItem["state"]; minutes: number | null }[]>`
    select thread_id, state, minutes from reading where user_id = ${USER_ID} and thread_id = any(${all.map((i) => i.thread)})`;
  const by = new Map(rows.map((r) => [r.thread_id, r]));
  return all.map((i) => ({ ...i, state: by.get(i.thread)?.state ?? null, minutes: by.get(i.thread)?.minutes ?? i.minutes }));
}

/** Everything one newsletter has sent you, newest first, `limit` at a time. */
export async function senderIssues(sender: string, before: string | null, limit: number): Promise<{ items: Issue[]; more: boolean; always: boolean }> {
  if (!validSender(sender)) throw new Error("No sender on this one");
  const cut = before ? Date.parse(before) : NaN;
  const q = `from:${sender} ${NOT_MINE}${Number.isFinite(cut) ? ` before:${Math.floor(cut / 1000) + 1}` : ""}`;
  // A few extra, since replies and receipts from the same address are left out below.
  const max = limit + 5;
  const [boxes, always] = await Promise.all([everyBox(async (b) => ({ b, ids: await list(b, q, max) })), alwaysList()]);
  const got = await each(boxes.flatMap(({ b, ids }) => ids.map((m) => ({ b, m }))), async ({ b, m }) => {
    const full = await gmail<GMsg>(b.acct, `messages/${m.id}?format=full`);
    const p = partsOf(full.payload as never);
    const i = toIssue(full, b, null);
    const a = extractArticle(p.html || textToHtml(p.plain), { subject: i.title, sender: i.from });
    return { ...i, minutes: a.thin ? null : a.minutes };
  });
  // Gmail can't page several inboxes together, so only go as far back as every inbox with more to give has reached.
  const floor = Math.max(0, ...boxes.filter((x) => x.ids.length === max).map(({ b, ids }) => {
    const mine = new Set(ids.map((m) => m.threadId));
    return Math.min(...got.filter((i) => i.account === accountOf(b) && mine.has(i.thread)).map((i) => Date.parse(i.at)));
  }).filter(Number.isFinite));
  const all = tidy(got.filter((i) => i.sender === sender && !notAnIssue(i.title) && Date.parse(i.at) >= floor && !(Date.parse(i.at) >= cut)));
  return { items: await known(all.slice(0, limit)), more: all.length > limit || floor > 0, always: always.some((a) => a.sender === sender) };
}

/** Senders already known to be newsletters, beyond the big platforms. */
async function newsletterSenders(): Promise<string[]> {
  const rows = await sql()<{ sender: string }[]>`
    select sender from (
      select sender, max(created_at) as at from seen_messages where user_id = ${USER_ID} and clear = 'newsletter' and sender is not null group by sender
      union all select sender, max(created_at) as at from cleanups where user_id = ${USER_ID} and kind = 'newsletter' and sender is not null group by sender
    ) s group by sender order by max(at) desc limit 200`.catch(() => []);
  return rows.map((r) => r.sender.toLowerCase()).filter(validSender);
}
const HOSTS = ["substack.com", "beehiiv.com", "ghost.io", "buttondown.email", "buttondown.com", "kit.com", "convertkit.com", "every.to"];

export type Found = { q: string; hits: Issue[]; mentions: Issue[] };
/** A newsletter or a topic, across every newsletter you've been sent. Titles and names first, then the ones that mention it. */
export async function searchNewsletters(raw: string): Promise<Found> {
  // Words only, so nothing typed can act as a Gmail search operator and reach other mail.
  const q = raw.slice(0, 80).toLowerCase().replace(/[^\p{L}\p{N}'’&.]+/gu, " ").replace(/\s+/g, " ").trim();
  if (q.length < 2) return { q, hits: [], mentions: [] };
  const [senders, always] = await Promise.all([newsletterSenders(), alwaysList()]);
  const mine = new Set([...always.map((a) => a.sender), ...senders]);
  // On a platform already covered by its host; the rest by address. Kept well under Gmail's length limit.
  const extra = [...mine].filter((s) => !PLATFORM.test(s)).slice(0, 80);
  const only = `{${[...HOSTS, ...extra].map((s) => `from:${s}`).join(" ")}} ${NOT_MINE}`;
  const boxes = await everyBox(async (b) => {
    const [hits, all] = await Promise.all([list(b, `{subject:(${q}) from:(${q})} ${only}`, 15), list(b, `(${q}) ${only}`, 12)]);
    const top = new Set(hits.map((m) => m.id));
    return [...hits.map((m) => ({ b, m, hit: true })), ...all.filter((m) => !top.has(m.id)).map((m) => ({ b, m, hit: false }))];
  });
  const isAlways = new Set(always.map((a) => a.sender));
  const got = await each(boxes.flat(), async ({ b, m, hit }) => {
    const d = await gmail<GMsg>(b.acct, `messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
    const i = toIssue(d, b, null);
    const ok = isAlways.has(i.sender) ? !notAnIssue(i.title) : looksLikeReading({ sender: i.sender, name: i.from, subject: i.title, knownNewsletter: mine.has(i.sender) });
    return ok ? { ...i, hit } : null;
  });
  const hit = new Set(got.filter((i) => i.hit).map((i) => i.thread));
  const all = await known(tidy(got.map(({ hit: _, ...i }) => i)));
  return { q, hits: all.filter((i) => hit.has(i.thread)).slice(0, 20), mentions: all.filter((i) => !hit.has(i.thread)).slice(0, 12) };
}

/** Bring one issue over from Gmail so it can be read here. Does nothing if it's already in Reading. */
export async function ensureIssue(thread: string, account: string | null) {
  if (await getRead(thread)) return;
  const acct = await acctFor(typeof account === "string" ? account : null);
  const t = await gmail<{ messages?: GMsg[] }>(acct, `threads/${thread}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
  const m = [...(t.messages ?? [])].reverse().find((x) => !x.labelIds?.includes("SENT"));
  const from = m && hdr(m, "from");
  if (!m || !from) throw new Error("That one is gone");
  const email = acct === PRIMARY ? null : account;
  await put({ thread, msgId: m.id, account: email, sender: bare(from), name: senderName(from), subject: hdr(m, "subject"), url: threadUrl(thread, email), at: new Date(Number(m.internalDate) || Date.now()) }, "new", null);
}
