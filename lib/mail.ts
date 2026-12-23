import { createHash } from "node:crypto";
import { sql, USER_ID } from "./db";
import { waitingTitle } from "./waiting";
import { sentQuietly } from "./checkback";
import { acctFor, addrs, bare, draftsUrl, fullMessage, gmail, gmailAccounts, putDraft, replyHeaders, sendAsList, sendDraft, short, type Acct } from "./gmail";
import type { NoReply } from "./noreply";
import { assemble, buildMessage, cleanComposed, forwardBlock, htmlToPlain, quoteBlock, stripActive, type MailFile } from "./mime";

/**
 * The email composer in the item panel (Paper Pa1G v3, Dec 11): Reply / Reply all / Forward, editable
 * To / Cc / Bcc, which address it goes from, formatting, the Gmail signature, the quoted message, files,
 * and Send later. Brief Me sends only from Kevin's tap, and only to the people he saw on screen.
 */

export type ComposeContext = {
  ok: true;
  from: { email: string; name: string; signature: string }[];
  defaultFrom: string;
  to: string[]; ccAll: string[]; subject: string;
  quoted: { from: string; date: string | null };
  files: { id: string; name: string; size: number; mime: string }[];
  /** It came from an address that doesn't take replies: what To holds instead (lib/noreply.ts). */
  noReply?: NoReply | null;
  /** A Missive conversation: it can only be forwarded from this composer (replies have their own, app/missivepanel.tsx). */
  via?: "missive";
} | { ok: false; error: string };

async function loopRow(loopId: string) {
  const [row] = await sql()<{ dedupe_key: string | null; title: string; kind: string; status: string; counterparty: string | null; context: Record<string, unknown> | null }[]>`
    select dedupe_key, title, kind, status, counterparty, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  return row ?? null;
}

/** Everything the composer needs before Kevin types: who it goes to, from which address, with which signature. */
export async function composeContext(loopId: string): Promise<ComposeContext> {
  const row = await loopRow(loopId);
  if (row?.dedupe_key?.startsWith("missive:")) return missiveContext(loopId);
  if (!row?.dedupe_key?.startsWith("gmail:")) return { ok: false, error: "Only email for now" };
  const account = (row.context?.account as string | undefined) ?? null;
  const acct = await acctFor(account);
  const h = await replyHeaders(acct, row.dedupe_key.slice(6));
  const [list, q] = await Promise.all([sendAsList(acct).catch(() => []), fullMessage(acct, h.lastId).catch(() => null)]);
  const from = list.length ? list.map((x) => ({ email: x.email, name: x.name, signature: stripActive(x.signature) ?? "" })) : [{ email: h.me, name: "", signature: "" }];
  const def = list.find((x) => x.isDefault)?.email ?? from[0].email;
  return {
    ok: true, from, defaultFrom: def, to: h.toList, ccAll: h.ccList, subject: h.subject, noReply: h.noReply,
    quoted: { from: short(q?.from ?? h.toList[0] ?? ""), date: q?.date ?? null },
    files: (q?.files ?? []).filter((f) => !f.inline).map((f) => ({ id: f.id, name: f.name, size: f.size, mime: f.mime })),
  };
}

/** Each of Kevin's Missive addresses, with the Gmail signature of the ones Brief Me also reads through Gmail. */
async function missiveFrom(addresses: string[]) {
  const accts = await gmailAccounts().catch(() => []);
  const known = (await Promise.all(accts.map((a) => sendAsList(a.acct).catch(() => [])))).flat();
  return addresses.map((email) => {
    const s = known.find((x) => x.email.toLowerCase() === email);
    return { email, name: s?.name ?? "", signature: s ? stripActive(s.signature) ?? "" : "" };
  });
}

async function missiveContext(loopId: string): Promise<ComposeContext> {
  const s = await (await import("./missive")).forwardSource(loopId);
  return {
    ok: true, via: "missive", from: await missiveFrom(s.addresses), defaultFrom: s.defaultFrom, to: [s.from], ccAll: s.others, subject: s.subject,
    quoted: { from: short(s.from), date: s.date },
    files: s.files.map(({ id, name, size, mime }) => ({ id, name, size, mime })),
  };
}

export type SendMailInput = {
  mode: "reply" | "all" | "forward";
  to: string[]; cc: string[]; bcc: string[];
  from: string;
  html: string;
  /** Include the message being answered below (always for a forward). */
  quote: boolean;
  /** Files Kevin added, base64. */
  files: { name: string; type: string; b64: string }[];
  /** For a forward: which of the original's files go along. */
  keep: string[];
  /** Send later: an ISO time. Empty means now. */
  at?: string | null;
};

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const MAX_BYTES = 24 * 1024 * 1024;

/** Every address as a clean list, rejecting anything that isn't one. */
function people(list: string[]) {
  const out: string[] = [];
  for (const a of list.flatMap((x) => addrs(x))) {
    const b = bare(a);
    if (!EMAIL.test(b)) throw new Error(`"${a}" isn't an email address`);
    if (!out.some((o) => bare(o) === b)) out.push(a.trim());
  }
  return out;
}

