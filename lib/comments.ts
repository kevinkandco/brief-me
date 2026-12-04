/**
 * Comment replies on work tools: Notion, Linear, Asana and GitHub. Each tool posts at once when its
 * token is set in Vercel (Linear, Asana and GitHub tokens are personal, so the comment shows as Kevin;
 * Notion's integration shows as "Brief Me"). Without a token the check-in posts the confirmed text
 * through Kevin's connector for that tool, if he has one. Nothing posts unless Kevin confirmed it.
 */
import { notionPageId, notionReady, postNotionComment } from "./notion";

export type Tool = "notion" | "linear" | "asana" | "github";
export const TOOL_NAME: Record<Tool, string> = { notion: "Notion", linear: "Linear", asana: "Asana", github: "GitHub" };
export const isTool = (s: string | null | undefined): s is Tool => !!s && s in TOOL_NAME;

type Row = { dedupe_key: string; source_url: string | null; context: Record<string, unknown> | null };

/** The thing to comment on, parsed from the dedupe key or the link. */
export function commentTarget(tool: Tool, row: Row): string | null {
  const key = row.dedupe_key ?? "";
  const urls = [row.source_url, row.context?.page_url as string | undefined, row.context?.item_url as string | undefined].filter(Boolean) as string[];
  if (tool === "notion") return notionPageId(key, ...urls);
  if (key.startsWith(`${tool}:`)) return key.slice(tool.length + 1);
  for (const u of urls) {
    if (tool === "github") { const m = u.match(/github\.com\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)/); if (m) return `${m[1]}/${m[2]}#${m[3]}`; }
    if (tool === "linear") { const m = u.match(/linear\.app\/[^/]+\/issue\/([A-Z0-9]+-\d+)/i); if (m) return m[1].toUpperCase(); }
    if (tool === "asana") { const m = u.match(/app\.asana\.com\/\d+\/(?:\d+\/)?(?:project\/\d+\/)?(?:task\/)?(\d{6,})/); if (m) return m[1]; }
  }
  return null;
}

export function toolReady(tool: Tool): boolean {
  if (tool === "notion") return notionReady();
  if (tool === "linear") return !!process.env.LINEAR_API_KEY;
  if (tool === "asana") return !!process.env.ASANA_TOKEN;
  return !!process.env.GITHUB_TOKEN;
}

async function ok(res: Response, what: string) {
  if (!res.ok) throw new Error(`${what} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Post the comment now. Returns extra context to store on the item. */
export async function postComment(tool: Tool, target: string, text: string, row: Row): Promise<Record<string, unknown>> {
  if (tool === "notion") {
    const c = await postNotionComment(target, text, (row.context?.discussion_id as string | undefined) ?? null);
    return { discussion_id: c.discussionId };
  }
  if (tool === "github") {
    const m = target.match(/^([^/]+)\/([^#]+)#(\d+)$/);
    if (!m) throw new Error("Couldn't tell which GitHub issue this is");
    const c = await ok(await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}/issues/${m[3]}/comments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "brief-me" },
      body: JSON.stringify({ body: text }),
    }), "github");
    return { comment_url: c.html_url };
  }
  if (tool === "linear") {
    const gql = (query: string, variables: Record<string, unknown>) =>
      fetch("https://api.linear.app/graphql", { method: "POST", headers: { Authorization: process.env.LINEAR_API_KEY!, "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }) }).then((r) => ok(r, "linear"));
    const issue = await gql("query($id: String!) { issue(id: $id) { id } }", { id: target });
    const issueId = issue?.data?.issue?.id;
    if (!issueId) throw new Error("Couldn't find that Linear issue");
    const r = await gql("mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { url } } }", { input: { issueId, body: text } });
    if (!r?.data?.commentCreate?.success) throw new Error("Linear didn't take the comment");
    return { comment_url: r.data.commentCreate.comment?.url };
  }
  const c = await ok(await fetch(`https://app.asana.com/api/1.0/tasks/${target}/stories`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.ASANA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ data: { text } }),
  }), "asana");
  return { comment_id: c?.data?.gid };
}

/** Live check of each work tool's token, for Settings. Never throws; at most a few seconds. */
export async function toolStatus(): Promise<{ tool: Tool; line: string; ok: boolean }[]> {
  const t = (ms: number) => AbortSignal.timeout(ms);
  const check = async (tool: Tool): Promise<{ tool: Tool; line: string; ok: boolean }> => {
    const name = TOOL_NAME[tool];
    if (!toolReady(tool)) {
      return { tool, ok: false, line: tool === "notion" ? "Notion: replies post as you at the next check-in, through your Notion connector." : `${name}: not connected. Replies wait for a token in Vercel.` };
    }
    try {
      if (tool === "notion") {
        const h = { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
        const me = await fetch("https://api.notion.com/v1/users/me", { headers: h, signal: t(4000) });
        if (!me.ok) return { tool, ok: false, line: `Notion: the token was rejected (${me.status}). Check NOTION_TOKEN.` };
        const s = await fetch("https://api.notion.com/v1/search", { method: "POST", headers: h, body: JSON.stringify({ page_size: 100 }), signal: t(4000) }).then((r) => r.json()).catch(() => null);
        const n = s?.results?.length ?? 0;
        return n
          ? { tool, ok: true, line: `Notion: connected, and it can see ${s?.has_more ? "100+" : n} pages. Replies post right away as “Brief Me”.` }
          : { tool, ok: false, line: "Notion: connected, but no pages are shared with it yet, so replies can't post. Add Brief Me under ••• → Connections on your pages." };
      }
      if (tool === "github") {
        const r = await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "brief-me" }, signal: t(4000) });
        if (!r.ok) return { tool, ok: false, line: `GitHub: the token was rejected (${r.status}). Check GITHUB_TOKEN.` };
        const u = (await r.json()) as { login?: string };
        return { tool, ok: true, line: `GitHub: connected as ${u.login}. Replies post right away as you.` };
      }
      if (tool === "linear") {
        const r = await fetch("https://api.linear.app/graphql", { method: "POST", headers: { Authorization: process.env.LINEAR_API_KEY!, "Content-Type": "application/json" }, body: JSON.stringify({ query: "{ viewer { name } }" }), signal: t(4000) });
        const j = r.ok ? await r.json() : null;
        return j?.data?.viewer ? { tool, ok: true, line: `Linear: connected as ${j.data.viewer.name}. Replies post right away as you.` } : { tool, ok: false, line: "Linear: the key was rejected. Check LINEAR_API_KEY." };
      }
      const r = await fetch("https://app.asana.com/api/1.0/users/me", { headers: { Authorization: `Bearer ${process.env.ASANA_TOKEN}` }, signal: t(4000) });
      const j = r.ok ? await r.json() : null;
      return j?.data ? { tool, ok: true, line: `Asana: connected as ${j.data.name}. Replies post right away as you.` } : { tool, ok: false, line: "Asana: the token was rejected. Check ASANA_TOKEN." };
    } catch {
      return { tool, ok: false, line: `${name}: couldn't reach it just now. Refresh to try again.` };
    }
  };
  return Promise.all((["notion", "github", "linear", "asana"] as Tool[]).map(check));
}
