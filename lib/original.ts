import { sql, USER_ID } from "./db";
import { acctFor, gmail } from "./gmail";

/**
 * The original message behind an item, so Kevin can read it in triage instead of opening Gmail, plus any
 * action links in it (pay this bill, sign this, RSVP) pulled out as buttons. Read-only: nothing is marked
 * read or changed in the source. Gmail only for now; other sources fall back to the summary and source link.
 */

export type ActionLink = { label: string; url: string; host: string };
export type Original = { from: string; date: string | null; subject: string | null; text: string; actions: ActionLink[] };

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

export async function loadOriginal(loopId: string): Promise<Original | null> {
  const [row] = await sql()<{ dedupe_key: string | null; context: Record<string, unknown> | null }[]>`
    select dedupe_key, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  const thread = row?.dedupe_key?.startsWith("gmail:") ? row.dedupe_key.slice(6) : null;
  if (!thread) return null;
  const acct = await acctFor((row.context?.account as string | undefined) ?? null);
  const t = await gmail<{ messages?: GMsg[] }>(acct, `threads/${thread}?format=full`);
  const msgs = (t.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  // The latest message someone else sent, else the latest one.
  const latest = [...msgs].reverse().find((m) => !m.labelIds?.includes("SENT")) ?? msgs[msgs.length - 1];
  if (!latest) return null;
  const head = (n: string) => latest.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? null;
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
  const from = (head("from") ?? "").replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") || "Unknown sender";
  const date = latest.internalDate ? new Date(Number(latest.internalDate)).toISOString() : null;
  return { from, date, subject: head("subject"), text, actions };
}
