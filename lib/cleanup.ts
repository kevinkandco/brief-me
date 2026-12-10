import { getProfile, sql, USER_ID } from "./db";
import { archiveThread, canArchive, clearedSearchUrl, gmailAccounts, unarchiveThread } from "./gmail";
import type { Incoming, Verdict } from "./realtime";

/**
 * Inbox cleanup. Brief Me takes bulk mail (newsletters, receipts, automated notices, promos) out of the
 * Gmail inbox so the inbox is only what needs Kevin. Rules:
 * - Archive only, plus a "Brief Me/Cleared" label. Never delete, never mark read, never send.
 * - Rules, not one-by-one taps (Kevin, Dec 7): he turns on the kinds of bulk mail I may clear (newsletters,
 *   notices, receipts, promos) and only picks exceptions, senders to always keep. Mode 'earn' (shown as
 *   "Clean up by type") applies the rules; 'suggest' only lists; 'off' leaves the inbox alone.
 * - Undo for 7 days. Keeping a sender also puts back what I archived from them.
 * - Always say who moved it: "You archived" vs "Brief Me archived". Undo puts it back in the inbox.
 */

export const TRUST_AFTER = 3;
export const UNDO_DAYS = 7;

export type Rules = Record<CleanupKind, boolean>;
export const DEFAULT_RULES: Rules = { newsletter: true, notification: true, receipt: true, promo: true, other: false };
type InboxProfile = { inbox_cleanup?: string; inbox_rules?: Partial<Rules> | null; inbox_keep?: string[] | null };
export const rulesOf = (p: unknown): Rules => ({ ...DEFAULT_RULES, ...((p as InboxProfile).inbox_rules ?? {}) });
export const archiveSenders = (p: unknown): Set<string> => new Set(((p as { inbox_archive?: string[] }).inbox_archive ?? []).map((x) => x.toLowerCase()));
export const keepOf = (p: unknown): Set<string> => new Set(((p as InboxProfile).inbox_keep ?? []).map((x) => x.toLowerCase()));

export type CleanupKind = "newsletter" | "receipt" | "notification" | "promo" | "other";
export type Cleanup = {
  id: string; account: string | null; thread_id: string; sender: string; sender_name: string | null; subject: string | null;
  kind: CleanupKind; reason: string | null; status: "suggested" | "archived" | "kept" | "undone";
  archived_by: "kevin" | "brief_me" | null; source_url: string | null; created_at: Date; acted_at: Date | null;
};

const bare = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
const nameOf = (from: string) => from.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim() || null;

/** Has Kevin approved this sender enough, and never kept or undone one of theirs? */
export async function senderTrusted(sender: string): Promise<boolean> {
  const [r] = await sql()<{ ok: number; no: number }[]>`
    select count(*) filter (where status = 'archived' and archived_by = 'kevin')::int as ok,
           count(*) filter (where status in ('kept', 'undone'))::int as no
    from cleanups where user_id = ${USER_ID} and sender = ${sender}`;
  return !!r && r.no === 0 && r.ok >= TRUST_AFTER;
}

/**
 * Called by the live path for mail the classifier marked clearable. Records a suggestion, or archives it
 * when the sender has earned it. Returns true when the item is accounted for here (no loop needed).
 */
