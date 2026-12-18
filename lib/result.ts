/**
 * What an agent made, readable inside Brief Me (Dec 11 2026: "show the result or embed it here so I don't have
 * to leave"). The agent saves the full result as Markdown when it finishes (dispatch_update result_body), using
 * whatever connector it wrote with, so no tool is hardcoded. When the app holds a token that can read the result
 * live (Notion, GitHub) it refreshes the copy, so edits Kevin made there show up here too.
 */
import { sql, USER_ID } from "./db";
import { notionPageId } from "./notion";
import { resultWhere } from "./resultplace";
import { unescapeMd } from "./unescape";

export type AgentResult = {
  title: string | null;
  md: string | null;
  /** Where the result lives, e.g. "Notion", "GitHub". */
  where: string | null;
  /** When the copy shown was read. */
  at: string | null;
  live: boolean;
};

const MAX = 60_000;

export async function loadAgentResult(dispatchId: string): Promise<AgentResult> {
  const db = sql();
  const [d] = await db<{ result_url: string | null; result_title: string | null; result_body: string | null; result_body_at: Date | null }[]>`
    select result_url, result_title, result_body, result_body_at from dispatches where id = ${dispatchId} and user_id = ${USER_ID}`;
  if (!d) return { title: null, md: null, where: null, at: null, live: false };
  const where = resultWhere(d.result_url);
  const fresh = d.result_url ? await readLive(d.result_url).catch(() => null) : null;
  if (fresh?.md) {
    const md = fresh.md.slice(0, MAX);
    await db`update dispatches set result_body = ${md}, result_title = coalesce(${fresh.title}, result_title), result_body_at = now()
      where id = ${dispatchId} and user_id = ${USER_ID}`.catch(() => null);
    return { title: fresh.title ?? d.result_title, md, where, at: new Date().toISOString(), live: true };
  }
  return { title: d.result_title, md: unescapeMd(d.result_body) ?? null, where, at: d.result_body_at ? new Date(d.result_body_at).toISOString() : null, live: false };
}

async function readLive(url: string): Promise<{ title: string | null; md: string } | null> {
  if (process.env.NOTION_TOKEN && /notion\.(so|site|com)\//.test(url)) {
    const id = notionPageId(url) ?? url.split("?")[0].match(/([0-9a-f]{32})/i)?.[1] ?? null;
    if (id) return notionPage(id);
  }
  if (process.env.GITHUB_TOKEN) {
    const m = url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
    if (m) return githubPr(m[1], m[2], m[3]);
  }
  return null;
}

// ---- Notion: page blocks to Markdown -------------------------------------------------------------------

type RT = { plain_text: string; href?: string | null; annotations?: { bold?: boolean; italic?: boolean; code?: boolean; strikethrough?: boolean } };
type Block = { id: string; type: string; has_children?: boolean; [k: string]: unknown };

async function notion<T>(path: string): Promise<T> {
  const r = await fetch(`https://api.notion.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, "Notion-Version": "2022-06-28" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`notion ${r.status}`);
  return r.json() as Promise<T>;
}

async function children(id: string): Promise<Block[]> {
  const out: Block[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await notion<{ results: Block[]; has_more: boolean; next_cursor: string | null }>(`blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
    out.push(...r.results);
    if (!r.has_more || !r.next_cursor) break;
    cursor = r.next_cursor;
  }
  return out;
}

const inline = (rt: RT[] = []) => rt.map((t) => {
  let s = t.plain_text.replace(/([*_`|\\])/g, "\\$1");
  const a = t.annotations ?? {};
  if (a.code) s = "`" + t.plain_text + "`";
  if (a.bold) s = `**${s}**`;
  if (a.italic) s = `*${s}*`;
  if (a.strikethrough) s = `~~${s}~~`;
  if (t.href) s = `[${s}](${t.href})`;
  return s;
}).join("");

async function blocksToMd(blocks: Block[], depth = 0): Promise<string[]> {
  const lines: string[] = [];
  const pad = "  ".repeat(depth);
  let n = 0;
  for (const b of blocks) {
    const v = (b[b.type] ?? {}) as { rich_text?: RT[]; checked?: boolean; language?: string; has_column_header?: boolean; cells?: RT[][] };
    const text = inline(v.rich_text);
    n = b.type === "numbered_list_item" ? n + 1 : 0;
    switch (b.type) {
      case "heading_1": lines.push("", `## ${text}`, ""); break;
      case "heading_2": lines.push("", `## ${text}`, ""); break;
      case "heading_3": lines.push("", `### ${text}`, ""); break;
      case "bulleted_list_item": lines.push(`${pad}- ${text}`); break;
      case "numbered_list_item": lines.push(`${pad}${n}. ${text}`); break;
      case "to_do": lines.push(`${pad}- [${v.checked ? "x" : " "}] ${text}`); break;
      case "quote": case "callout": lines.push("", `> ${text}`, ""); break;
      case "code": lines.push("", "```", (v.rich_text ?? []).map((t) => t.plain_text).join(""), "```", ""); break;
      case "divider": lines.push("", "---", ""); break;
      case "paragraph": if (depth) lines.push(`${pad}  ${text}`); else lines.push("", text, ""); break;
      case "toggle": lines.push(`${pad}- ${text}`); break;
      case "table": {
        const rows = await children(b.id);
        const cells = rows.map((r) => ((r.table_row as { cells: RT[][] })?.cells ?? []).map((c) => inline(c).replace(/\n/g, " ")));
        if (cells.length) {
          lines.push("", `| ${cells[0].join(" | ")} |`, `| ${cells[0].map(() => "---").join(" | ")} |`, ...cells.slice(1).map((c) => `| ${c.join(" | ")} |`), "");
        }
        continue;
      }
      case "child_page": lines.push(`${pad}- ${(b.child_page as { title?: string })?.title ?? "Subpage"}`); break;
      default: if (text) lines.push(`${pad}${text}`);
    }
    if (b.has_children && depth < 2 && b.type !== "child_page") lines.push(...(await blocksToMd(await children(b.id), depth + 1)));
  }
  return lines;
}

async function notionPage(id: string) {
  const page = await notion<{ properties: Record<string, { type: string; title?: RT[] }> }>(`pages/${id}`);
  const t = Object.values(page.properties).find((p) => p.type === "title");
  const title = t?.title?.map((x) => x.plain_text).join("") || null;
  const md = (await blocksToMd(await children(id))).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return md ? { title, md } : null;
}

// ---- GitHub: a pull request as a short readable page ------------------------------------------------------

async function githubPr(owner: string, repo: string, num: string) {
  const h = { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "brief-me" };
  const base = `https://api.github.com/repos/${owner}/${repo}/pulls/${num}`;
  const [pr, files] = await Promise.all([
    fetch(base, { headers: h, signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${base}/files?per_page=100`, { headers: h, signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : [])),
  ]) as [{ title: string; body: string | null; state: string; draft: boolean; merged: boolean; additions: number; deletions: number } | null, { filename: string; additions: number; deletions: number }[]];
  if (!pr) return null;
  const state = pr.merged ? "Merged" : pr.state === "closed" ? "Closed" : pr.draft ? "Draft" : "Open";
  const list = files.slice(0, 40).map((f) => `- \`${f.filename}\` +${f.additions} −${f.deletions}`);
  const md = [
    `*${state} pull request in ${owner}/${repo} · +${pr.additions} −${pr.deletions}*`, "",
    (pr.body ?? "").replace(/<!--[\s\S]*?-->/g, "").trim(), "",
    files.length ? `## Files changed (${files.length})` : "", "", ...list,
  ].join("\n").trim();
  return { title: pr.title, md };
}
