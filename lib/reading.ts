import { after } from "next/server";
import { sql, USER_ID, activeMode, getProfile } from "./db";
import { acctFor, gmail, gmailAccounts, markMessagesUnread, markThreadRead, threadUrl } from "./gmail";
import { extractArticle, type Article } from "./article";
import { partsOf, textToHtml } from "./mime";
import { safeHtml } from "./original";
import { keepOf } from "./cleanup";
import { getIntegration, saveIntegration, type Incoming } from "./realtime";
import { senderName } from "./otp";
import { isReadKey, READ, threadOfKey } from "./readkey";
import type { PickedTask } from "./modes";

/**
 * Newsletters to read (Dec 21). One place to come back to, apart from anything that needs an answer.
 * - 'next' is what you picked (or a sender you always want); 'new' is what else came this week.
 * - What you didn't pick drops off after 7 days, so nothing piles up. What you picked yourself stays.
 * - In a block or a Focus, a newsletter is a task with the key read:<thread>, so blocks, Focus and holding
 *   pings all work the way they do for tasks.
 * Everything here tolerates the table not being there yet: Reading is simply empty.
 */

const TZ = "America/Los_Angeles";
const DAYS = 7;
export const validThread = (t: unknown): t is string => typeof t === "string" && /^[0-9a-zA-Z_-]{6,64}$/.test(t);

export type ReadItem = {
  thread: string; msgId: string | null; account: string | null; sender: string; from: string; title: string;
  url: string | null; webUrl: string | null; at: string; state: "new" | "next" | "done" | "hidden"; by: "you" | "always" | null;
  minutes: number | null; words: number | null; progress: number | null;
};
type Row = {
  thread_id: string; msg_id: string | null; account: string | null; sender: string; sender_name: string | null; subject: string | null;
  source_url: string | null; web_url: string | null; received_at: Date; state: ReadItem["state"]; added_by: ReadItem["by"];
  minutes: number | null; words: number | null; progress: number | null; position: number | null;
};
const COLS = "thread_id, msg_id, account, sender, sender_name, subject, source_url, web_url, received_at, state, added_by, minutes, words, progress, position";
const toItem = (r: Row): ReadItem => ({
  thread: r.thread_id, msgId: r.msg_id, account: r.account, sender: r.sender, from: r.sender_name || r.sender,
  title: r.subject?.trim() || `From ${r.sender_name || r.sender}`, url: r.source_url, webUrl: r.web_url, at: new Date(r.received_at).toISOString(),
  state: r.state, by: r.added_by, minutes: r.minutes, words: r.words, progress: r.progress,
});
export const readTask = (i: ReadItem): PickedTask => ({ key: READ + i.thread, title: i.title.slice(0, 200), url: `/read/${i.thread}`, minutes: i.minutes, source: i.from });

// ---- Senders that always come here ----------------------------------------------------------------------

export type Always = { sender: string; name: string; account: string | null; since: string };
/** Do you want to read this sender? `always` is yes, `never` is no thanks, and nobody else has been asked. Separate from whether they need you. */
export async function readingPrefs(): Promise<{ always: Always[]; never: Always[] }> {
  const [r] = await sql()<{ p: { always?: Always[]; never?: Always[] } | null }[]>`select reading_prefs as p from profiles where user_id = ${USER_ID}`.catch(() => []);
  return { always: (r?.p?.always ?? []).filter((a) => a?.sender), never: (r?.p?.never ?? []).filter((a) => a?.sender) };
}
export const alwaysList = async (): Promise<Always[]> => (await readingPrefs()).always;

/** "Always bring me The Generalist": every new issue goes to Reading and never to Needs you. */
export async function setAlways(a: { sender: string; name: string; account: string | null }, on: boolean) {
  const sender = a.sender.trim().toLowerCase();
  const prefs = await readingPrefs();
  const rest = prefs.always.filter((x) => x.sender !== sender);
  const always = on ? [...rest, { sender, name: a.name.slice(0, 80), account: a.account, since: new Date().toISOString() }] : rest;
  const db = sql();
  await db`update profiles set reading_prefs = coalesce(reading_prefs, '{}'::jsonb) || ${db.json({ always, ...(on ? { never: prefs.never.filter((x) => x.sender !== sender) } : {}) })} where user_id = ${USER_ID}`;
  if (on) {
    // The newest issue that's already here comes along; older ones stay where they are.
    await db`update reading set state = 'next', added_by = 'always' where id = (
      select id from reading where user_id = ${USER_ID} and sender = ${sender} and state in ('new', 'next') and received_at > now() - interval '7 days' order by received_at desc limit 1) and state = 'new'`;
  }
}