export async function considerCleanup(item: Incoming, v: Verdict): Promise<boolean> {
  const profile = await getProfile();
  const mode = (profile as { inbox_cleanup?: string }).inbox_cleanup ?? "earn";
  if (mode === "off" || !v.clear) return false;
  const threadId = item.dedupeKey.replace(/^gmail:/, "");
  const db = sql();
  // Something Kevin is already tracking in this thread stays put.
  const [open] = await db`select 1 from loops where user_id = ${USER_ID} and dedupe_key = ${item.dedupeKey} and status in ('open','waiting','snoozed') limit 1`;
  if (open) return false;
  // Kevin already said leave this thread in the inbox.
  const [prior] = await db<{ status: string }[]>`select status from cleanups where user_id = ${USER_ID} and thread_id = ${threadId}`;
  if (prior && (prior.status === "kept" || prior.status === "undone")) return true;

  const sender = bare(item.from);
  // A sender Kevin always keeps: note it, leave it in the inbox.
  if (keepOf(profile).has(sender)) {
    await db`
      insert into cleanups (user_id, account, thread_id, msg_id, sender, sender_name, subject, kind, reason, status, source_url, acted_at)
      values (${USER_ID}, ${item.account ?? null}, ${threadId}, ${item.msgId}, ${sender}, ${nameOf(item.from)}, ${item.subject ?? null}, ${v.clear}, ${v.why}, 'kept', ${item.sourceUrl}, now())
      on conflict (user_id, thread_id) do nothing`;
    return true;
  }
  const always = archiveSenders(profile).has(sender);
  const auto = (mode === "earn" && rulesOf(profile)[v.clear] || always) && (await canArchive(item.account));
  if (auto) await archiveThread(threadId, item.account);
  await db`
    insert into cleanups (user_id, account, thread_id, msg_id, sender, sender_name, subject, kind, reason, status, archived_by, source_url, acted_at)
    values (${USER_ID}, ${item.account ?? null}, ${threadId}, ${item.msgId}, ${sender}, ${nameOf(item.from)}, ${item.subject ?? null},
            ${v.clear}, ${v.why}, ${auto ? "archived" : "suggested"}, ${auto ? "brief_me" : null}, ${item.sourceUrl}, ${auto ? new Date() : null})
    on conflict (user_id, thread_id) do update set
      msg_id = excluded.msg_id, subject = excluded.subject, reason = excluded.reason,
      status = case when cleanups.status = 'archived' then 'archived' else excluded.status end,
      archived_by = coalesce(cleanups.archived_by, excluded.archived_by),
      acted_at = coalesce(excluded.acted_at, cleanups.acted_at), created_at = now()`;
  return true;
}

/** What the brief shows: suggestions waiting on Kevin and what left the inbox in the last few days. */
export async function inboxState() {
  const db = sql();
  const profile = await getProfile();
  const mode = ((profile as { inbox_cleanup?: string }).inbox_cleanup ?? "earn") as "off" | "suggest" | "earn";
  const rows = await db<Cleanup[]>`
    select * from cleanups where user_id = ${USER_ID}
      and (status = 'suggested' or (status = 'archived' and acted_at > now() - make_interval(days => ${UNDO_DAYS})))
    order by created_at desc limit 200`.catch(() => null);
  if (!rows) return null; // migration 0010 not applied yet
  const accounts = await gmailAccounts().catch(() => []);
  const trusted = await db<{ sender: string }[]>`
    select sender from cleanups where user_id = ${USER_ID} group by sender
    having count(*) filter (where status in ('kept','undone')) = 0
       and count(*) filter (where status = 'archived' and archived_by = 'kevin') >= ${TRUST_AFTER}`;
  const canAll = accounts.length > 0 && accounts.every((a) => a.canArchive);
  const rules = rulesOf(profile), keep = keepOf(profile);
  // Archives Kevin approved before Gmail allowed it: do them now that it does. (The rest of the backlog
  // waits for his one "Clear these now" tap, so he can pick exceptions first; new mail follows the rules.)
  const pending = rows.filter((r) => r.status === "suggested" && !keep.has(r.sender) && r.archived_by === "kevin");
  if (pending.length && accounts.some((a) => a.canArchive)) {
    const { after } = await import("next/server");
    after(async () => { for (const r of pending.slice(0, 60)) await applyRule(r).catch(() => null); });
  }
  return {
    mode, rules, keep: [...keep],
    suggested: rows.filter((r) => r.status === "suggested"),
    archived: rows.filter((r) => r.status === "archived"),
    trusted: trusted.map((t) => t.sender),
    canArchive: canAll,
    needsReconnect: accounts.filter((a) => !a.canArchive).map((a) => a.email ?? "Gmail"),
    findUrl: clearedSearchUrl(null),
    findUrls: accounts.map((a, i) => ({ email: a.email, url: clearedSearchUrl(i === 0 ? null : a.email) })),
  };
}

async function get(id: string) {
  const [r] = await sql()<Cleanup[]>`select * from cleanups where id = ${id} and user_id = ${USER_ID}`;
  if (!r) throw new Error("That item is gone");
  return r;
}

