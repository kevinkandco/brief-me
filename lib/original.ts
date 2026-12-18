import { sql, USER_ID } from "./db";
import { acctFor, gmail } from "./gmail";
import { detectOtp } from "./otp";
import { partsOf, type FileMeta } from "./mime";

/**
 * The original message behind an item, so Kevin can read it in triage instead of opening Gmail, plus any
 * action links in it (pay this bill, sign this, RSVP) pulled out as buttons. Read-only: nothing is marked
 * read or changed in the source. Gmail only for now; other sources fall back to the summary and source link.
 */

export type ActionLink = { label: string; url: string; host: string };
export type Original = {
  from: string; to: string | null; cc: string | null; date: string | null;
  /** The sender's address, so the name can open the person (Pa1H). */
  fromAddr?: string | null; subject: string | null; text: string; actions: ActionLink[];
  /** The message's own HTML (scripts, styles' imports and forms removed), shown as sent in a sandboxed frame. */
  html: string | null;
  /** Earlier messages in the thread: how many, and the one just before, in one line. */
  earlier: { count: number; from: string | null; date: string | null; snippet: string } | null;
  /** Kevin sent this message himself. */
  mine?: boolean;
  /** A sign-in code or link: the code itself, or the link to sign in, so it can be used from here. */
  otp?: { kind: "code" | "link" | "reset"; code: string | null; link: ActionLink | null; expiresAt: string | null } | null;
  /** The whole thread before this message, oldest first, each readable in place (Paper Pa1G). */
  thread?: ThreadMsg[];
  /** This message's files. */
  files?: MailAtt[];
};
/** A file on a message: url shows it (images, PDFs) or downloads it; dl always downloads. */
export type MailAtt = { name: string; mime: string; size: number; url: string; dl: string };
export type ThreadMsg = { id: string; from: string; fromAddr?: string | null; mine: boolean; date: string | null; snippet: string; html: string | null; text: string; files: MailAtt[] };

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
type GMsg = { id: string; labelIds?: string[]; internalDate?: string; payload?: Part };

const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

function collect(p: Part | undefined, out: { plain: string[]; html: string[] }) {
  if (!p) return out;
  if (p.mimeType === "text/plain" && p.body?.data) out.plain.push(b64(p.body.data));
  else if (p.mimeType === "text/html" && p.body?.data) out.html.push(b64(p.body.data));
  for (const c of p.parts ?? []) collect(c, out);
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) => s.replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m));

export function htmlToText(html: string) {
  return decode(
    html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  );
}

/** Drop quoted earlier replies and signatures-of-the-thread so the message reads cleanly. */
export function tidy(text: string) {
  // Some senders put a literal "\n" in their plain text (Amazon Pharmacy, Dec 14); read it as a line break.
  const lines = text.replace(/\r/g, "").replace(/\\n/g, "\n").split("\n");
  const cut = lines.findIndex((l) => /^On .{4,80} wrote:$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()) || /^>/.test(l));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).map((l) => l.replace(/[ \t]+/g, " ").trimEnd());
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6000);
}

// Only real actions become buttons (Kevin, Dec 8): pay, sign, RSVP, approve, review a doc. The label itself
// has to say it; a URL that merely contains "review" or a "View in browser" link stays in the text.
const ACTION_WORDS = /\b(pay( now| your| this| bill| invoice)?|sign(?! ?(in|up|out|on)\b)( now| here| the| document)?|(view|see) (your )?(bill|invoice)|review (and sign|document|the doc|contract|agreement)|docusign|approve|rsvp|accept (the )?invit|confirm (your )?(attendance|booking|appointment|order)|verify (your )?(email|account)|complete (your )?(signing|payment|form)|renew|upgrade|(view|check) (your )?usage|add (a )?payment)\b/i;
const SKIP_LINK = /(unsubscribe|optout|opt-out|preferences|privacy|terms|manage.*(email|subscription)|view.*(in|this).*browser|facebook\.com|twitter\.com|x\.com\/|linkedin\.com|instagram\.com|youtube\.com|mailto:|tel:|list-manage|email-settings)/i;
const GENERIC = /^(click here|here|link|this link|learn more|view|open|go|button)$/i;

