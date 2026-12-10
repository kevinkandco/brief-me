import { sql, USER_ID } from "./db";
import { acctFor, gmail } from "./gmail";

/**
 * The original message behind an item, so Kevin can read it in triage instead of opening Gmail, plus any
 * action links in it (pay this bill, sign this, RSVP) pulled out as buttons. Read-only: nothing is marked
 * read or changed in the source. Gmail only for now; other sources fall back to the summary and source link.
 */

export type ActionLink = { label: string; url: string; host: string };
export type Original = {
  from: string; to: string | null; cc: string | null; date: string | null; subject: string | null; text: string; actions: ActionLink[];
  /** The message's own HTML (scripts, styles' imports and forms removed), shown as sent in a sandboxed frame. */
  html: string | null;
  /** Earlier messages in the thread: how many, and the one just before, in one line. */
  earlier: { count: number; from: string | null; date: string | null; snippet: string } | null;
  /** Kevin sent this message himself. */
  mine?: boolean;
};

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

function htmlToText(html: string) {
  return decode(
    html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  );
}

/** Drop quoted earlier replies and signatures-of-the-thread so the message reads cleanly. */
function tidy(text: string) {
  const lines = text.replace(/\r/g, "").split("\n");
  const cut = lines.findIndex((l) => /^On .{4,80} wrote:$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()) || /^>/.test(l));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).map((l) => l.replace(/[ \t]+/g, " ").trimEnd());
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6000);
}

// Only real actions become buttons (Kevin, Dec 8): pay, sign, RSVP, approve, review a doc. The label itself
// has to say it; a URL that merely contains "review" or a "View in browser" link stays in the text.
const ACTION_WORDS = /\b(pay( now| your| this| bill| invoice)?|sign(?! ?(in|up|out|on)\b)( now| here| the| document)?|(view|see) (your )?(bill|invoice)|review (and sign|document|the doc|contract|agreement)|docusign|approve|rsvp|accept (the )?invit|confirm (your )?(attendance|booking|appointment|order)|verify (your )?(email|account)|complete (your )?(signing|payment|form)|renew)\b/i;
const SKIP_LINK = /(unsubscribe|optout|opt-out|preferences|privacy|terms|manage.*(email|subscription)|view.*(in|this).*browser|facebook\.com|twitter\.com|x\.com\/|linkedin\.com|instagram\.com|youtube\.com|mailto:|tel:|list-manage|email-settings)/i;
const GENERIC = /^(click here|here|link|this link|learn more|view|open|go|button)$/i;

function hostOf(u: string) {
  try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; }
}

/** Action links from the message, best first, at most two. */
export function actionLinks(html: string, plain: string): ActionLink[] {
  const found: ActionLink[] = [];
  const add = (url: string, label: string) => {
    url = decode(url.trim());
    if (!/^https?:\/\//i.test(url) || SKIP_LINK.test(url) || SKIP_LINK.test(label)) return;
    const host = hostOf(url);
    if (!host || found.some((f) => f.url === url)) return;
    const clean = label.replace(/\s+/g, " ").trim().slice(0, 48);
    if (!clean || GENERIC.test(clean) || clean.startsWith("http") || !ACTION_WORDS.test(clean)) return;
    found.push({ url, host, label: clean });
  };
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) add(m[1], decode(m[2].replace(/<[^>]+>/g, " ")));
  if (!html) for (const m of plain.matchAll(/([^\n]{0,60}?)\s*<?(https?:\/\/[^\s>]+)>?/g)) add(m[2], m[1].replace(/[:\-–(\[]+$/, ""));
  return found.slice(0, 2);
}

/** Strip what must never run or phone home from inside the frame beyond plain images. */
function safeHtml(html: string) {
  if (!html.trim()) return null;
  return html
    .replace(/<(script|iframe|object|embed|form|meta|link|base)\b[\s\S]*?(<\/\1>|\/?>)/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    .slice(0, 400_000);
}

const nameOf = (v: string | null) => (v ?? "").replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") || null;

export async function loadOriginal(loopId: string, mine = false): Promise<Original | null> {
  const [row] = await sql()<{ dedupe_key: string | null; context: Record<string, unknown> | null }[]>`
    select dedupe_key, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  const thread = row?.dedupe_key?.startsWith("gmail:") ? row.dedupe_key.slice(6) : null;
  if (!thread) return null;
  return loadThread(thread, (row.context?.account as string | undefined) ?? null, null, mine);
}

/**
 * One Gmail thread, read-only. msgId picks that message; otherwise the latest one someone else sent
 * (else the latest). Used by item rows (via loadOriginal) and by kept-out mail that has no loop.
 */
export async function loadThread(threadId: string, account: string | null, msgId?: string | null, mine = false): Promise<Original | null> {
  const acct = await acctFor(account);
  const t = await gmail<{ messages?: GMsg[] }>(acct, `threads/${threadId}?format=full`);
  const msgs = (t.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  const latest = (msgId ? msgs.find((m) => m.id === msgId) : null)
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
  return {
    from: nameOf(head("from")) ?? "Unknown sender", to: head("to"), cc: head("cc"), date, subject: head("subject"),
    text, actions, html: safeHtml(html), earlier, mine: !!latest.labelIds?.includes("SENT"),
  };
}
