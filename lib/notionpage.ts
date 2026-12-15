/**
 * A Notion page read inside Brief Me, with its comments, so Kevin can review and comment without leaving
 * (Dec 15, Paper Pa1P F). Needs NOTION_TOKEN: an internal integration with read content, read comments and
 * insert comments, shared with the page (••• › Connections). Comments post as that integration ("Brief Me").
 * Notion lets an app comment on a whole block (a line) or the page, not on a highlighted range of words.
 */
import { notionPageId } from "./notion";

const API = "https://api.notion.com/v1";
const READ_VERSION = "2022-06-28";
// Comments on a block (parent.block_id) came in a later API version.
const COMMENT_VERSION = "2026-03-11";

type RT = { plain_text: string; href?: string | null; annotations?: { bold?: boolean; italic?: boolean; code?: boolean; strikethrough?: boolean } };
type Block = { id: string; type: string; has_children?: boolean; [k: string]: unknown };

export type NBlock = { id: string; md: string; text: string; commentable: boolean };
export type NComment = { id: string; discussion: string; block: string | null; by: string; bot: boolean; at: string; text: string };
export type NPage =
  | { ok: true; id: string; url: string; title: string; edited: string | null; editedBy: string | null; blocks: NBlock[] }
  | { ok: false; reason: "no_token" | "not_shared" | "not_notion" | "error"; url: string };

async function notion<T>(path: string, init?: RequestInit & { version?: string }): Promise<T> {
  const r = await fetch(`${API}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, "Notion-Version": init?.version ?? READ_VERSION, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(9000),
    cache: "no-store",
  });
  if (!r.ok) {
    const e = new Error(`notion ${r.status}: ${(await r.text()).slice(0, 160)}`) as Error & { status?: number };
    e.status = r.status;
    throw e;
  }
  return r.json() as Promise<T>;
}

export function pageIdOf(url: string): string | null {
  return notionPageId(url) ?? (/notion\.(so|site|com)\//.test(url) ? url.split("?")[0].split("#")[0].match(/([0-9a-f]{32})(?!.*[0-9a-f]{32})/i)?.[1] ?? null : null);
}
export const isNotionUrl = (url: string) => /(^|\.)notion\.(so|site|com)\//.test(url.replace(/^https?:\/\//, "")) || /notion\.(so|site|com)\//.test(url);

const users = new Map<string, { name: string; bot: boolean }>();
async function userName(id: string | undefined): Promise<{ name: string; bot: boolean }> {
  if (!id) return { name: "Someone", bot: false };
  const hit = users.get(id);
  if (hit) return hit;
  const u = await notion<{ name?: string; type?: string }>(`users/${id}`).catch(() => null);
  const v = { name: u?.name || (u?.type === "bot" ? "Brief Me" : "Someone"), bot: u?.type === "bot" };
  users.set(id, v);
  return v;
}

const esc = (s: string) => s.replace(/([*_`|\\])/g, "\\$1");
const inline = (rt: RT[] = []) => rt.map((t) => {
  const a = t.annotations ?? {};
  // Markers hug the words: "**The ask:** " reads as bold, "**The ask: **" doesn't.
  const [, lead, core, trail] = t.plain_text.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? ["", "", t.plain_text, ""];
  if (!core) return t.plain_text;
  let s = a.code ? "`" + core + "`" : esc(core);
  if (a.bold) s = `**${s}**`;
  if (a.italic) s = `*${s}*`;
  if (a.strikethrough) s = `~~${s}~~`;
  if (t.href) s = `[${s}](${t.href})`;
  return lead + s + trail;
}).join("");

async function children(id: string): Promise<Block[]> {
  const out: Block[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 4; i++) {
    const r = await notion<{ results: Block[]; has_more: boolean; next_cursor: string | null }>(`blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
    out.push(...r.results);
    if (!r.has_more || !r.next_cursor) break;
    cursor = r.next_cursor;
  }
  return out;
}

/** Each block becomes one row Kevin can comment on. Nested lists come along one level deep. */
async function toBlocks(list: Block[], depth = 0): Promise<NBlock[]> {
  const out: NBlock[] = [];
  let n = 0;
  const pad = "  ".repeat(depth);
  for (const b of list) {
    const v = (b[b.type] ?? {}) as { rich_text?: RT[]; checked?: boolean };
    const text = inline(v.rich_text);
    const plain = (v.rich_text ?? []).map((t) => t.plain_text).join("");
    n = b.type === "numbered_list_item" ? n + 1 : 0;
    let md: string | null = null;
    switch (b.type) {
      case "heading_1": case "heading_2": md = `## ${text}`; break;
      case "heading_3": md = `### ${text}`; break;
      case "bulleted_list_item": case "toggle": md = `${pad}- ${text}`; break;
      case "numbered_list_item": md = `${pad}${n}. ${text}`; break;
      case "to_do": md = `${pad}- [${v.checked ? "x" : " "}] ${text}`; break;
      case "quote": case "callout": md = `> ${text}`; break;
      case "code": md = "```\n" + plain + "\n```"; break;
      case "divider": md = "---"; break;
      case "paragraph": md = text; break;
      case "child_page": md = `- ${(b.child_page as { title?: string })?.title ?? "Subpage"}`; break;
      case "table": {
        const rows = await children(b.id).catch(() => []);
        const cells = rows.map((r) => ((r.table_row as { cells: RT[][] })?.cells ?? []).map((c) => inline(c).replace(/\n/g, " ")));
        if (cells.length) md = [`| ${cells[0].join(" | ")} |`, `| ${cells[0].map(() => "---").join(" | ")} |`, ...cells.slice(1).map((c) => `| ${c.join(" | ")} |`)].join("\n");
        break;
      }
      default: md = text || null;
    }
    if (md != null && (md.trim() || b.type === "paragraph")) out.push({ id: b.id, md, text: plain, commentable: !!plain.trim() || b.type === "table" });
    if (b.has_children && depth < 1 && b.type !== "child_page" && b.type !== "table") out.push(...(await toBlocks(await children(b.id).catch(() => []), depth + 1)));
    if (out.length > 300) break;
  }
  // Empty paragraphs are spacing in Notion; one is enough.
  return out.filter((b, i) => b.md.trim() || (i > 0 && out[i - 1].md.trim()));
}

