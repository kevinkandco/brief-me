/**
 * Notion comment replies. With NOTION_TOKEN (an internal integration that has "Insert comments"
 * and is shared with Kevin's pages) a reply posts at once, shown in Notion as the Brief Me
 * integration. Without it, the check-in posts the confirmed reply through Kevin's own Notion
 * connector, so it shows as Kevin. Either way, only after Kevin confirms in the app.
 */

const API = "https://api.notion.com/v1";
const VERSION = "2022-06-28";

export const notionReady = () => !!process.env.NOTION_TOKEN;

/** Pull a Notion page id from a notion: dedupe key or a notion.so / notion.site URL. */
export function notionPageId(...candidates: (string | null | undefined)[]): string | null {
  for (const c of candidates) {
    if (!c) continue;
    if (c.startsWith("notion:")) return c.slice(7).replace(/-/g, "");
    if (/notion\.(so|site)\//.test(c)) {
      const m = c.split("?")[0].match(/([0-9a-f]{32})(?!.*[0-9a-f]{32})/i) ?? c.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      if (m) return m[1].replace(/-/g, "");
    }
  }
  return null;
}

export async function notion<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, "Notion-Version": VERSION, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`notion ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

/** Reply in the newest comment thread on the page, or start one if there is none. */
export async function postNotionComment(pageId: string, text: string, discussionId?: string | null) {
  let discussion = discussionId ?? null;
  if (!discussion) {
    const list = await notion<{ results: { discussion_id: string; created_time: string }[] }>(`comments?block_id=${pageId}&page_size=100`).catch(() => ({ results: [] }));
    const newest = [...list.results].sort((a, b) => a.created_time.localeCompare(b.created_time)).pop();
    discussion = newest?.discussion_id ?? null;
  }
  const rich_text = [{ type: "text", text: { content: text.slice(0, 2000) } }];
  const body = discussion ? { discussion_id: discussion, rich_text } : { parent: { page_id: pageId }, rich_text };
  const c = await notion<{ id: string; discussion_id: string }>("comments", { method: "POST", body: JSON.stringify(body) });
  return { id: c.id, discussionId: c.discussion_id };
}
