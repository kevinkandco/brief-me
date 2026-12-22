import { getProfile, sql, USER_ID } from "./db";
import { archiveThread, canArchive, unarchiveThread } from "./gmail";
import { loadThread, type Original } from "./original";
import { archiveSenders, keepOf, KIND_LABEL, type CleanupKind } from "./cleanup";
import { keptOut } from "./kept";
import { reasonLine } from "./callline";

/**
 * Behind the scenes (Paper "Behind the scenes FYI (Dec 10)", Pa12). One FYI section at the end of the brief
 * replaces "Handled quietly", Inbox cleanup, Resolved, You sent and Kept out. Every email the live path kept
 * out carries a needs-you score (0-100, 60 reaches the brief), which only draws the strip. What Kevin reads is the
 * reason, in plain words, and Wrong call is how he changes it (lib/calls.ts, Paper Pa1Z).
 */

export const BRIEF_LINE = 60;
export const CLOSE_FROM = 40;

export type KeptMail = {
  id: string; provider: string; msgId: string; thread: string | null; account: string | null;
  sender: string; senderName: string; subject: string | null; snippet: string | null; url: string | null;
  score: number; why: string; kind: string | null;
  at: string; state: "archived" | "inbox"; reviewed: string | null;
};

export type SenderGroup = { sender: string; name: string; n: number; score: number; last: string; archived: number; ids: string[] };

export type Fyi = {
  since: string;
  kept: number;
  archived: number;
  scores: number[];
  senders: SenderGroup[];
  mails: Record<string, KeptMail>;
  legacy: { summary: string; at: string }[];
  waiting: number;
};

type Row = {
  provider: string; msg_id: string; dedupe_key: string | null; account: string | null; sender: string | null; sender_name: string | null;
  subject: string | null; snippet: string | null; source_url: string | null; score: number | null; reasons: { pts: number; text: string }[] | null;
  why: string | null; clear: string | null; created_at: Date; reviewed: string | null; loop_id: string | null; cstatus: string | null;
};

const threadOf = (k: string | null) => (k?.startsWith("gmail:") ? k.slice(6) : null);
const mailId = (r: { provider: string; msg_id: string }) => `${r.provider}:${r.msg_id}`;