export async function loadNotionPage(url: string): Promise<NPage> {
  if (!process.env.NOTION_TOKEN) return { ok: false, reason: "no_token", url };
  const id = pageIdOf(url);
  if (!id) return { ok: false, reason: "not_notion", url };
  try {
    const page = await notion<{ id: string; url?: string; last_edited_time?: string; last_edited_by?: { id: string }; properties: Record<string, { type: string; title?: RT[] }> }>(`pages/${id}`);
    const t = Object.values(page.properties ?? {}).find((p) => p.type === "title");
    const title = t?.title?.map((x) => x.plain_text).join("") || "Untitled";
    const [blocks, by] = await Promise.all([toBlocks(await children(id)), userName(page.last_edited_by?.id)]);
    return { ok: true, id: page.id, url: page.url ?? url, title, edited: page.last_edited_time ?? null, editedBy: by.name === "Someone" ? null : by.name, blocks };
  } catch (e) {
    const s = (e as { status?: number }).status;
    return { ok: false, reason: s === 404 || s === 403 || s === 401 ? "not_shared" : "error", url };
  }
}

type RawComment = { id: string; discussion_id: string; parent?: { type: string; block_id?: string; page_id?: string }; created_time: string; created_by?: { id: string }; rich_text?: RT[] };

async function commentsOn(blockId: string): Promise<RawComment[]> {
  const r = await notion<{ results: RawComment[] }>(`comments?block_id=${blockId}&page_size=100`).catch(() => ({ results: [] as RawComment[] }));
  return r.results;
}

/**
 * Open comments on the page and on its lines. Notion has no "which blocks have comments" lookup, so this asks per
 * block, a few at a time (Notion allows about 3 requests a second), for at most the first 60 lines.
 */
export async function loadNotionComments(pageId: string, blockIds: string[]): Promise<NComment[]> {
  if (!process.env.NOTION_TOKEN) return [];
  const raw: RawComment[] = [...(await commentsOn(pageId))];
  const ids = blockIds.slice(0, 60);
  for (let i = 0; i < ids.length; i += 4) {
    const batch = await Promise.all(ids.slice(i, i + 4).map((b) => commentsOn(b).then((cs) => cs.map((c) => ({ ...c, parent: { type: "block_id", block_id: b } })))));
    raw.push(...batch.flat());
  }
  const seen = new Set<string>();
  const out: NComment[] = [];
  for (const c of raw.sort((a, b) => a.created_time.localeCompare(b.created_time))) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const u = await userName(c.created_by?.id);
    out.push({
      id: c.id, discussion: c.discussion_id, block: c.parent?.type === "block_id" ? c.parent.block_id ?? null : null,
      by: u.name, bot: u.bot, at: c.created_time, text: (c.rich_text ?? []).map((t) => t.plain_text).join(""),
    });
  }
  // A reply in a thread belongs with the thread's first comment, wherever Notion filed it.
  const home = new Map<string, string | null>();
  for (const c of out) if (!home.has(c.discussion)) home.set(c.discussion, c.block);
  return out.map((c) => ({ ...c, block: home.get(c.discussion) ?? c.block }));
}

/** Comment on a line, on the page, or reply in a thread. Plain text; Notion shows it as the Brief Me integration. */
export async function addNotionComment(a: { pageId: string; blockId?: string | null; discussion?: string | null; text: string }): Promise<NComment> {
  const rich_text = [{ type: "text", text: { content: a.text.slice(0, 2000) } }];
  const body = a.discussion ? { discussion_id: a.discussion, rich_text }
    : a.blockId ? { parent: { block_id: a.blockId }, rich_text }
    : { parent: { page_id: a.pageId }, rich_text };
  const c = await notion<RawComment>("comments", { method: "POST", body: JSON.stringify(body), version: a.blockId && !a.discussion ? COMMENT_VERSION : READ_VERSION });
  return { id: c.id, discussion: c.discussion_id, block: a.blockId ?? null, by: "You, via Brief Me", bot: true, at: c.created_time ?? new Date().toISOString(), text: a.text };
}