function hostOf(u: string) {
  try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; }
}

/** Action links from the message, best first, at most two. */
export function actionLinks(html: string, plain: string, also?: RegExp | null, max = 2): ActionLink[] {
  const found: ActionLink[] = [];
  const add = (url: string, label: string) => {
    url = decode(url.trim());
    if (!/^https?:\/\//i.test(url) || SKIP_LINK.test(url) || SKIP_LINK.test(label)) return;
    const host = hostOf(url);
    if (!host || found.some((f) => f.url === url)) return;
    const clean = label.replace(/\s+/g, " ").trim().slice(0, 48);
    if (!clean || GENERIC.test(clean) || clean.startsWith("http") || !(ACTION_WORDS.test(clean) || (also && also.test(clean)))) return;
    found.push({ url, host, label: clean });
  };
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) add(m[1], decode(m[2].replace(/<[^>]+>/g, " ")));
  if (!html) for (const m of plain.matchAll(/([^\n]{0,60}?)\s*<?(https?:\/\/[^\s>]+)>?/g)) add(m[2], m[1].replace(/[:\-–(\[]+$/, ""));
  return found.slice(0, max);
}

// For a sign-in email, the link that signs you in. Its label or URL has to say so; otherwise the one
// prominent button-like link that isn't a footer link.
const SIGNIN_WORDS = /\b(sign ?in|log ?in|login|magic link|verify|confirm|continue|reset (your )?password|set (a )?new password|access (your )?account|open (the )?app)\b/i;
const SIGNIN_URL = /(sign.?in|log.?in|login|magic|verify|confirm|auth|token|otp|reset|callback)/i;
export function signinLink(html: string, plain: string): ActionLink | null {
  const cands: { url: string; label: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) cands.push({ url: decode(m[1].trim()), label: decode(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() });
  for (const m of plain.matchAll(/<?(https?:\/\/[^\s>]+)>?/g)) cands.push({ url: m[1], label: "" });
  const ok = cands.filter((c) => /^https?:\/\//i.test(c.url) && !SKIP_LINK.test(c.url) && !SKIP_LINK.test(c.label) && hostOf(c.url));
  const pick = ok.find((c) => SIGNIN_WORDS.test(c.label)) ?? ok.find((c) => SIGNIN_URL.test(c.url)) ?? null;
  if (!pick) return null;
  const raw = pick.label && !pick.label.startsWith("http") && pick.label.length <= 48 ? pick.label : "Sign in";
  const label = raw[0].toUpperCase() + raw.slice(1).toLowerCase();
  // Auth links often go through a provider's domain; name where it lands instead (redirect_to=...).
  let host = hostOf(pick.url);
  try {
    const q = new URL(pick.url).searchParams;
    const to = q.get("redirect_to") ?? q.get("redirect_uri") ?? q.get("continue") ?? q.get("next");
    if (to && /^https?:\/\//.test(to)) host = hostOf(to) || host;
  } catch { /* keep the link's own host */ }
  return { url: pick.url, host, label };
}

/** Strip what must never run or phone home from inside the frame beyond plain images. */
export function safeHtml(html: string) {
  if (!html.trim()) return null;
  return html
    .replace(/<(script|iframe|object|embed|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (m) => (/^<style/i.test(m) ? m.replace(/@import[^;]*;/gi, "") : ""))
    .replace(/<\/?(script|iframe|object|embed|form|meta|link|base)\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    .slice(0, 400_000);
}

const addrOf = (v: string | null) => (v ?? "").match(/<([^>]+)>/)?.[1]?.trim() ?? ((v ?? "").trim().match(/^[^\s<>@]+@[^\s<>@]+$/)?.[0] ?? null);
const nameOf = (v: string | null) => (v ?? "").replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") || null;

/** The Gmail account a loop's mail lives in: context.account, else the authuser in its Gmail link. */
export function accountOf(context: Record<string, unknown> | null, url: string | null): string | null {
  const a = context?.account as string | undefined;
  if (a) return a;
  const m = url?.match(/[?&]authuser=([^&#]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export async function loadOriginal(loopId: string, mine = false): Promise<Original | null> {
  const [row] = await sql()<{ dedupe_key: string | null; context: Record<string, unknown> | null; source_url: string | null }[]>`
    select dedupe_key, context, source_url from loops where id = ${loopId} and user_id = ${USER_ID}`;
  const key = row?.dedupe_key ?? "";
  const account = accountOf(row?.context ?? null, row?.source_url ?? null);
  if (key.startsWith("gmail:")) return loadThread(key.slice(6), account, null, mine, false, loopId);
  // Sign-in codes are keyed by message, not thread (lib/realtime.ts fileOtp).
  if (key.startsWith("otp:gmail:")) {
    const msgId = key.slice(10);
    const acct = await acctFor(account);
    const m = await gmail<{ threadId?: string }>(acct, `messages/${msgId}?format=minimal`);
    const o = await loadThread(m.threadId ?? msgId, account, msgId, false, true, loopId);
    if (o?.otp) o.otp.expiresAt = (row?.context?.expires_at as string | undefined) ?? null;
    return o;
  }
  if (key.startsWith("missive:")) return loadMissive(key.slice(8));
  return null;
}

// ---------- Missive (only with MISSIVE_API_TOKEN; missiveapp.com/docs/developers/rest-api) ----------

type MMsg = { id: string; subject?: string | null; preview?: string | null; body?: string | null; delivered_at?: number; from_field?: { name?: string | null; address?: string | null } | null; to_fields?: { name?: string | null; address?: string | null }[]; cc_fields?: { name?: string | null; address?: string | null }[] };
const addr = (f?: { name?: string | null; address?: string | null } | null) => (f ? (f.name ? `${f.name} <${f.address ?? ""}>` : f.address ?? "") : "");

async function loadMissive(conversationId: string): Promise<Original | null> {
  const token = process.env.MISSIVE_API_TOKEN;
  if (!token) return null;
  const get = async <T,>(path: string) => {
    const r = await fetch(`https://public.missiveapp.com/v1/${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (!r.ok) throw new Error(`Missive ${r.status}`);
    return (await r.json()) as T;
  };
  const list = await get<{ messages?: MMsg[] }>(`conversations/${conversationId}/messages?limit=10`);
  const msgs = (list.messages ?? []).sort((a, b) => (a.delivered_at ?? 0) - (b.delivered_at ?? 0));
  const last = msgs[msgs.length - 1];
  if (!last) return null;
  const full = last.body ? last : ((await get<{ messages?: MMsg | MMsg[] }>(`messages/${last.id}`)).messages as MMsg | MMsg[] | undefined);
  const m = (Array.isArray(full) ? full[0] : full) ?? last;
  const html = m.body ?? "";
  const text = tidy(htmlToText(html) || m.preview || "");
  const prev = msgs.length > 1 ? msgs[msgs.length - 2] : null;
  return {
    from: nameOf(addr(m.from_field)) ?? "Unknown sender",
    to: (m.to_fields ?? []).map(addr).join(", ") || null,
    cc: (m.cc_fields ?? []).map(addr).join(", ") || null,
    date: m.delivered_at ? new Date(m.delivered_at * 1000).toISOString() : null,
    subject: m.subject ?? null, text, actions: actionLinks(html, ""), html: safeHtml(html),
    earlier: prev ? { count: msgs.length - 1, from: nameOf(addr(prev.from_field)), date: prev.delivered_at ? new Date(prev.delivered_at * 1000).toISOString() : null, snippet: (prev.preview ?? "").slice(0, 120) } : null,
  };
}

/**
 * One Gmail thread, read-only. msgId picks that message; otherwise the latest one someone else sent
 * (else the latest). Used by item rows (via loadOriginal) and by kept-out mail that has no loop.
 */
export async function loadThread(threadId: string, account: string | null, msgId?: string | null, mine = false, otp = false, loopId?: string): Promise<Original | null> {
  const acct = await acctFor(account);
  const t = await gmail<{ messages?: GMsg[] }>(acct, `threads/${threadId}?format=full`);
  const msgs = (t.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  const latest = (msgId === "last" ? msgs[msgs.length - 1] : msgId ? msgs.find((m) => m.id === msgId) : null)
    ?? (mine ? [...msgs].reverse().find((m) => m.labelIds?.includes("SENT")) : null)
    ?? [...msgs].reverse().find((m) => !m.labelIds?.includes("SENT")) ?? msgs[msgs.length - 1];
  if (!latest) return null;
  const hdr = (m: GMsg, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? null;
  const head = (n: string) => hdr(latest, n);
  const parts = collect(latest.payload, { plain: [], html: [] });
  const html = parts.html.join("\n");
  const plain = parts.plain.join("\n");
  const text = tidy(plain || htmlToText(html));
  // Every action link in the whole thread counts, newest first, since a bill link can sit in an earlier message.
  let actions = actionLinks(html, plain);
  if (!actions.length) {
    for (const m of [...msgs].reverse()) {
      const p = collect(m.payload, { plain: [], html: [] });
      actions = actionLinks(p.html.join("\n"), p.plain.join("\n"));
      if (actions.length) break;
    }
  }
  const idx = msgs.indexOf(latest);
  const prev = idx > 0 ? msgs[idx - 1] : null;
  let earlier: Original["earlier"] = null;
  if (prev) {
    const p = collect(prev.payload, { plain: [], html: [] });
    const line = tidy(p.plain.join("\n") || htmlToText(p.html.join("\n"))).replace(/\s+/g, " ").slice(0, 120);
    earlier = {
      count: idx,
      from: prev.labelIds?.includes("SENT") ? "You" : nameOf(hdr(prev, "from")),
      date: prev.internalDate ? new Date(Number(prev.internalDate)).toISOString() : null,
      snippet: line,
    };
  }
  const date = latest.internalDate ? new Date(Number(latest.internalDate)).toISOString() : null;
  // A sign-in email: pull out the code or the link, so Kevin can use it without leaving.
  let otpInfo: Original["otp"] = null;
  if (otp) {
    const d = detectOtp({ from: head("from") ?? "", subject: head("subject") ?? "", text });
    const kind = d?.kind ?? "link";
    otpInfo = { kind, code: d?.code ?? null, link: kind === "code" && d?.code ? null : signinLink(html, plain), expiresAt: null };
  }
  // Files and inline images go through /api/mail/att, which checks the session and the thread (needs the item's id).
  const att = (m: GMsg, f: FileMeta): MailAtt => {
    const q = new URLSearchParams({ loop: loopId ?? "", m: m.id, a: f.id, name: f.name, type: f.mime });
    return { name: f.name, mime: f.mime, size: f.size, url: `/api/mail/att?${q}`, dl: `/api/mail/att?${q}&dl=1` };
  };
  const withImages = (m: GMsg, h: string, files: FileMeta[]) =>
    loopId ? h.replace(/(["'])cid:([^"']+)\1/gi, (all, qt: string, cid: string) => {
      const f = files.find((x) => x.cid === cid);
      return f ? `${qt}${att(m, f).url}${qt}` : all;
    }) : h;
  const filesOf = (m: GMsg, files: FileMeta[]) => (loopId ? files.filter((f) => !f.inline).map((f) => att(m, f)) : []);
  const own = partsOf(latest.payload as never);
  const thread: ThreadMsg[] = msgs.slice(0, idx).map((m) => {
    const p = partsOf(m.payload as never);
    const t = tidy(p.plain || htmlToText(p.html));
    return {
      id: m.id, from: m.labelIds?.includes("SENT") ? "You" : nameOf(hdr(m, "from")) ?? "Unknown", fromAddr: m.labelIds?.includes("SENT") ? null : addrOf(hdr(m, "from")), mine: !!m.labelIds?.includes("SENT"),
      date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
      snippet: t.replace(/\s+/g, " ").slice(0, 140), html: safeHtml(withImages(m, p.html, p.files)), text: t, files: filesOf(m, p.files),
    };
  });
  return {
    from: nameOf(head("from")) ?? "Unknown sender", fromAddr: addrOf(head("from")), to: head("to"), cc: head("cc"), date, subject: head("subject"),
    text, actions, html: safeHtml(withImages(latest, html, own.files)), earlier, mine: !!latest.labelIds?.includes("SENT"), otp: otpInfo,
    thread, files: filesOf(latest, own.files),
  };
}
