import { parse, HTMLElement, NodeType, type Node } from "node-html-parser";

/**
 * A newsletter's email turned into something to read (Reading, Dec 21). Newsletter HTML is tables inside
 * tables with buttons, trackers and footers around the writing. This walks it, keeps only the writing
 * (paragraphs, headings, lists, quotes, pictures, small data tables) and builds new HTML from escaped text,
 * so nothing from the sender's markup, styles or scripts is ever passed through.
 *
 * When too little text comes out (`thin`), the reader shows the original email instead.
 */

export type Article = { html: string; words: number; minutes: number; webUrl: string | null; thin: boolean };

const WPM = 238;
const THIN_WORDS = 80;

type Marks = { href: string | null; b: boolean; i: boolean; code: boolean };
type Run = Marks & { text: string };
type Kind = "p" | "h2" | "h3" | "li" | "cap" | "img" | "hr" | "table";
type Block = { kind: Kind; html: string; text: string; quote: boolean; list?: { ordered: boolean; id: number; depth: number }; linkText: number };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Invisible characters senders pad their preview text with. */
const INVISIBLE = /[\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u2800\ufeff]/g;
const squash = (s: string) => s.replace(INVISIBLE, "").replace(/[ \t\r\n\u00a0]+/g, " ");
const flat = (s: string) => squash(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function webLink(v: string | undefined | null): string | null {
  const u = (v ?? "").trim();
  if (!/^https?:\/\//i.test(u)) return null;
  try { return new URL(u).toString(); } catch { return null; }
}

const styleOf = (el: HTMLElement) => (el.getAttribute("style") ?? "").toLowerCase().replace(/\s+/g, "");
function hidden(el: HTMLElement) {
  const s = styleOf(el);
  return /(^|;)display:none|visibility:hidden|max-height:0(px)?(;|!|$)|(^|;)opacity:0(;|!|$)|(^|;)font-size:1px|mso-hide:all/.test(s) || el.hasAttribute("hidden");
}
const px = (v: string | undefined | null) => { const m = (v ?? "").match(/^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/i); return m ? Number(m[1]) : null; };
const stylePx = (s: string, prop: string) => { const m = s.match(new RegExp(`(?:^|;)${prop}:(\\d+(?:\\.\\d+)?)px`)); return m ? Number(m[1]) : null; };

const SKIP = new Set(["SCRIPT", "STYLE", "HEAD", "TITLE", "NOSCRIPT", "TEMPLATE", "SVG", "FORM", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "IFRAME", "OBJECT", "EMBED", "VIDEO", "AUDIO", "META", "LINK"]);
const BLOCKS = new Set(["P", "DIV", "TABLE", "TBODY", "THEAD", "TFOOT", "TR", "TD", "TH", "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "ASIDE", "NAV", "CENTER", "FIGURE", "ADDRESS", "DL", "DT", "DD", "PRE", "BODY", "HTML"]);

// Lines that are chrome, not writing: only when they are the whole line.
const CHROME = /^(share|share (this|it)( (post|email|issue|newsletter))?|like|comment|comments|restack|leave a comment|subscribe|subscribe( now| here| today| for free)?|upgrade( to paid| now)?|become a (paid )?(member|subscriber)|get the app|start writing|send a gift|give a gift( subscription)?|read (in|on) (the )?app|(open|read|view)( (this|it|the))?( (email|post|issue|newsletter))?( (in|on))?( (your|the|a))?( (web|web ?browser|browser|web ?site|website|online|app))( version)?|(read|view|open) online|view in browser|listen( now)?|listen to( this)? post.*|\d+:\d+|refer a friend|follow( us)?|tweet|facebook|twitter|linkedin|instagram|youtube|threads|advertise( with us)?|sponsor(ed)?( by)?|(manage|update)( your)? (preferences|subscription|profile)|unsubscribe|forward(ed)?|forward to a friend|forwarded this email\b.*|was this (email )?forwarded.*|did someone forward.*|sign up( here)?|powered by [\w ]+|privacy policy|terms( of (use|service))?|log ?in|login|menu|home|share save|continue reading( with .*)?)$/;
const WEB = /^(open|read|view|see)\b.*\b(online|browser|web|web ?site|web version)\b|^(online|web|browser) version$|^read in app$/;
// A line that starts the footer, once most of the writing is behind it.
const FOOTER = /\bunsubscribe\b|^©|^\(c\) ?20\d\d|\bcopyright\b.{0,12}20\d\d|\b(manage|update|change|edit) (your |my )?(email |subscription )?(preferences|settings|profile|subscription)\b|you('re| are| have)? (received|receiving|getting|subscribed)\b.{0,60}\b(email|newsletter|because|to)\b|\bno longer (wish|want) to receive\b|^powered by |what did you think of today|rate (this|today).{0,20}(newsletter|email|issue)|you['’]re currently a free subscriber|thanks for reading\b.{0,80}(subscribe|share|powered by|manage)/i;

export function extractArticle(html: string, opts: { subject?: string | null; sender?: string | null } = {}): Article {
  const root = parse(html.replace(/<!--[\s\S]*?-->/g, ""), { comment: false, blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  const out: Block[] = [];
  let runs: Run[] = [];
  let webUrl: string | null = null;
  let titleUrl: string | null = null;
  let listId = 0;
  const subject = flat(opts.subject ?? "");

  type Ctx = { marks: Marks; quote: boolean; as: Kind; list?: { ordered: boolean; id: number; depth: number } };

  const flush = (c: Ctx) => {
    const mine = runs; runs = [];
    // Two line breaks in a row separate paragraphs; one stays a line break.
    const parts: Run[][] = [[]];
    let breaks = 0;
    for (const r of mine) {
      if (r.text === "\n") { breaks++; continue; }
      const blank = !r.text.trim();
      if (blank && breaks) continue;
      if (breaks >= 2) parts.push([]);
      else if (breaks === 1 && parts[parts.length - 1].length) parts[parts.length - 1].push({ ...r, href: null, b: false, i: false, code: false, text: "\n" });
      breaks = 0;
      parts[parts.length - 1].push(r);
    }
    for (const p of parts) {
      while (p.length && !p[0].text.trim()) p.shift();
      while (p.length && !p[p.length - 1].text.trim()) p.pop();
      if (!p.length) continue;
      const text = squash(p.map((r) => r.text).join("")).trim();
      if (!text) continue;
      const linkText = p.filter((r) => r.href).reduce((n, r) => n + r.text.trim().length, 0);
      out.push({ kind: c.as, html: inline(p), text, quote: c.quote, list: c.list, linkText });
    }
  };

  const image = (el: HTMLElement, c: Ctx) => {
    const src = webLink(el.getAttribute("src")?.replace(/^http:\/\//i, "https://"));
    if (!src) return;
    const s = styleOf(el);
    const w = px(el.getAttribute("width")) ?? stylePx(s, "width"), h = px(el.getAttribute("height")) ?? stylePx(s, "height");
    const maxW = stylePx(s, "max-width");
    if ((w !== null && w < 100) || (h !== null && h < 40) || (maxW !== null && maxW < 100)) return;
    if (/\/(open|o|pixel|track|beacon|wf\/open)\b.*\.(gif|png)|\.gif\?.*(open|token)|\/p\.gif|open\.convertkit|list-manage\.com\/track/i.test(src)) return;
    // No size and no words about what it is: almost always an open tracker.
    if (w === null && h === null && maxW === null && !el.getAttribute("alt")?.trim() && !/\.(png|jpe?g|webp|gif)|image|img|media|cdn/i.test(src)) return;
    flush(c);
    const alt = squash(el.getAttribute("alt") ?? "").trim().slice(0, 300);
    const tag = `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"${w && w < 420 ? ` style="max-width:${Math.round(w)}px"` : ""}>`;
    out.push({ kind: "img", html: c.marks.href ? `<a href="${esc(c.marks.href)}" target="_blank" rel="noopener noreferrer nofollow">${tag}</a>` : tag, text: "", quote: false, linkText: 0 });
  };

  const walk = (n: Node, c: Ctx) => {
    if (n.nodeType === NodeType.TEXT_NODE) {
      const t = squash((n as unknown as { text: string }).text);
      if (t) runs.push({ ...c.marks, text: t });
      return;
    }
    if (n.nodeType !== NodeType.ELEMENT_NODE) return;
    const el = n as HTMLElement;
    const tag = (el.tagName ?? "").toUpperCase();
    if (tag && (SKIP.has(tag) || hidden(el))) return;
    const each = (x: Ctx) => { for (const k of el.childNodes) walk(k, x); };

    if (!tag) return each(c);
    if (tag === "BR") { runs.push({ href: null, b: false, i: false, code: false, text: "\n" }); return; }
    if (tag === "IMG") return image(el, c);
    if (tag === "HR") { flush(c); out.push({ kind: "hr", html: "<hr>", text: "", quote: false, linkText: 0 }); return; }
    if (tag === "A") {
      const href = webLink(el.getAttribute("href"));
      const label = flat(el.text);
      if (href && !webUrl && WEB.test(label)) webUrl = href;
      if (href && !titleUrl && subject && label === subject) titleUrl = href;
      return each({ ...c, marks: { ...c.marks, href } });
    }
    if (tag === "STRONG" || tag === "B") return each({ ...c, marks: { ...c.marks, b: true } });
    if (tag === "EM" || tag === "I") return each({ ...c, marks: { ...c.marks, i: true } });
    if (tag === "CODE") return each({ ...c, marks: { ...c.marks, code: true } });
    if (/^H[1-6]$/.test(tag)) {
      flush(c);
      const x: Ctx = { ...c, as: tag === "H1" || tag === "H2" ? "h2" : "h3" };
      each(x); flush(x);
      return;
    }
    if (tag === "UL" || tag === "OL") {
      flush(c);
      const list = { ordered: tag === "OL", id: c.list ? c.list.id : ++listId, depth: (c.list?.depth ?? 0) + 1 };
      const x: Ctx = { ...c, list };
      each(x); flush({ ...x, as: "p", list: undefined });
      return;
    }
    if (tag === "LI") { flush(c); const x: Ctx = { ...c, as: "li" }; each(x); flush(x); return; }
    if (tag === "BLOCKQUOTE") { flush(c); const x = { ...c, quote: true }; each(x); flush(x); return; }
    if (tag === "FIGCAPTION") { flush(c); const x: Ctx = { ...c, as: "cap" }; each(x); flush(x); return; }
    if (tag === "TABLE") {
      flush(c);
      const data = dataTable(el);
      if (data) { out.push({ kind: "table", html: data.html, text: data.text, quote: false, linkText: 0 }); return; }
    }
    if (BLOCKS.has(tag)) {
      flush(c);
      const s = styleOf(el);
      const x = /border-left(-width)?:(?!0|none|medium)[^;]*[2-9]px/.test(s) && tag !== "TD" ? { ...c, quote: true } : c;
      each(x); flush(x);
      return;
    }
    // span, font, sup and whatever else: keep going, with the weight its style gives it.
    const s = styleOf(el);
    each(/font-weight:(bold|[6-9]00)/.test(s) || /font-style:italic/.test(s)
      ? { ...c, marks: { ...c.marks, b: c.marks.b || /font-weight:(bold|[6-9]00)/.test(s), i: c.marks.i || /font-style:italic/.test(s) } } : c);
  };

  const plain: Marks = { href: null, b: false, i: false, code: false };
  const start: Ctx = { marks: plain, quote: false, as: "p" };
  walk(root.querySelector("body") ?? root, start);
  flush(start);

  const blocks = clean(out, subject, flat(opts.sender ?? ""));
  const words = blocks.reduce((n, b) => n + (b.text ? b.text.split(/\s+/).length : 0), 0);
  const pics = blocks.filter((b) => b.kind === "img").length;
  return {
    html: render(blocks), words,
    minutes: Math.max(1, Math.round(words / WPM + Math.min(pics, 12) * 0.1)),
    webUrl: webUrl ?? titleUrl, thin: words < THIN_WORDS,
  };
}

function inline(p: Run[]): string {
  let html = "";
  for (let i = 0; i < p.length;) {
    const href = p[i].href;
    let j = i, part = "";
    for (; j < p.length && p[j].href === href; j++) {
      const r = p[j];
      if (r.text === "\n") { part += "<br>"; continue; }
      let t = esc(r.text);
      if (r.code) t = `<code>${t}</code>`;
      if (r.i) t = `<em>${t}</em>`;
      if (r.b) t = `<strong>${t}</strong>`;
      part += t;
    }
    html += href && part.replace(/<[^>]+>/g, "").trim() ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${part}</a>` : part;
    i = j;
  }
  return html.replace(/<\/strong><strong>|<\/em><em>/g, "").trim();
}

/** A real table (rows of figures), as opposed to the tables emails are laid out with. */
function dataTable(el: HTMLElement): { html: string; text: string } | null {
  if (el.querySelector("table") || el.querySelector("img")) return null;
  const rows = el.querySelectorAll("tr").map((r) => r.childNodes.filter((x): x is HTMLElement => x.nodeType === NodeType.ELEMENT_NODE && /^T[DH]$/i.test((x as HTMLElement).tagName ?? "")));
  const cols = Math.max(0, ...rows.map((r) => r.length));
  if (rows.length < 2 || cols < 2 || cols > 8 || !rows.every((r) => r.length === cols)) return null;
  const cell = (x: HTMLElement) => squash(x.text).trim();
  const hasHead = rows[0].every((x) => x.tagName.toUpperCase() === "TH");
  const filled = rows.flat().filter((x) => cell(x)).length / (rows.length * cols);
  if (filled < 0.7 || (!hasHead && rows.length < 3) || rows.flat().some((x) => cell(x).length > 260)) return null;
  const line = (r: HTMLElement[], t: string) => `<tr>${r.map((x) => `<${t}>${esc(cell(x))}</${t}>`).join("")}</tr>`;
  const body = (hasHead ? rows.slice(1) : rows).map((r) => line(r, "td")).join("");
  return { html: `<div class="rd-table"><table>${hasHead ? `<thead>${line(rows[0], "th")}</thead>` : ""}<tbody>${body}</tbody></table></div>`, text: rows.flat().map(cell).join(" ") };
}

/** Take the chrome off both ends: buttons, "view in browser", the repeated title, and everything from the footer on. */
function clean(all: Block[], subject: string, sender: string): Block[] {
  let bs = all.filter((b) => {
    if (!b.text) return true;
    const f = flat(b.text);
    if (!f) return /[*—–•·]/.test(b.text) ? b.text.length <= 6 && b.kind === "p" : false;
    if (CHROME.test(f)) return false;
    return !(subject && f === subject);
  }).map((b) => (b.text && !flat(b.text) ? { ...b, kind: "hr" as Kind, html: "<hr>", text: "" } : b));

  const total = bs.reduce((n, b) => n + b.text.length, 0);
  let seen = 0;
  const cut = bs.findIndex((b) => {
    const late = total ? seen / total >= 0.6 : false;
    seen += b.text.length;
    return late && b.text.length < 700 && FOOTER.test(b.text);
  });
  if (cut > 0) bs = bs.slice(0, cut);

  // "View in browser" lines inside a longer first line, and dates or link bars before the writing starts.
  const firstPara = bs.findIndex((b) => b.text.length > 140);
  bs = bs.filter((b, i) => {
    if (firstPara < 0 || i >= firstPara || !b.text || b.kind === "li") return true;
    const f = flat(b.text);
    if (/\b(read|view|open) (it |this )?(email )?(online|in (your )?browser)\b/.test(f) && f.length < 120) return false;
    if (/^((mon|tues|wednes|thurs|fri|satur|sun)day )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}( \d{4})?$/.test(f)) return false;
    if (sender && (f === sender || f === `by ${sender}`)) return false;
    return !(b.linkText > b.text.length * 0.8 && /[|•·]/.test(b.text));
  });

  // The masthead: pictures before any words are the sender's logo or banner.
  const firstText = bs.findIndex((b) => b.text);
  if (firstText > 0) bs = bs.slice(firstText);
  // Footnotes put their number in its own cell: join it to the note. A number followed by another is a like count.
  bs = bs.flatMap((b, i) => {
    if (!/^\d{1,3}$/.test(b.text) || b.kind !== "p") {
      const n = bs[i - 1];
      return [n && n.kind === "p" && /^\d{1,3}$/.test(n.text) && b.kind === "p" && !/^\d{1,3}$/.test(bs[i - 2]?.text ?? "") ? { ...b, html: `<sup>${n.text}</sup> ${b.html}` } : b];
    }
    return [];
  });

  // Rules only between two pieces of writing, never doubled.
  const tidy: Block[] = [];
  for (const b of bs) {
    if (b.kind === "hr" && (!tidy.length || tidy[tidy.length - 1].kind === "hr")) continue;
    const prev = tidy[tidy.length - 1];
    if (b.text && prev?.text === b.text) continue;
    tidy.push(b);
  }
  while (tidy.length && /^(hr|h2|h3)$/.test(tidy[tidy.length - 1].kind)) tidy.pop();
  return tidy;
}

function render(bs: Block[]): string {
  let html = "", quote = false;
  const lists: { ordered: boolean }[] = [];
  let listId = -1;
  const closeLists = (to = 0) => { while (lists.length > to) html += lists.pop()!.ordered ? "</ol>" : "</ul>"; if (!to) listId = -1; };
  for (const b of bs) {
    if (b.quote !== quote) { closeLists(); html += b.quote ? "<blockquote>" : "</blockquote>"; quote = b.quote; }
    if (b.kind === "li" && b.list) {
      if (b.list.id !== listId) { closeLists(); listId = b.list.id; }
      const depth = Math.min(b.list.depth, 4);
      if (lists.length > depth) closeLists(depth);
      while (lists.length < depth) { lists.push({ ordered: b.list.ordered }); html += b.list.ordered ? "<ol>" : "<ul>"; }
      html += `<li>${b.html}</li>`;
      continue;
    }
    closeLists();
    if (b.kind === "img") html += `<figure>${b.html}</figure>`;
    else if (b.kind === "cap") html += `<p class="rd-cap">${b.html}</p>`;
    else if (b.kind === "hr" || b.kind === "table") html += b.html;
    else html += `<${b.kind === "li" ? "p" : b.kind}>${b.html}</${b.kind === "li" ? "p" : b.kind}>`;
  }
  closeLists();
  if (quote) html += "</blockquote>";
  return html;
}