/** "No thanks": Reading stops suggesting this sender. You can still add an issue yourself. */
export async function setNever(a: { sender: string; name: string; account: string | null }, on: boolean) {
  const sender = a.sender.trim().toLowerCase();
  const prefs = await readingPrefs();
  const rest = prefs.never.filter((x) => x.sender !== sender);
  const never = on ? [...rest, { sender, name: a.name.slice(0, 80), account: a.account, since: new Date().toISOString() }] : rest;
  const db = sql();
  await db`update profiles set reading_prefs = coalesce(reading_prefs, '{}'::jsonb) || ${db.json({ never, ...(on ? { always: prefs.always.filter((x) => x.sender !== sender) } : {}) })} where user_id = ${USER_ID}`;
}

// ---- Which mail is a newsletter ---------------------------------------------------------------------------

export const PLATFORM = /@([\w-]+\.)*(substack\.com|beehiiv\.com|ghost\.io|buttondown\.(email|com)|kit\.com|convertkit\.com|every\.to)$/i;
// Bulk mail that isn't something to sit and read: automated senders, jobs, listings, shops, accounts.
const ROBOT = /^([\w.+-]*no-?reply|do-?not-?reply|notifications?|notify|alerts?|jobs?|jobalerts?|careers|billing|invoices?|receipts?|orders?|support|accounts?|service|security|updates-noreply|calendar|events?|reservations?)([+._-].*)?@/i;
const NOT_READING = /\b(job alerts?|new jobs?|jobs? for you|is hiring|open roles?|new listings?|price (drop|cut)|homes? for you|job listings?|opening at|remote jobs|for sale|recommendations for you|deal alert|\d+% off|sale ends|free shipping|your (order|receipt|invoice|statement|trip|booking|subscription)|payment|webinar|verify|password|release notes|changelog|product updates?|cloud updates)\b/i;
/** A reply, a receipt, a sale: mail from a newsletter's address that isn't an issue. */
export const notAnIssue = (subject: string | null, name?: string | null) => /^\s*(re|fwd?):/i.test(subject ?? "") || NOT_READING.test(`${name ?? ""} ${subject ?? ""}`);
export function looksLikeReading(m: { sender: string; name?: string | null; subject?: string | null; knownNewsletter?: boolean }) {
  if (ROBOT.test(m.sender) && !/@.*\bsubstack\.com$/i.test(m.sender)) return false;
  if (/^no-?reply@substack\.com$/i.test(m.sender)) return false;
  if (notAnIssue(m.subject ?? null, m.name)) return false;
  return PLATFORM.test(m.sender) || !!m.knownNewsletter;
}
/** Less writing than this is an announcement, not an issue. */
const MIN_WORDS = 200;

// ---- Reading the mail itself --------------------------------------------------------------------------------