/** What Brief Me kept out since `since` (the brief, else the last day), scored and grouped. Null before migration 0018. */
export async function loadFyi(since: Date | null): Promise<Fyi | null> {
  const from = since ?? new Date(Date.now() - 24 * 3600_000);
  const db = sql();
  const rows = await db<Row[]>`
    select s.provider, s.msg_id, s.dedupe_key, s.account, s.sender, s.sender_name, s.subject, s.snippet, s.source_url, s.score, s.reasons,
           s.why, s.clear, s.created_at, s.reviewed, s.loop_id, c.status as cstatus
    from seen_messages s
    left join cleanups c on c.user_id = s.user_id and s.dedupe_key like 'gmail:%' and c.thread_id = substr(s.dedupe_key, 7)
    where s.user_id = ${USER_ID} and s.bucket = 'noise' and s.sender is not null and s.created_at > ${from}
    order by s.created_at desc limit 600`.catch(() => null);
  if (!rows) return null;
  const [arch] = await db<{ n: number }[]>`
    select count(*)::int as n from cleanups where user_id = ${USER_ID} and status = 'archived' and acted_at > ${from}`.catch(() => [{ n: 0 }]);
  const [wait] = await db<{ n: number }[]>`
    select count(*)::int as n from cleanups where user_id = ${USER_ID} and status = 'suggested'`.catch(() => [{ n: 0 }]);
  // What you said about a sender beats how the sorter put it.
  const [{ readingPrefs }, told] = await Promise.all([
    import("./reading"),
    db<{ who: string; at: Date | null }[]>`
      select unnest(array_append(aliases, key)) as who, decided_at as at from knowledge
      where user_id = ${USER_ID} and status = 'confirmed' and priority = 'keep_out'`.catch(() => []),
  ]);
  const toldOut = new Map(told.map((t) => [t.who.toLowerCase(), t.at]));
  const never = new Set((await readingPrefs()).never.map((n) => n.sender));
  const reason = (r: Row) => {
    const s = (r.sender ?? "").toLowerCase();
    if (toldOut.has(s)) { const at = toldOut.get(s); return `You told me to keep these out${at ? ` on ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" })}` : ""}.`; }
    if (never.has(s)) return "Newsletter. You didn't want it in Reading.";
    return reasonLine(r.why, false) ?? "Nothing in it needs you.";
  };
  // Before Dec 22 the judge kept mail out without changing the sorter's score, so those rows still say 55 or 70.
  const scoreOf = (r: Row) => (r.loop_id && !r.reasons?.length && (r.score ?? 0) >= CLOSE_FROM ? 20 : Math.min(r.score ?? 10, BRIEF_LINE - 1));
  const mails: Record<string, KeptMail> = {};
  const list = rows.map((r): KeptMail => {
    const m: KeptMail = {
      id: mailId(r), provider: r.provider, msgId: r.msg_id, thread: threadOf(r.dedupe_key), account: r.account,
      sender: r.sender ?? "", senderName: r.sender_name || r.sender || "Someone", subject: r.subject, snippet: r.snippet, url: r.source_url,
      score: scoreOf(r), why: reason(r), kind: r.clear ? (KIND_LABEL[r.clear as CleanupKind] ?? r.clear) : null,
      at: r.created_at.toISOString(), state: r.cstatus === "archived" ? "archived" : "inbox", reviewed: r.reviewed,
    };
    mails[m.id] = m;
    return m;
  });
  const groups = new Map<string, SenderGroup>();
  for (const m of list) {
    const g = groups.get(m.sender) ?? { sender: m.sender, name: m.senderName, n: 0, score: 0, last: m.at, archived: 0, ids: [] };
    g.n++; g.score = Math.max(g.score, m.score); g.ids.push(m.id);
    if (m.state === "archived") g.archived++;
    if (m.at > g.last) g.last = m.at;
    groups.set(m.sender, g);
  }
  const senders = [...groups.values()].sort((a, b) => Number(b.score >= CLOSE_FROM) - Number(a.score >= CLOSE_FROM) || b.n - a.n || b.score - a.score);
  // Before scores existed, the check-in only logged batches ("Kept 8 out since 6:38 AM: ..."). Show those as-is.
  const legacy = list.length ? [] : (await keptOut().catch(() => ({ rows: [] as { summary: string; created_at: Date }[] }))).rows
    .filter((r) => r.created_at > from).map((r) => ({ summary: r.summary, at: r.created_at.toISOString() }));
  return { since: from.toISOString(), kept: list.length, archived: arch?.n ?? 0, scores: list.map((m) => m.score), senders, mails, legacy, waiting: wait?.n ?? 0 };
}

// ---------- one email ----------

export async function seen(id: string) {
  const [provider, ...rest] = id.split(":");
  const msgId = rest.join(":");
  const [r] = await sql()<Row[]>`
    select provider, msg_id, dedupe_key, account, sender, sender_name, subject, snippet, source_url, score, reasons, why, clear, created_at, reviewed, loop_id, null as cstatus
    from seen_messages where user_id = ${USER_ID} and provider = ${provider} and msg_id = ${msgId}`;
  if (!r) throw new Error("That email is gone");
  return r;
}

/** The email as it was sent (Original from lib/original: cleaned HTML for EmailFrame, text, actions). Read-only. */
export async function mailBody(id: string): Promise<Original | null> {
  const r = await seen(id);
  const thread = threadOf(r.dedupe_key);
  if (r.provider !== "gmail" || !thread) return null;
  return loadThread(thread, r.account, r.msg_id);
}

// ---------- what Kevin can do with one ----------

export type NextTime = "always" | "judgment" | "keep_out" | "archive";

/** Next time this sender emails. Saved as who-matters (the classifier reads it) and as an inbox rule. */
export async function setNextTime(id: string, choice: NextTime) {
  const r = await seen(id);
  if (!r.sender) throw new Error("No sender on this one");
  const db = sql();
  const { rememberPerson } = await import("./knowledge");
  const name = r.sender_name || r.sender;
  const email = r.sender.includes("@") ? r.sender : null;
  const s = r.sender.toLowerCase();
  const priority = choice === "always" ? "always" : choice === "judgment" ? "normal" : "keep_out";
  await rememberPerson(name, email, null, priority);
  // Inbox side: Tell me / Keep out leave their mail in the inbox; Keep out and archive clears it.
  if (choice === "archive") {
    await db`update profiles set inbox_archive = array_append(array_remove(inbox_archive, ${s}), ${s}), inbox_keep = array_remove(inbox_keep, ${s}) where user_id = ${USER_ID}`;
  } else {
    await db`update profiles set inbox_archive = array_remove(inbox_archive, ${s}) where user_id = ${USER_ID}`;
    if (choice === "always" || choice === "keep_out") await db`update profiles set inbox_keep = array_append(array_remove(inbox_keep, ${s}), ${s}) where user_id = ${USER_ID}`;
    if (choice === "judgment") await db`update profiles set inbox_keep = array_remove(inbox_keep, ${s}) where user_id = ${USER_ID}`;
  }
  return { ok: true };
}

export async function currentNextTime(sender: string): Promise<NextTime> {
  const p = await getProfile();
  const s = sender.toLowerCase();
  if (archiveSenders(p).has(s)) return "archive";
  const [k] = await sql()<{ priority: string }[]>`
    select priority from knowledge where user_id = ${USER_ID} and status = 'confirmed' and (key = ${s} or ${s} = any(aliases)) limit 1`.catch(() => []);
  if (k?.priority === "always") return "always";
  if (k?.priority === "keep_out") return keepOf(p).has(s) ? "keep_out" : "archive";
  return "judgment";
}

/** It did need him: file it in the brief now, and note the miss. */
export async function toBrief(id: string) {
  const r = await seen(id);
  const db = sql();
  const title = r.subject ? `Read: ${r.subject.slice(0, 140)}` : `Read the email from ${r.sender_name || r.sender}`;
  const why = "You said you wanted this one.";
  const [loop] = await db<{ id: string; fresh: boolean }[]>`
    insert into loops (user_id, dedupe_key, kind, title, why, summary, category, counterparty, source, source_url, urgency, status, context)
    values (${USER_ID}, ${r.dedupe_key ?? `${r.provider}:${r.msg_id}`}, 'fyi', ${title}, ${why}, ${r.snippet?.slice(0, 280) ?? null},
            'other', ${r.sender_name || r.sender}, ${r.provider}, ${r.source_url}, 'today', 'open', ${db.json(r.account ? { account: r.account } : {})})
    on conflict (user_id, dedupe_key) do update set status = 'open', urgency = 'today', why = excluded.why, snooze_until = null, closed_at = null, closed_reason = null, last_seen_at = now()
    returning id, (xmax = 0) as fresh`;
  await db`update seen_messages set bucket = 'today', loop_id = ${loop.id}, reviewed = 'wanted' where user_id = ${USER_ID} and provider = ${r.provider} and msg_id = ${r.msg_id}`;
  const thread = threadOf(r.dedupe_key);
  let archived = false;
  if (thread) {
    const [c] = await db<{ status: string }[]>`select status from cleanups where user_id = ${USER_ID} and thread_id = ${thread}`;
    archived = c?.status === "archived";
    if (archived) await unarchiveThread(thread, r.account).catch(() => null);
    await db`update cleanups set status = 'undone', acted_at = now() where user_id = ${USER_ID} and thread_id = ${thread} and status in ('archived','suggested')`;
  }
  await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'missed', ${`Kept out but you wanted it: ${title}`}, ${loop.id}, ${r.provider})`.catch(() => null);
  return { loopId: loop.id, fresh: loop.fresh, archived };
}

/** Undo of toBrief: out of the brief again, and back where the email was. */
export async function unBrief(id: string, w: { loopId: string; fresh: boolean; archived: boolean }) {
  const r = await seen(id);
  const db = sql();
  await db`update loops set status = 'closed', closed_at = now(), closed_reason = 'Kept out of your brief', why = ${r.why ?? null} where id = ${w.loopId} and user_id = ${USER_ID}`;
  await db`update seen_messages set bucket = 'noise', reviewed = null, loop_id = ${w.fresh ? null : w.loopId} where user_id = ${USER_ID} and provider = ${r.provider} and msg_id = ${r.msg_id}`;
  await db`delete from events where user_id = ${USER_ID} and type = 'missed' and loop_id = ${w.loopId} and created_at > now() - interval '1 hour'`.catch(() => null);
  if (w.archived) await archiveOne(id).catch(() => null);
}

/** Archive this one now (Gmail only; findable under Brief Me/Cleared, undo for 7 days). */
export async function archiveOne(id: string) {
  const r = await seen(id);
  const thread = threadOf(r.dedupe_key);
  if (!thread) return { ok: false, error: "Only Gmail can be archived from here" };
  if (!(await canArchive(r.account))) return { ok: false, error: "Brief Me needs permission to archive in this Gmail account (Settings > Inbox)" };
  await archiveThread(thread, r.account);
  await sql()`
    insert into cleanups (user_id, account, thread_id, msg_id, sender, sender_name, subject, kind, reason, status, archived_by, source_url, acted_at)
    values (${USER_ID}, ${r.account}, ${thread}, ${r.msg_id}, ${r.sender ?? ""}, ${r.sender_name}, ${r.subject}, ${r.clear && r.clear in KIND_LABEL ? r.clear : "other"},
            ${r.why}, 'archived', 'kevin', ${r.source_url}, now())
    on conflict (user_id, thread_id) do update set status = 'archived', archived_by = 'kevin', acted_at = now()`;
  return { ok: true };
}

export async function nextTimeFor(id: string): Promise<NextTime> {
  const r = await seen(id);
  return r.sender ? currentNextTime(r.sender) : "judgment";
}
