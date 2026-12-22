import { randomBytes } from "node:crypto";

/**
 * Building real email from Brief Me: HTML with a plain-text twin, the sender's Gmail signature, the
 * message being answered quoted below (the way Gmail quotes it, so it folds there too), and files.
 * Pure functions, no network.
 */

export type MailFile = { name: string; type: string; data: Buffer };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const escapeHtml = esc;

/** Plain text as simple HTML: paragraphs, line breaks, and bare links made clickable. */
export function textToHtml(text: string) {
  const link = (s: string) => s.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}">${u}</a>`);
  return text.trim().split(/\n{2,}/).map((p) => `<div>${link(esc(p)).replace(/\n/g, "<br>")}</div>`).join("<div><br></div>");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
/** HTML to readable plain text, for the text/plain part. Links keep their address in brackets. */
export function htmlToPlain(html: string) {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, u: string, t: string) => {
      const label = t.replace(/<[^>]+>/g, "").trim();
      return label && label !== u && !/^mailto:/i.test(u) ? `${label} (${u})` : label || u;
    })
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d|blockquote|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (m, e: string) => ENT[e] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * What Kevin typed in the composer, cut down to the tags a reply needs. Anything else (scripts, styles,
 * event handlers, odd pasted markup) goes; the words stay.
 */
const KEEP = new Set(["b", "strong", "i", "em", "u", "a", "br", "div", "p", "ul", "ol", "li", "blockquote", "span", "code", "pre"]);
export function cleanComposed(html: string) {
  return html
    .replace(/<(script|style|head|iframe|object|embed|form|svg|math|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(\/?)([a-z0-9]+)\b([^>]*)>/gi, (_, close: string, tag: string, attrs: string) => {
      const t = tag.toLowerCase();
      if (!KEEP.has(t)) return t === "h1" || t === "h2" || t === "h3" ? (close ? "</b></div>" : "<div><b>") : "";
      if (close) return `</${t}>`;
      if (t === "a") {
        const href = attrs.match(/href\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
        return /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}">` : "<a>";
      }
      return `<${t}>`;
    })
    .trim()
    .slice(0, 200_000);
}

/** "On Thu, Dec 11, 2026 at 3:05 PM Ivailo <ivailo@x.com> wrote:" and the message, the way Gmail quotes. */
export function quoteBlock(q: { from: string; date: string | null; html: string | null; text: string }) {
  const when = q.date ? new Date(q.date).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).replace(/, (\d{1,2}:)/, " at $1") : "";
  const body = q.html ?? textToHtml(q.text);
  return `<div class="gmail_quote"><div dir="ltr" class="gmail_attr">On ${esc(when)} ${esc(q.from)} wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${body}</blockquote></div>`;
}

/** The "Forwarded message" block Gmail puts under a forward. */
export function forwardBlock(f: { from: string; date: string | null; subject: string; to: string | null; cc: string | null; html: string | null; text: string }) {
  const when = f.date ? new Date(f.date).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).replace(/, (\d{1,2}:)/, " at $1") : "";
  const rows = [`From: <b>${esc(f.from)}</b>`, `Date: ${esc(when)}`, `Subject: ${esc(f.subject)}`, f.to ? `To: ${esc(f.to)}` : "", f.cc ? `Cc: ${esc(f.cc)}` : ""].filter(Boolean).join("<br>");
  return `<div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>${rows}<br></div><br><br>${f.html ?? textToHtml(f.text)}</div>`;
}

/** Body + signature + quote, as one HTML document part. */
export function assemble(body: string, signature: string | null, tail: string | null) {
  const sig = signature?.trim() ? `<br><div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature">${signature}</div>` : "";
  return `<div dir="ltr">${body}${sig}</div>${tail ? `<br>${tail}` : ""}`;
}