export type GMsg = { id: string; threadId: string; labelIds?: string[]; internalDate?: string; payload?: { headers?: { name: string; value: string }[] } };
export const hdr = (m: GMsg, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? null;

export type Loaded = Article & { original: string | null; from: string | null; sender: string | null; subject: string | null; at: string | null; msgId: string | null };
/** One issue, as clean text to read, plus the email as sent for "See the original". Nothing changes in Gmail. */
export async function loadArticle(thread: string, account: string | null, msgId?: string | null, hint?: { subject?: string | null; from?: string | null }): Promise<Loaded | null> {
  const t = await gmail<{ messages?: GMsg[] }>(await acctFor(account), `threads/${encodeURIComponent(thread)}?format=full`);
  const msgs = t.messages ?? [];
  const m = msgs.find((x) => x.id === msgId) ?? [...msgs].reverse().find((x) => !x.labelIds?.includes("SENT")) ?? msgs[msgs.length - 1];
  if (!m) return null;
  const p = partsOf(m.payload as never);
  const html = p.html || textToHtml(p.plain);
  const from = hdr(m, "from");
  const subject = hdr(m, "subject");
  const name = from ? senderName(from) : null;
  const a = extractArticle(html, { subject: subject ?? hint?.subject, sender: name ?? hint?.from });
  return { ...a, original: safeHtml(html), from: name, sender: from ? bare(from) : null, subject, at: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null, msgId: m.id };
}
export const bare = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();

// ---- Keeping the list current ---------------------------------------------------------------------------------

type New = { thread: string; msgId: string | null; account: string | null; sender: string; name: string | null; subject: string | null; url: string | null; at: Date };
export async function put(n: New, state: "new" | "next", by: "you" | "always" | null) {
  await sql()`
    insert into reading (user_id, thread_id, msg_id, account, sender, sender_name, subject, source_url, received_at, state, added_by)
    values (${USER_ID}, ${n.thread}, ${n.msgId}, ${n.account}, ${n.sender}, ${n.name}, ${n.subject?.slice(0, 300) ?? null}, ${n.url}, ${n.at}, ${state}, ${by})
    on conflict (user_id, thread_id) do update set
      state = case when reading.state = 'new' then excluded.state else reading.state end,
      added_by = case when reading.state = 'new' then excluded.added_by else reading.added_by end`;
}

/**
 * Bring in this week's newsletters: the ones Brief Me already saw, plus a direct look in Gmail for the senders
 * you always want (Gmail files some of them under Promotions, which Brief Me otherwise leaves alone).
 * Runs off the minute poll, at most every 5 minutes.
 */
export async function syncReading(force = false) {
  const st = (await getIntegration<{ at?: number }>("reading").catch(() => null)) ?? {};
  if (!force && st.at && Date.now() - st.at < 5 * 60_000) return 0;
  const db = sql();
  if (!(await db`select 1 from reading limit 1`.then(() => true).catch(() => false))) return 0; // not set up yet
  await saveIntegration("reading", { at: Date.now() });
  const always = await alwaysList();

  const seen = await db<{ msg_id: string; dedupe_key: string; sender: string; sender_name: string | null; subject: string | null; account: string | null; source_url: string | null; created_at: Date; known: boolean }[]>`
    select s.msg_id, s.dedupe_key, s.sender, s.sender_name, s.subject, s.account, s.source_url, s.created_at,
      (exists (select 1 from seen_messages k where k.user_id = s.user_id and k.sender = s.sender and k.clear = 'newsletter')
        or exists (select 1 from cleanups c where c.user_id = s.user_id and c.sender = s.sender and c.kind = 'newsletter')) as known
    from seen_messages s
    where s.user_id = ${USER_ID} and s.provider = 'gmail' and s.dedupe_key like 'gmail:%' and s.sender is not null
      and s.created_at > now() - interval '7 days'
      -- A sender with more than one a day isn't a newsletter, whatever it was filed as.
      and (select count(*) from seen_messages v where v.user_id = s.user_id and v.sender = s.sender and v.created_at > now() - interval '7 days') <= 8
      and not exists (select 1 from reading r where r.user_id = s.user_id and r.thread_id = substr(s.dedupe_key, 7))
    order by s.created_at desc limit 400`;
  for (const s of seen) {
    const a = always.find((x) => x.sender === s.sender);
    if (!a && !looksLikeReading({ sender: s.sender, name: s.sender_name, subject: s.subject, knownNewsletter: s.known })) continue;
    const mine = !!a && new Date(s.created_at).getTime() >= Date.parse(a.since);
    await put({ thread: s.dedupe_key.slice(6), msgId: s.msg_id, account: s.account, sender: s.sender, name: s.sender_name, subject: s.subject, url: s.source_url, at: s.created_at }, mine ? "next" : "new", mine ? "always" : null);
  }

  for (const a of always) await pullSender(a).catch((e) => console.error("reading", a.sender, (e as Error).message));

  // How long each one takes, a few at a time. What turns out to be an announcement leaves the list.
  const todo = await db<Row[]>`select ${db.unsafe(COLS)} from reading where user_id = ${USER_ID} and words is null and state in ('new', 'next')
    and received_at > now() - interval '14 days' order by (state = 'next') desc, received_at desc limit 12`;
  await Promise.all([0, 1, 2].map(async (lane) => { for (let i = lane; i < todo.length; i += 3) await measure(todo[i]).catch((e) => console.error("reading measure", (e as Error).message)); }));
  return todo.length;
}

async function measure(r: Row) {
  const db = sql();
  const a = await loadArticle(r.thread_id, r.account, r.msg_id, { subject: r.subject, from: r.sender_name });
  if (!a) return;
  await db`update reading set words = ${a.words}, minutes = ${a.thin ? null : a.minutes}, web_url = ${a.webUrl},
      state = case when state = 'new' and ${a.words < MIN_WORDS} then 'hidden' else state end
    where user_id = ${USER_ID} and thread_id = ${r.thread_id}`;
}

async function pullSender(a: Always) {
  const accts = (await gmailAccounts()).filter((x) => !a.account || (x.email ?? "").toLowerCase() === a.account.toLowerCase());
  for (const acct of accts) {
    const q = `from:${a.sender} newer_than:${DAYS}d -in:sent -in:trash -in:spam`;
    const l = await gmail<{ messages?: { id: string; threadId: string }[] }>(acct.acct, `messages?maxResults=10&includeSpamTrash=false&q=${encodeURIComponent(q)}`);
    const ids = l.messages ?? [];
    if (!ids.length) continue;
    const have = new Set((await sql()<{ thread_id: string }[]>`select thread_id from reading where user_id = ${USER_ID} and thread_id = any(${ids.map((m) => m.threadId)})`).map((r) => r.thread_id));
    for (const m of ids.filter((x) => !have.has(x.threadId))) {
      const d = await gmail<GMsg>(acct.acct, `messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
      const from = hdr(d, "from") ?? a.sender;
      if (bare(from) !== a.sender) continue;
      const at = new Date(Number(d.internalDate) || Date.now());
      const mine = at.getTime() >= Date.parse(a.since);
      await put({ thread: m.threadId, msgId: m.id, account: acct.acct === "google" ? null : acct.email, sender: a.sender, name: senderName(from), subject: hdr(d, "subject"), url: threadUrl(m.threadId, acct.acct === "google" ? null : acct.email), at }, mine ? "next" : "new", mine ? "always" : null);
    }
  }
}

/** A new issue from a sender you always want: straight to Reading, no sorting. False when it should go the usual way. */
export async function takeForReading(item: Incoming): Promise<boolean> {
  if (item.provider !== "gmail" || /^\s*(re|fwd?):/i.test(item.subject ?? "")) return false;
  const sender = bare(item.from);
  if (!(await alwaysList()).some((a) => a.sender === sender)) return false;
  const [open] = await sql()`select 1 from loops where user_id = ${USER_ID} and dedupe_key = ${item.dedupeKey} and status in ('open', 'waiting', 'snoozed') limit 1`;
  if (open) return false;
  await put({ thread: item.dedupeKey.replace(/^gmail:/, ""), msgId: item.msgId, account: item.account ?? null, sender, name: senderName(item.from), subject: item.subject ?? null, url: item.sourceUrl, at: item.receivedAt ? new Date(item.receivedAt) : new Date() }, "next", "always");
  return true;
}

// ---- What's on the page ------------------------------------------------------------------------------------------

export type Suggested = ReadItem & { why: string };
const ptDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
function whenCame(iso: string, now = new Date()) {
  const d = new Date(iso);
  const h = Number(d.toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  if (ptDay(d) === ptDay(now)) return h < 6 ? "new last night" : h < 12 ? "new this morning" : "new today";
  if (ptDay(d) === ptDay(new Date(now.getTime() - 86_400_000))) return h >= 17 ? "new last night" : "new yesterday";
  return `came ${d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ })}`;
}

/** What you picked, in order. */
export async function upNext(): Promise<ReadItem[]> {
  const db = sql();
  const rows = await db<Row[]>`
    select ${db.unsafe(COLS)} from reading where user_id = ${USER_ID} and state = 'next'
      and (added_by = 'you' or received_at > now() - interval '7 days' or coalesce(progress, 0) > 0.05)
    order by position nulls last, created_at limit 40`.catch(() => []);
  return rows.map(toItem);
}

export async function readingPage() {
  const db = sql();
  const [next, rest, { always, never }, profile, history, out] = await Promise.all([
    upNext(),
    db<Row[]>`select ${db.unsafe(COLS)} from reading where user_id = ${USER_ID} and state = 'new' and received_at > now() - interval '7 days' order by received_at desc limit 80`.catch(() => []),
    readingPrefs(), getProfile(),
    db<{ sender: string; read: number; added: number; off: number }[]>`
      select sender,
        -- Read means opened: ticking one off a list to clear it leaves progress where it was (markRead).
        count(*) filter (where state = 'done' and progress >= 0.5)::int as read,
        count(*) filter (where added_by = 'you')::int as added,
        count(*) filter (where state = 'hidden' and coalesce(words, 1000) >= ${MIN_WORDS})::int as off
      from reading where user_id = ${USER_ID} group by sender`.catch(() => []),
    // "Keep out" is about Needs you. It also leaves their mail in the inbox, which isn't the same as wanting to read it.
    db<{ who: string }[]>`
      select unnest(array_append(aliases, key)) as who from knowledge
      where user_id = ${USER_ID} and status = 'confirmed' and priority = 'keep_out'`.catch(() => []),
  ]);
  const keptOut = new Set(out.map((o) => o.who.toLowerCase()));
  const keep = keepOf(profile);
  const past = new Map(history.map((h) => [h.sender, h]));
  const no = new Set(never.map((n) => n.sender));
  const scored = rest.map(toItem).filter((i) => !no.has(i.sender)).map((i) => {
    const h = past.get(i.sender);
    const kept = keep.has(i.sender) && !keptOut.has(i.sender);
    const read = h?.read ?? 0, added = h?.added ?? 0;
    const age = (Date.now() - Date.parse(i.at)) / 86_400_000;
    const score = (kept ? 4 : 0) + Math.min(4, Math.max(read, added) * 2) - (h?.off ?? 0) * 3 + (PLATFORM.test(i.sender) ? 1 : 0) + (i.minutes && i.minutes >= 3 ? 1 : 0) - age * 0.4;
    return { ...i, score, why: kept ? "you keep this one in your inbox" : read ? "you've read this one before" : added ? "you've added this one before" : whenCame(i.at) };
  });
  // One per sender, and only what has been measured, so a suggestion always opens to something worth reading.
  const might: Suggested[] = [];
  for (const s of [...scored].sort((a, b) => b.score - a.score)) {
    if (might.length >= 3) break;
    if (!s.minutes || s.score < -1 || might.some((m) => m.sender === s.sender)) continue;
    might.push(s);
  }
  const rows = scored.filter((s) => !might.some((m) => m.thread === s.thread)).map((s) => ({ ...s, why: whenCame(s.at) }));
  return { next, might, rest: rows as Suggested[], always, minutes: next.reduce((n, i) => n + (i.minutes ?? 0), 0) };
}

/** Everything that came this week, picked or not, newest first. The same issue sent to two of your inboxes shows once. */
export async function weekList(): Promise<ReadItem[]> {
  const rows = await sql()<Row[]>`
    select ${sql().unsafe(COLS)} from reading where user_id = ${USER_ID} and state <> 'hidden' and received_at > now() - interval '7 days'
    order by received_at desc limit 200`.catch(() => []);
  const same = (r: Row) => `${r.sender}|${(r.subject ?? r.thread_id).trim().toLowerCase()}`;
  // Read or picked in one inbox counts for its copy in the other.
  const best = new Map<string, Row>();
  const rank = { done: 3, next: 2, new: 1, hidden: 0 };
  for (const r of rows) { const b = best.get(same(r)); if (!b || rank[r.state] > rank[b.state]) best.set(same(r), r); }
  return rows.filter((r) => best.get(same(r)) === r && r.state !== "done").map(toItem);
}

/** What Focus and Away offer to read: the one to open first, then your picks and a few you might like. */
export type ModeReading = { first: ReadItem | null; next: ReadItem[]; might: ReadItem[] };
export async function modeReading(): Promise<ModeReading> {
  const p = await readingPage();
  // One you're partway through comes first, picked or not.
  const halfway = (i: ReadItem) => (i.progress ?? 0) > 0.05 && (i.progress ?? 0) < 0.95;
  const started = [...p.next, ...p.might, ...p.rest].filter(halfway);
  const next = [...started, ...p.next.filter((i) => !halfway(i))].slice(0, 12);
  const might = p.might.filter((i) => !halfway(i));
  return { first: next[0] ?? might[0] ?? null, next, might };
}

export async function getRead(thread: string): Promise<ReadItem | null> {
  const db = sql();
  const [r] = await db<Row[]>`select ${db.unsafe(COLS)} from reading where user_id = ${USER_ID} and thread_id = ${thread}`.catch(() => []);
  return r ? toItem(r) : null;
}

// ---- Changing it ----------------------------------------------------------------------------------------------------

/** Read later on any email: from Behind the scenes (gmail:<msg>), an item in triage or the brief (its id), or Reading itself. */
export type ReadRef = { thread?: string; mail?: string; loop?: string };
export async function addToReading(ref: ReadRef): Promise<ReadItem> {
  const db = sql();
  let n: New | null = null;
  if (ref.thread) {
    if (!validThread(ref.thread)) throw new Error("That one is gone");
    const have = await getRead(ref.thread);
    if (!have) throw new Error("That one is gone");
    n = { thread: have.thread, msgId: have.msgId, account: have.account, sender: have.sender, name: have.from, subject: have.title, url: have.url, at: new Date(have.at) };
  } else if (ref.mail) {
    const id = ref.mail.replace(/^gmail:/, "");
    const [s] = await db<{ dedupe_key: string; sender: string | null; sender_name: string | null; subject: string | null; account: string | null; source_url: string | null; created_at: Date }[]>`
      select dedupe_key, sender, sender_name, subject, account, source_url, created_at from seen_messages where user_id = ${USER_ID} and provider = 'gmail' and msg_id = ${id}`;
    if (s?.dedupe_key?.startsWith("gmail:")) n = { thread: s.dedupe_key.slice(6), msgId: id, account: s.account, sender: s.sender ?? "", name: s.sender_name, subject: s.subject, url: s.source_url, at: s.created_at };
  } else if (ref.loop) {
    const [l] = await db<{ dedupe_key: string | null; title: string; counterparty: string | null; source_url: string | null; context: { account?: string } | null; first_seen_at: Date }[]>`
      select dedupe_key, title, counterparty, source_url, context, first_seen_at from loops where id = ${ref.loop} and user_id = ${USER_ID}`;
    if (l?.dedupe_key?.startsWith("gmail:")) {
      const thread = l.dedupe_key.slice(6);
      const account = l.context?.account ?? null;
      const [s] = await db<{ sender: string | null; sender_name: string | null; subject: string | null }[]>`
        select sender, sender_name, subject from seen_messages where user_id = ${USER_ID} and dedupe_key = ${l.dedupe_key} order by created_at desc limit 1`;
      const a = s?.sender ? null : await loadArticle(thread, account).catch(() => null);
      n = { thread, msgId: null, account, sender: s?.sender ?? a?.sender ?? "", name: s?.sender_name ?? a?.from ?? l.counterparty, subject: s?.subject ?? a?.subject ?? l.title, url: l.source_url, at: l.first_seen_at };
    }
  }
  if (!n) throw new Error("Only email can go to Reading for now");
  const [last] = await db<{ p: number | null }[]>`select max(position) as p from reading where user_id = ${USER_ID} and state = 'next'`;
  await put(n, "next", "you");
  await db`update reading set state = 'next', added_by = case when state = 'next' and added_by = 'always' then 'always' else 'you' end, done_at = null,
      position = coalesce(case when state = 'next' then position end, ${(last?.p ?? 0) + 1})
    where user_id = ${USER_ID} and thread_id = ${n.thread}`;
  const [r] = await db<Row[]>`select ${db.unsafe(COLS)} from reading where user_id = ${USER_ID} and thread_id = ${n.thread}`;
  if (r.words == null) { await measure(r).catch(() => null); return (await getRead(n.thread)) ?? toItem(r); }
  return toItem(r);
}

/** Read later on something in Needs you: it's in Reading now, so it stops asking for you. */
export async function leaveNeeds(loop: string) {
  await sql()`update loops set status = 'closed', closed_at = now(), closed_reason = 'Done (you moved it to Reading)'
    where id = ${loop} and user_id = ${USER_ID} and status in ('open', 'waiting', 'snoozed')`;
}

/** Mail from this sender is a newsletter, not a person writing to you. */
export async function fromNewsletter(i: ReadItem) {
  const [k] = await sql()<{ known: boolean }[]>`
    select (exists (select 1 from seen_messages where user_id = ${USER_ID} and sender = ${i.sender} and clear = 'newsletter')
      or exists (select 1 from cleanups where user_id = ${USER_ID} and sender = ${i.sender} and kind = 'newsletter')) as known`;
  return looksLikeReading({ sender: i.sender, name: i.from, knownNewsletter: !!k?.known });
}

/** × on a pick, or Undo: back to the rest of the week. Taking off something from the rest hides it. */
export async function setReadState(thread: string, state: "new" | "next" | "hidden") {
  // Mail that isn't a newsletter was only here because you put it here, so taking it off takes it off.
  if (state === "new") { const i = await getRead(thread); if (i && ((i.words ?? MIN_WORDS) < MIN_WORDS || !(await fromNewsletter(i)))) state = "hidden"; }
  await sql()`update reading set state = ${state}, added_by = ${state === "next" ? "you" : null}, position = null, done_at = null where user_id = ${USER_ID} and thread_id = ${thread}`;
}

export async function finishRead(thread: string, done: boolean) {
  const db = sql();
  if (done) {
    const [r] = await db<{ account: string | null }[]>`update reading set state = 'done', done_at = now(), progress = 1 where user_id = ${USER_ID} and thread_id = ${thread} returning account`;
    // Read here is read in Gmail too. After the answer, so the next one opens right away.
    if (r) after(() => markThreadRead(thread, r.account).catch((e) => console.error("reading gmail", (e as Error).message)));
  } else {
    // Keep for later: it stays picked, behind the others.
    const [last] = await db<{ p: number | null }[]>`select max(position) as p from reading where user_id = ${USER_ID} and state = 'next'`;
    await db`update reading set state = 'next', added_by = coalesce(added_by, 'you'), position = ${(last?.p ?? 0) + 1} where user_id = ${USER_ID} and thread_id = ${thread}`;
  }
}

/** What a newsletter was before it was marked read from a list, so Undo puts it back exactly there. */
export type WasRead = { state: "new" | "next"; by: ReadItem["by"]; position: number | null; progress: number | null; unread: string[] };
/** The circle on a row: read, without opening it, so progress stays put and it doesn't count as liking the sender. Gmail follows; when it can't, it's still read here. */
export async function markRead(thread: string): Promise<{ was: WasRead; gmail: boolean }> {
  const db = sql();
  const [r] = await db<Row[]>`select ${db.unsafe(COLS)} from reading where user_id = ${USER_ID} and thread_id = ${thread}`;
  if (!r) throw new Error("That one is gone");
  await db`update reading set state = 'done', done_at = now() where user_id = ${USER_ID} and thread_id = ${thread}`;
  const s = await sitting();
  if (s.tasks.some((t) => t.key === READ + thread)) await (await import("./modes")).workingAlsoDone(READ + thread, null);
  const unread = await markThreadRead(thread, r.account).catch((e) => { console.error("reading gmail", (e as Error).message); return null; });
  return { was: { state: r.state === "next" ? "next" : "new", by: r.added_by, position: r.position, progress: r.progress, unread: unread ?? [] }, gmail: !!unread };
}
export async function undoMarkRead(thread: string, was: WasRead): Promise<{ gmail: boolean }> {
  const [r] = await sql()<{ account: string | null }[]>`
    update reading set state = ${was.state}, added_by = ${was.by}, position = ${was.position}, progress = ${was.progress}, done_at = null
    where user_id = ${USER_ID} and thread_id = ${thread} returning account`;
  if (!r) throw new Error("That one is gone");
  await (await import("./modes")).workingUndo(READ + thread, null);
  const gmail = await markMessagesUnread(was.unread, r.account).then(() => true).catch((e) => { console.error("reading gmail", (e as Error).message); return false; });
  return { gmail };
}

export async function saveProgress(thread: string, p: number) {
  await sql()`update reading set progress = ${Math.max(0, Math.min(1, p))} where user_id = ${USER_ID} and thread_id = ${thread} and state <> 'done'`.catch(() => null);
}

// ---- The sitting: a Focus whose tasks are newsletters ------------------------------------------------------------------

export type Sitting = {
  live: boolean; until: string | null; block: string | null;
  /** The newsletters in this sitting, in order, and which are done. */
  tasks: PickedTask[]; done: string[];
  /** Anything else this Focus holds, so finishing the last newsletter goes back to it. */
  others: number;
};
export async function sitting(): Promise<Sitting> {
  const none: Sitting = { live: false, until: null, block: null, tasks: [], done: [], others: 0 };
  const mode = activeMode(await getProfile());
  if (mode !== "focus") return none;
  const [{ getWorking }, { heldToday }] = await Promise.all([import("./modes"), import("./blocks")]);
  const [w, held, [s]] = await Promise.all([
    getWorking(), heldToday().catch(() => []),
    sql()<{ planned_until: Date | null }[]>`select planned_until from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1`,
  ]);
  if (!s) return none;
  const now = Date.now();
  const block = held.find((h) => h.mode === "focus" && h.started && Date.parse(h.start) <= now && Date.parse(h.end) > now) ?? null;
  const all: PickedTask[] = [...(block?.tasks ?? [])];
  for (const t of w?.picked ?? []) if (!all.some((x) => x.key === t.key)) all.push(t);
  if (w?.key && isReadKey(w.key) && !all.some((x) => x.key === w.key)) all.push({ key: w.key, title: w.title, url: w.url ?? null, minutes: null, source: w.source ?? null });
  // Marked read from a list before its block came up: it's done here too.
  const reads = all.filter((t) => isReadKey(t.key)).map((t) => threadOfKey(t.key));
  const read = reads.length ? await sql()<{ thread_id: string }[]>`select thread_id from reading where user_id = ${USER_ID} and state = 'done' and thread_id = any(${reads})`.catch(() => []) : [];
  const done = [...new Set([...(w?.done ?? []), ...read.map((r) => READ + r.thread_id)])];
  const left = (t: PickedTask) => !done.includes(t.key) && !done.includes(t.title);
  return { live: true, until: s.planned_until ? new Date(s.planned_until).toISOString() : null, block: block?.id ?? null, tasks: all.filter((t) => isReadKey(t.key)), done, others: all.filter((t) => !isReadKey(t.key) && left(t)).length };
}

/** Where home should go while you're reading: the newsletter you're on. Null when this Focus is about something else. */
export async function readingNow(): Promise<string | null> {
  const { getWorking } = await import("./modes");
  const [s, w] = await Promise.all([sitting(), getWorking()]);
  const left = s.tasks.filter((t) => !s.done.includes(t.key));
  if (!s.live || !left.length) return null;
  if (isReadKey(w?.key) && left.some((t) => t.key === w!.key)) return threadOfKey(w!.key!);
  return s.others || (w?.title && !w.none) ? null : threadOfKey(left[0].key);
}

/** Start reading, or Read now: a Focus with these newsletters in it, so pings are held the same way. */
export async function startSitting(threads: string[]) {
  const items = (await Promise.all(threads.filter(validThread).slice(0, 12).map(getRead))).filter((i): i is ReadItem => !!i);
  if (!items.length) throw new Error("Pick something to read first");
  const { setPicked, setWorking, getWorking, smartDefault } = await import("./modes");
  const mode = activeMode(await getProfile());
  // Away stays Away: reading there doesn't start a Focus.
  if (mode && mode !== "focus") return items[0].thread;
  const tasks = items.map(readTask);
  if (mode === "focus") {
    // Already in Focus: they join it, and the first one opens.
    const w = await getWorking();
    const cur: PickedTask[] = w?.title && !w.none ? [{ key: w.key || `own:${w.title}`, title: w.title, url: w.url ?? null, minutes: null, source: w.source ?? null }] : [];
    const have = w?.picked?.length ? w.picked : cur;
    await setPicked([...have, ...tasks.filter((t) => !have.some((h) => h.key === t.key))].slice(0, 12));
  } else {
    const need = tasks.reduce((n, t) => n + (t.minutes ?? 8), 0);
    // Until the next call at the latest; otherwise about as long as they take, with a little room.
    const { focus } = await smartDefault();
    const until = new Date(Math.min(focus.until.getTime(), Date.now() + Math.max(15, Math.ceil((need * 1.15) / 5) * 5) * 60_000));
    await sql()`update profiles set mode = 'focus', mode_until = ${until} where user_id = ${USER_ID}`;
    const { startAway } = await import("./away");
    await startAway("focus", until, true);
    await import("./slackstatus").then((m) => m.slackGoQuiet("focus", until)).catch(() => null);
    await setPicked(tasks);
  }
  await setWorking({ title: tasks[0].title, key: tasks[0].key, source: tasks[0].source, url: tasks[0].url });
  return items[0].thread;
}

/** Done, Keep for later, or a jump in the left list: move the sitting on. Returns the next newsletter in it, if any. */
export async function moveOn(thread: string, how: "done" | "later"): Promise<{ next: string | null; others: number }> {
  const key = READ + thread;
  const [s, picks] = await Promise.all([sitting(), upNext()]);
  await finishRead(thread, how === "done");
  // Not part of a sitting (Away, a break from a Focus task, or just reading): on to the next pick. The mode and its tasks stay as they are.
  if (!s.live || !s.tasks.some((t) => t.key === key)) {
    const at = picks.findIndex((i) => i.thread === thread);
    const left = [...picks.slice(at + 1), ...picks.slice(0, Math.max(0, at))];
    return { next: left[0]?.thread ?? null, others: 0 };
  }
  const modes = await import("./modes");
  if (how === "done") await modes.workingAlsoDone(key, null);
  else {
    const w = await modes.getWorking();
    await modes.setPicked((w?.picked ?? []).filter((t) => t.key !== key));
    if (s.block) {
      const b = await import("./blocks");
      await b.setBlockTasks(s.block, (await b.heldToday()).find((h) => h.id === s.block)?.tasks.map((t) => t.key).filter((k) => k !== key) ?? []).catch(() => null);
    }
    if (w?.key === key) await modes.workingDone(key);
  }
  // From the one you were on, forward; then whatever you skipped over.
  const at = s.tasks.findIndex((t) => t.key === key);
  const left = [...s.tasks.slice(at + 1), ...s.tasks.slice(0, Math.max(0, at))].filter((t) => t.key !== key && !s.done.includes(t.key));
  const next = left[0] ?? null;
  if (next) await modes.setWorking({ title: next.title, key: next.key, source: next.source, url: next.url });
  return { next: next ? threadOfKey(next.key) : null, others: s.others };
}

/** Opened one (from the left list, or a link): it's what you're on now. "If you want more" adds it to the sitting. */
export async function readingOn(thread: string, add = false) {
  const s = await sitting();
  if (!s.live) return;
  const i = await getRead(thread);
  if (!i) return;
  const t = readTask(i);
  const modes = await import("./modes");
  if (!s.tasks.some((x) => x.key === t.key)) {
    if (!add) return;
    if (s.block) await (await import("./blocks")).addBlockTask(s.block, t);
    const w = await modes.getWorking();
    await modes.setPicked([...(w?.picked ?? []), t].slice(0, 12));
  }
  if (!add) await modes.setWorking({ title: t.title, key: t.key, source: t.source, url: t.url });
}

/** Today's next reading or open block this could go in: "Put it in today's 3:00 block". */
export async function nextReadingBlock(): Promise<{ id: string; at: string } | null> {
  const { heldToday } = await import("./blocks");
  const now = Date.now();
  const all = (await heldToday().catch(() => [])).filter((h) => h.mode === "focus" && Date.parse(h.start) > now);
  const h = all.find((x) => x.tasks.some((t) => isReadKey(t.key))) ?? all.find((x) => !x.tasks.length) ?? all[0];
  return h ? { id: h.id, at: new Date(h.start).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ (AM|PM)$/, "") } : null;
}
export async function addToBlock(thread: string, block: string) {
  const i = await getRead(thread);
  if (!i) throw new Error("That one is gone");
  return (await import("./blocks")).addBlockTask(block, readTask(i));
}

/** Forward from the reader uses the same composer as everywhere else, which works on an item. This makes a quiet one. */
export async function forwardItem(thread: string): Promise<string> {
  const i = await getRead(thread);
  if (!i) throw new Error("That one is gone");
  const db = sql();
  const key = `gmail:${thread}`;
  const [have] = await db<{ id: string }[]>`select id from loops where user_id = ${USER_ID} and dedupe_key = ${key} limit 1`;
  if (have) return have.id;
  const [l] = await db<{ id: string }[]>`
    insert into loops (user_id, kind, title, counterparty, source, source_url, dedupe_key, status, urgency, context)
    values (${USER_ID}, 'fyi', ${i.title}, ${i.from}, 'gmail', ${i.url}, ${key}, 'dropped', 'later', ${db.json({ account: i.account, reading: true })}) returning id`;
  return l.id;
}