const shown = (list: string[]) => list.map(short).join(", ");
const fwdSubject = (s: string) => (/^fwd?:/i.test(s) ? s : `Fwd: ${s}`);

/** One send per tap, whatever the screen does (the Dec 9 lesson: one tap once sent 18 copies). False: it already went. */
async function claimSend(loopId: string, parts: unknown[]) {
  const db = sql();
  const hash = createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
  const [claim] = await db<{ id: string }[]>`
    update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ send_claim: hash, send_claim_at: new Date().toISOString() })}
    where id = ${loopId} and user_id = ${USER_ID}
      and not (coalesce(context->>'send_claim', '') = ${hash} and (context->>'send_claim_at')::timestamptz > now() - interval '10 minutes')
    returning id`;
  return !!claim;
}
const dropClaim = (loopId: string) => sql()`update loops set context = context - 'send_claim' - 'send_claim_at' where id = ${loopId} and user_id = ${USER_ID}`.catch(() => null);

/** Forward a Missive conversation's latest email. It goes out through Missive, from one of Kevin's addresses there. */
async function forwardMissive(loopId: string, row: NonNullable<Awaited<ReturnType<typeof loopRow>>>, inp: SendMailInput) {
  if (inp.mode !== "forward") return { ok: false, error: "Reply to this one from the Missive reply box" };
  const to = people(inp.to), cc = people(inp.cc), bcc = people(inp.bcc);
  if (!to.length) return { ok: false, error: "Add who it goes to" };
  const body = cleanComposed(inp.html);
  const at = inp.at && new Date(inp.at).getTime() > Date.now() + 60_000 ? new Date(inp.at).toISOString() : null;
  const m = await import("./missive");
  if (!(await claimSend(loopId, ["forward", to, cc, bcc, body, at]))) return { ok: true, to: shown(to), at };
  try {
    const s = await m.forwardSource(loopId);
    const me = (await missiveFrom(s.addresses)).find((x) => x.email === inp.from.toLowerCase());
    if (!me) throw new Error(`Missive can't send as ${inp.from}`);
    const files = [
      ...inp.files.map((f) => ({ filename: f.name, base64_data: f.b64 })),
      ...(await Promise.all(s.files.filter((f) => inp.keep.includes(f.id)).map(m.forwardFile))),
    ];
    const html = assemble(body, me.signature || null, forwardBlock({ from: s.from, date: s.date, subject: s.subject, to: s.to, cc: s.cc, html: s.html, text: s.text }));
    await m.sendForward({ convId: s.convId, from: me.email, name: me.name, to, cc, bcc, subject: fwdSubject(s.subject), html, files, sendAt: at ? new Date(at).getTime() : null });
  } catch (e) {
    await dropClaim(loopId);
    throw e;
  }
  const who = shown(to) + (cc.length ? ` (cc ${shown(cc)})` : "");
  await settle(loopId, row, "forward", who, !!at, "missive");
  return { ok: true, to: who, at };
}

/**
 * Build the email, put it in Gmail drafts in the right thread, then send it now or keep it for Send later.
 * The recipients are exactly the ones Kevin saw and confirmed on screen.
 */
