import { Fragment, type ReactNode } from "react";
import { unescapeMd } from "@/lib/unescape";

/**
 * A small, safe Markdown reader for agent results shown in the item panel (Notion pages, docs, PR write-ups).
 * No HTML is ever injected: everything becomes React text. Handles headings, paragraphs, lists (with nesting and
 * check boxes), quotes, code, rules, pipe tables, and inline bold/italic/strike/code/links. Notion's inline tags
 * (<b>, <i>, <u>, <s>, <code>, <br>) are understood; any other tag is dropped and its text kept.
 */
export function Markdown({ md }: { md: string }) {
  return <div className="md">{blocks(clean(md))}</div>;
}

function clean(md: string) {
  const c = md.match(/<content>([\s\S]*?)<\/content>/);
  let s = unescapeMd(c ? c[1] : md);
  s = s.replace(/<(properties|ancestor-path|iconMetadata)>[\s\S]*?<\/\1>/g, "");
  return s.replace(/\r\n/g, "\n");
}

type Li = { depth: number; ordered: boolean; check: null | boolean; text: string; n?: number };

function blocks(src: string): ReactNode[] {
  const lines = src.split("\n");
  const out: ReactNode[] = [];
  let para: string[] = [];
  let k = 0;
  const flush = () => { if (para.length) { out.push(<p key={k++}>{inline(para.join(" "))}</p>); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { flush(); continue; }
    // Code fence
    if (t.startsWith("```")) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith("```"); i++) body.push(lines[i]);
      out.push(<pre key={k++}><code>{body.join("\n")}</code></pre>);
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); const lvl = Math.min(Math.max(h[1].length, 2), 4); const H = `h${lvl}` as "h2" | "h3" | "h4"; out.push(<H key={k++}>{inline(h[2].replace(/\s+#+$/, ""))}</H>); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push(<hr key={k++} />); continue; }
    // Table: a pipe row followed by a separator row
    if (t.startsWith("|") && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) {
      flush();
      const row = (r: string) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());
      const head = row(t);
      const body: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) body.push(row(lines[i]));
      i--;
      out.push(
        // Wide tables (4+ columns) turn into one card per row when the panel is narrow (phone, docked panel),
        // each cell labelled with its column name. Narrow tables stay tables and scroll sideways if they must.
        <div className={head.length > 3 ? "md-tw md-wide" : "md-tw"} key={k++}>
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
            <tbody>{body.map((r, a) => <tr key={a}>{head.map((h, j) => <td key={j} data-label={plain(h)} className={(r[j] ?? "").trim() ? undefined : "md-nil"}><span>{inline(r[j] ?? "")}</span></td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (t.startsWith(">")) {
      flush();
      const q: string[] = [];
      for (; i < lines.length && lines[i].trim().startsWith(">"); i++) q.push(lines[i].trim().replace(/^>\s?/, ""));
      i--;
      out.push(<blockquote key={k++}>{inline(q.join(" "))}</blockquote>);
      continue;
    }
    const li = listItem(line);
    if (li) {
      flush();
      const items: Li[] = [];
      for (; i < lines.length; i++) {
        const it = listItem(lines[i]);
        if (it) { items.push(it); continue; }
        // A wrapped or indented continuation line belongs to the item above.
        if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1].text += " " + lines[i].trim(); continue; }
        break;
      }
      i--;
      out.push(<Fragment key={k++}>{list(items, 0)}</Fragment>);
      continue;
    }
    para.push(t);
  }
  flush();
  return out;
}

function listItem(line: string): Li | null {
  const m = line.match(/^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/);
  if (!m) return null;
  const depth = Math.floor(m[1].replace(/\t/g, "  ").length / 2);
  let text = m[4];
  let check: null | boolean = null;
  const c = text.match(/^\[( |x|X)\]\s+(.*)$/);
  if (c) { check = c[1] !== " "; text = c[2]; }
  return { depth, ordered: !!m[3], check, text, n: m[3] ? Number(m[3]) : undefined };
}

/** Builds nested lists from a flat run of items, starting at the given depth. */
function list(items: Li[], depth: number): ReactNode {
  const groups: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < items.length) {
    const ordered = items[i].ordered;
    const lis: ReactNode[] = [];
    const start = items[i].n;
    while (i < items.length && items[i].depth <= depth && items[i].ordered === ordered) {
      const it = items[i];
      const kids: Li[] = [];
      for (i++; i < items.length && items[i].depth > depth; i++) kids.push(items[i]);
      lis.push(
        <li key={lis.length} className={it.check === null ? undefined : `md-cb${it.check ? " on" : ""}`}>
          {it.check === null ? null : <span className="md-box" aria-hidden>{it.check ? "✓" : ""}</span>}
          {inline(it.text)}
          {kids.length ? list(kids.map((c) => ({ ...c, depth: c.depth - depth - 1 })), 0) : null}
        </li>,
      );
    }
    if (!lis.length) { i++; continue; }
    groups.push(ordered ? <ol key={k++} start={start && start !== 1 ? start : undefined}>{lis}</ol> : <ul key={k++}>{lis}</ul>);
  }
  return <>{groups}</>;
}

// ---- Inline ------------------------------------------------------------------------------------------------

const TAGS: Record<string, string> = { b: "strong", strong: "strong", i: "em", em: "em", u: "u", s: "s", del: "s", code: "code" };

function inline(src: string): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = "";
  let k = 0;
  const push = (n: ReactNode) => { if (buf) { out.push(buf); buf = ""; } out.push(<Fragment key={k++}>{n}</Fragment>); };
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length && /[\\`*_{}\[\]()#+\-.!|$~<>]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    let m: RegExpMatchArray | null;
    if (ch === "`" && (m = rest.match(/^`([^`]+)`/))) { push(<code>{m[1]}</code>); i += m[0].length; continue; }
    if (ch === "<") {
      if ((m = rest.match(/^<br\s*\/?>/i))) { push(<br />); i += m[0].length; continue; }
      if ((m = rest.match(/^<(b|strong|i|em|u|s|del|code)>([\s\S]*?)<\/\1>/i))) {
        const T = TAGS[m[1].toLowerCase()] as "strong";
        push(T === ("code" as string) ? <code>{m[2]}</code> : <T>{inline(m[2])}</T>);
        i += m[0].length; continue;
      }
      if ((m = rest.match(/^<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i))) { push(link(m[1], inline(m[2]))); i += m[0].length; continue; }
      if ((m = rest.match(/^<\/?[a-z][a-z0-9-]*(\s[^>]*)?\/?>/i))) { i += m[0].length; continue; }
    }
    if (ch === "[" && (m = rest.match(/^\[((?:\\.|[^\]])+)\]\(([^)\s]+)\)/))) { push(link(m[2], inline(m[1]))); i += m[0].length; continue; }
    if ((ch === "*" || ch === "_") && (m = rest.match(/^(\*\*|__)(?=\S)([\s\S]+?\S)\1/))) { push(<strong>{inline(m[2])}</strong>); i += m[0].length; continue; }
    if (ch === "~" && (m = rest.match(/^~~(?=\S)([\s\S]+?\S)~~/))) { push(<s>{inline(m[1])}</s>); i += m[0].length; continue; }
    if ((ch === "*" || (ch === "_" && !/\w/.test(src[i - 1] ?? ""))) && (m = rest.match(ch === "*" ? /^\*(?=\S)([\s\S]+?\S)\*(?!\*)/ : /^_(?=\S)([\s\S]+?\S)_(?!\w)/))) {
      push(<em>{inline(m[1])}</em>); i += m[0].length; continue;
    }
    if (ch === "h" && (m = rest.match(/^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/))) { push(link(m[0], m[0])); i += m[0].length; continue; }
    buf += ch;
    i++;
  }
  if (buf) out.push(buf);
  return out;
}

function link(href: string, label: ReactNode) {
  const safe = /^(https?:|mailto:)/i.test(href) ? href : null;
  return safe ? <a href={safe} target="_blank" rel="noreferrer">{label}</a> : <>{label}</>;
}

/** A header cell's text without Markdown marks, for the card labels. */
function plain(s: string) {
  return s.replace(/<[^>]+>/g, "").replace(/[*_`~]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
}