/**
 * Kevin tapped Archive on a suggestion. This is the grade that earns a sender autonomy. If Gmail hasn't
 * given archive permission yet, his yes is saved (still in the inbox) and carried out once it has.
 */
export async function approveCleanup(id: string) {
  const r = await get(id);
  if (r.status === "archived") return { ok: true };
  if (!(await canArchive(r.account))) {
    await sql()`update cleanups set archived_by = 'kevin', acted_at = now() where id = ${id} and status = 'suggested'`;
    return { ok: true, pending: true };
  }
  await archiveThread(r.thread_id, r.account);
  await sql()`update cleanups set status = 'archived', archived_by = 'kevin', acted_at = now() where id = ${id}`;
  return { ok: true };
}

/** Archive one waiting thread under Kevin's rules (or his earlier tap). Who moved it stays honest. */
async function applyRule(r: Cleanup) {
  if (!(await canArchive(r.account))) return;
  await archiveThread(r.thread_id, r.account);
  await sql()`update cleanups set status = 'archived', archived_by = coalesce(archived_by, 'brief_me'), acted_at = now() where id = ${r.id} and status = 'suggested'`;
}

/** "Clear these now": archive everything waiting that the rules cover, except kept senders. */
export async function clearBacklog() {
  const p = await getProfile();
  const rules = rulesOf(p), keep = keepOf(p);
  const rows = await sql()<Cleanup[]>`select * from cleanups where user_id = ${USER_ID} and status = 'suggested' order by created_at desc limit 200`;
  let n = 0;
  for (const r of rows) {
    if (keep.has(r.sender) || !rules[r.kind]) continue;
    if (!(await canArchive(r.account))) continue;
    await archiveThread(r.thread_id, r.account);
    // He tapped it, so it reads "you archived it".
    await sql()`update cleanups set status = 'archived', archived_by = 'kevin', acted_at = now() where id = ${r.id} and status = 'suggested'`;
    n++;
  }
  return n;
}

/** Turn a kind of bulk mail on or off. */
export async function setInboxRule(kind: CleanupKind, on: boolean) {
  const p = await getProfile();
  const next = { ...rulesOf(p), [kind]: on };
  await sql()`update profiles set inbox_rules = ${sql().json(next)} where user_id = ${USER_ID}`;
  return next;
}

/**
 * Always keep (or stop keeping) a sender in the inbox. Keeping one also puts back whatever I archived from
 * them in the last 7 days, so the exception is real right away.
 */
export async function setInboxKeep(sender: string, on: boolean) {
  const s = sender.toLowerCase();
  const db = sql();
  if (on) {
    await db`update profiles set inbox_keep = array_append(array_remove(inbox_keep, ${s}), ${s}) where user_id = ${USER_ID}`;
    const back = await db<Cleanup[]>`select * from cleanups where user_id = ${USER_ID} and sender = ${s} and status = 'archived' and acted_at > now() - make_interval(days => ${UNDO_DAYS})`;
    for (const r of back) await undoCleanup(r.id).catch(() => null);
  } else {
    await db`update profiles set inbox_keep = array_remove(inbox_keep, ${s}) where user_id = ${USER_ID}`;
  }
  return { ok: true };
}

/** Kevin said leave it in the inbox. Nothing in Gmail changes; this sender stops being auto-archived. */
export async function keepCleanup(id: string) {
  await get(id);
  await sql()`update cleanups set status = 'kept', archived_by = null, acted_at = now() where id = ${id} and user_id = ${USER_ID}`;
  return { ok: true };
}

/** Put an archived thread back in the inbox and drop the label. Also resets that sender's earned trust. */
export async function undoCleanup(id: string) {
  const r = await get(id);
  if (r.status === "archived") await unarchiveThread(r.thread_id, r.account);
  await sql()`update cleanups set status = 'undone', acted_at = now() where id = ${id}`;
  return { ok: true };
}

export async function setCleanupMode(mode: string) {
  if (!["off", "suggest", "earn"].includes(mode)) return;
  await sql()`update profiles set inbox_cleanup = ${mode} where user_id = ${USER_ID}`;
}

export const KIND_LABEL: Record<CleanupKind, string> = { newsletter: "Newsletter", receipt: "Receipt", notification: "Notice", promo: "Promo", other: "Bulk mail" };