export async function sendMail(loopId: string, inp: SendMailInput): Promise<{ ok: boolean; error?: string; to?: string; at?: string | null; url?: string }> {
  const db = sql();
  const row = await loopRow(loopId);
  if (row?.dedupe_key?.startsWith("missive:")) return forwardMissive(loopId, row, inp);
  if (!row?.dedupe_key?.startsWith("gmail:")) return { ok: false, error: "This one can't be sent from here yet" };
  const thread = row.dedupe_key.slice(6);
  const account = (row.context?.account as string | undefined) ?? null;
  const acct: Acct = await acctFor(account);
  const to = people(inp.to), cc = people(inp.cc), bcc = people(inp.bcc);
  if (!to.length) return { ok: false, error: "Add who it goes to" };
  const body = cleanComposed(inp.html);
  if (!body.replace(/<[^>]+>/g, "").trim() && inp.mode !== "forward") return { ok: false, error: "Nothing to send" };
  const at = inp.at && new Date(inp.at).getTime() > Date.now() + 60_000 ? new Date(inp.at).toISOString() : null;

  if (!(await claimSend(loopId, [inp.mode, to, cc, bcc, body, at]))) return { ok: true, to: shown(to), at };
  const unclaim = () => dropClaim(loopId);

  let went = false;
  try {
    const h = await replyHeaders(acct, thread);
    const list = await sendAsList(acct).catch(() => []);
    const me = list.find((x) => x.email.toLowerCase() === inp.from.toLowerCase()) ?? (list.length ? null : { email: h.me, name: "", signature: "", isDefault: true });
    if (!me) { await unclaim(); return { ok: false, error: `This account can't send as ${inp.from}` }; }
    const q = await fullMessage(acct, h.lastId);
    const fwd = inp.mode === "forward";
    const tail = fwd
      ? forwardBlock({ from: q.from, date: q.date, subject: q.subject, to: q.to, cc: q.cc, html: q.html, text: q.text })
      : inp.quote ? quoteBlock({ from: q.from, date: q.date, html: q.html, text: q.text }) : null;
    const html = assemble(body, me.signature || null, tail);

    const files: MailFile[] = inp.files.map((f) => ({ name: f.name, type: f.type, data: Buffer.from(f.b64, "base64") }));
    if (fwd) {
      for (const f of q.files.filter((x) => inp.keep.includes(x.id))) {
        const a = await gmail<{ data: string }>(acct, `messages/${q.id}/attachments/${f.id}`);
        files.push({ name: f.name, type: f.mime, data: Buffer.from(a.data.replace(/-/g, "+").replace(/_/g, "/"), "base64") });
      }
    }
    if (files.reduce((n, f) => n + f.data.length, 0) > MAX_BYTES) { await unclaim(); return { ok: false, error: "Files are over Gmail's 25 MB limit" }; }

    const subj = h.subject || q.subject;
    const subject = fwd ? fwdSubject(subj) : /^re:/i.test(subj) ? subj : `Re: ${subj}`;
    const raw = buildMessage({
      from: me.name ? `${me.name} <${me.email}>` : me.email, to, cc, bcc, subject,
      inReplyTo: fwd ? null : h.msgId || null, references: fwd ? null : h.refs || null, html, files,
    });
    // A reply reuses the thread's Brief Me draft (no duplicates in Gmail); a forward starts its own thread, as in Gmail.
    const d = await putDraft(acct, raw, fwd ? null : thread, fwd ? null : ((row.context?.gmail_draft_id as string | undefined) ?? null));
    const who = shown(to) + (cc.length ? ` (cc ${shown(cc)})` : "");
    const url = draftsUrl(acct, account, d.message.id);

    if (at) {
      // Send later: the draft waits in Gmail (Kevin can still open and change it there); the minute poll sends it.
      await db`update loops set draft_url = ${url},
        context = (coalesce(context, '{}'::jsonb) - 'send_claim' - 'send_claim_at' - 'gmail_draft_id')
          || ${db.json({ scheduled_send: { draft_id: d.id, at, account, to: who, mode: inp.mode, prev: { kind: row.kind, status: row.status, title: row.title } } })}
        where id = ${loopId} and user_id = ${USER_ID}`;
      await settle(loopId, row, inp.mode, who, true);
      if (inp.mode !== "forward") await sentQuietly(loopId, { at, later: true });
      return { ok: true, to: who, at, url };
    }
    await sendDraft(d.id, account);
    went = true;
    await db`update loops set draft_text = ${htmlToPlain(body).slice(0, 4000)}, draft_url = null,
      context = (coalesce(context, '{}'::jsonb) - 'gmail_draft_id' - 'draft_request' - 'send_claim' - 'send_claim_at')
        || ${db.json({ draft_save: "sent", sent_at: new Date().toISOString(), sent_to: who })}
      where id = ${loopId} and user_id = ${USER_ID}`;
    await settle(loopId, row, inp.mode, who, false);
    if (inp.mode !== "forward") await sentQuietly(loopId);
    return { ok: true, to: who, at: null };
  } catch (e) {
    if (!went) await unclaim();
    throw e;
  }
}