const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
/** An address with a display name that may need encoding: "Kevin Kandco <kevin@x.com>". */
export function fmtAddr(a: string) {
  const m = a.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (!m || !m[1]) return a.trim();
  const name = m[1].trim();
  return `${/^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/"/g, "")}"` : encWord(name)} <${m[2].trim()}>`;
}

const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const b64 = (s: string | Buffer) => wrap76((typeof s === "string" ? Buffer.from(s, "utf8") : s).toString("base64"));
const boundary = (k: string) => `bm_${k}_${randomBytes(9).toString("hex")}`;

/** A complete RFC 822 message: multipart/alternative (text + HTML), inside multipart/mixed when there are files. */
export function buildMessage(m: {
  from?: string | null; to: string[]; cc?: string[]; bcc?: string[]; subject: string;
  inReplyTo?: string | null; references?: string | null; html: string; files?: MailFile[];
}) {
  const alt = boundary("alt");
  const head = [
    ...(m.from ? [`From: ${fmtAddr(m.from)}`] : []),
    ...(m.to.length ? [`To: ${m.to.map(fmtAddr).join(", ")}`] : []),
    ...(m.cc?.length ? [`Cc: ${m.cc.map(fmtAddr).join(", ")}`] : []),
    ...(m.bcc?.length ? [`Bcc: ${m.bcc.map(fmtAddr).join(", ")}`] : []),
    `Subject: ${encWord(m.subject)}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`, `References: ${m.references || m.inReplyTo}`] : []),
    "MIME-Version: 1.0",
  ];
  const altPart = [
    `--${alt}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64(htmlToPlain(m.html)),
    `--${alt}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64(m.html),
    `--${alt}--`,
  ];
  if (!m.files?.length) return [...head, `Content-Type: multipart/alternative; boundary="${alt}"`, "", ...altPart, ""].join("\r\n");
  const mix = boundary("mix");
  const files = m.files.flatMap((f) => {
    const name = f.name.replace(/["\r\n\\]/g, "_");
    return [
      `--${mix}`,
      `Content-Type: ${f.type || "application/octet-stream"}; name="${encWord(name)}"`,
      `Content-Disposition: attachment; filename="${encWord(name)}"`,
      "Content-Transfer-Encoding: base64", "", b64(f.data),
    ];
  });
  return [
    ...head, `Content-Type: multipart/mixed; boundary="${mix}"`, "",
    `--${mix}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "", ...altPart,
    ...files, `--${mix}--`, "",
  ].join("\r\n");
}

// ---------- reading Gmail message parts ----------

export type GPart = { partId?: string; mimeType?: string; filename?: string; body?: { data?: string; attachmentId?: string; size?: number }; parts?: GPart[]; headers?: { name: string; value: string }[] };
export type FileMeta = { id: string; name: string; mime: string; size: number; cid: string | null; inline: boolean };

const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

/** A message's text, HTML and files (attachment ids, names, sizes; inline images keep their Content-ID). */
export function partsOf(p: GPart | undefined) {
  const out = { plain: [] as string[], html: [] as string[], files: [] as FileMeta[] };
  const walk = (x: GPart | undefined) => {
    if (!x) return;
    const h = (n: string) => x.headers?.find((y) => y.name.toLowerCase() === n)?.value ?? "";
    if (x.body?.attachmentId && (x.filename || /^image\//.test(x.mimeType ?? ""))) {
      const cid = h("content-id").replace(/^<|>$/g, "") || null;
      out.files.push({ id: x.body.attachmentId, name: x.filename || "image", mime: x.mimeType ?? "application/octet-stream", size: x.body.size ?? 0, cid, inline: /^inline/i.test(h("content-disposition")) || (!!cid && !x.filename) });
    } else if (x.mimeType === "text/plain" && x.body?.data && !x.filename) out.plain.push(fromB64url(x.body.data));
    else if (x.mimeType === "text/html" && x.body?.data && !x.filename) out.html.push(fromB64url(x.body.data));
    for (const c of x.parts ?? []) walk(c);
  };
  walk(p);
  return { plain: out.plain.join("\n"), html: out.html.join("\n"), files: out.files };
}

/** Strip what must never run from someone else's HTML before showing or quoting it. */
export function stripActive(html: string) {
  if (!html.trim()) return null;
  return html
    .replace(/<(script|iframe|object|embed|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (m) => (/^<style/i.test(m) ? m.replace(/@import[^;]*;/gi, "") : ""))
    .replace(/<\/?(script|iframe|object|embed|form|meta|link|base)\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    .slice(0, 400_000);
}