/** After a send (or a scheduled one): a reply waits on them; a forward is done. Says what Kevin did, in his name. */
async function settle(loopId: string, row: { title: string; counterparty: string | null; context: Record<string, unknown> | null }, mode: SendMailInput["mode"], who: string, later: boolean, source: "gmail" | "missive" = "gmail") {
  const db = sql();
  const verb = mode === "forward" ? "Forwarded" : "Replied";
  const note = later ? `You scheduled a ${mode === "forward" ? "forward" : "reply"} to ${who}` : `${verb} to ${who} from Brief Me`;
  if (mode === "forward") {
    await db`update loops set status = 'closed', closed_reason = ${note}, closed_at = now() where id = ${loopId} and user_id = ${USER_ID}`;
    await db`insert into actions (user_id, loop_id, action, via, note, snapshot) values (${USER_ID}, ${loopId}, 'done', 'app', ${note}, ${db.json({ title: row.title, sent_to: who })})`.catch(() => null);
  } else {
    const yourPart = (row.context?.your_part as string | undefined) ?? row.title;
    await db`update loops set kind = 'they_owe', status = 'waiting', snooze_until = null, title = ${waitingTitle(yourPart, row.counterparty)},
      context = coalesce(context, '{}'::jsonb) || ${db.json({ your_part: yourPart })}
      where id = ${loopId} and user_id = ${USER_ID}`;
    await db`insert into actions (user_id, loop_id, action, via, note, snapshot) values (${USER_ID}, ${loopId}, 'waiting', 'app', ${note}, ${db.json({ title: row.title, sent_to: who })})`.catch(() => null);
  }
  if (!later) await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`${verb} to ${who}: ${row.title}`}, ${loopId}, ${source})`;
}

/** Take back a Send later: the item returns as it was, and the email stays in Gmail drafts. */
export async function cancelScheduled(loopId: string) {
  const db = sql();
  const row = await loopRow(loopId);
  const s = row?.context?.scheduled_send as { prev?: { kind: string; status: string; title: string }; draft_id?: string } | undefined;
  if (!row || !s) return { ok: false, error: "Already sent" };
  const p = s.prev ?? { kind: row.kind, status: "open", title: row.title };
  await db`update item_plans set armed = '[]'::jsonb where loop_id = ${loopId} and user_id = ${USER_ID}`;
  await db`update loops set kind = ${p.kind}, status = ${p.status === "closed" || p.status === "waiting" ? "open" : p.status}, title = ${p.title},
    closed_at = null, closed_reason = null,
    context = (coalesce(context, '{}'::jsonb) - 'scheduled_send') || ${db.json({ gmail_draft_id: s.draft_id ?? null })}
    where id = ${loopId} and user_id = ${USER_ID}`;
  return { ok: true };
}

/** Called by the minute poll: send every scheduled email whose time has come. */
export async function sendDue(): Promise<number> {
  const db = sql();
  const due = await db<{ id: string; title: string; context: { scheduled_send: { draft_id: string; at: string; account: string | null; to: string } } }[]>`
    select id, title, context from loops where user_id = ${USER_ID} and context ? 'scheduled_send'
      and (context->'scheduled_send'->>'at')::timestamptz <= now() limit 10`;
  let n = 0;
  for (const r of due) {
    const s = r.context.scheduled_send;
    // Take it off the schedule first, so a slow send can never go twice.
    const [took] = await db<{ id: string }[]>`update loops set context = context - 'scheduled_send' where id = ${r.id} and context ? 'scheduled_send' returning id`;
    if (!took) continue;
    try {
      await sendDraft(s.draft_id, s.account);
      n++;
      await db`update loops set draft_url = null, context = coalesce(context, '{}'::jsonb) || ${db.json({ draft_save: "sent", sent_at: new Date().toISOString(), sent_to: s.to })} where id = ${r.id}`;
      await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`Sent your scheduled email to ${s.to}: ${r.title}`}, ${r.id}, 'gmail')`;
      // What he ticked under "When you send" was waiting for the email to go (lib/steps.ts).
      const { runArmed } = await import("./steps");
      await runArmed(r.id).catch((e) => console.error("armed steps", (e as Error).message));
    } catch (e) {
      // Usually: Kevin opened the draft in Gmail and sent or deleted it himself. Say so; never retry blindly.
      console.error("scheduled send", (e as Error).message);
      // It comes back to Needs you with one line on why.
      const p = (s as { prev?: { kind: string; title: string } }).prev;
      await db`update loops set status = 'open', closed_at = null, closed_reason = null, kind = ${p?.kind ?? "you_owe"}, title = ${p?.title ?? r.title},
        context = coalesce(context, '{}'::jsonb) || ${db.json({ change: `Your scheduled email to ${s.to} didn't send. It may have been changed or sent in Gmail; check your drafts.`, change_at: new Date().toISOString() })}
        where id = ${r.id}`.catch(() => null);
    }
  }
  return n;
}
