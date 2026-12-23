import { sql, USER_ID } from "./db";
import { actionLinks, loadOriginal, type ActionLink } from "./original";
import { todaysPlans } from "./firewall";
import { claudeAsks } from "./claudeask";

/**
 * What Focus shows under the task you're on (Kevin, Dec 15): the parts you can act on and where it came from.
 * For an item Brief Me pulled out (a loop): one line on what it is, the action links in its email (Upgrade,
 * Pay, Sign…) and a way to read the email itself. For a task-tool task: its notes and the docs it links to.
 * Read-only; nothing is marked read or changed anywhere.
 */
export type FocusLink = ActionLink & { kind: "action" | "doc" };
export type FocusCtx = {
  key: string;
  /** One or two plain sentences on what this is. */
  about: string | null;
  links: FocusLink[];
  /** The item's id when its email can be read in the panel. */
  emailLoop: string | null;
  source: string | null;
  sourceUrl: string | null;
  /** Item title and why, for the email panel's header. */
  title: string | null;
  why: string | null;
  /** A Claude chat: its panel shows what it asked, or where it left off. */
  claude?: { id: string; asks: boolean } | null;
};

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", sunsama: "Sunsama", claude: "Claude", missive: "Missive" };
const hostOf = (u: string) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };
const firstSentences = (s: string, max = 220) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = cut.lastIndexOf(". ");
  return end > 60 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1).trimEnd()}…`;
};

/** An item's summary carries the ask itself (Kevin, Dec 23: the end of Claude's questions was cut off), so it gets room. */
const ASK_MAX = 700;

/** The task's own verb ("Upgrade Vercel…", "Renew the domain") also marks a link as the one to act on. */
function verbOf(title: string): RegExp | null {
  const w = title.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
  if (w.length < 4 || /^(the|this|that|with|from|about|check|read|look|think|have|make|send|reply|email|call|review)$/.test(w)) return null;
  return new RegExp(`\\b${w}`, "i");
}

export async function focusContext(key: string, title?: string | null): Promise<FocusCtx | null> {
  if (key.startsWith("loop:")) return loopCtx(key, key.slice(5));
  if (key.startsWith("task:")) return taskCtx(key, key.slice(5), title ?? null);
  return null;
}

async function loopCtx(key: string, id: string): Promise<FocusCtx | null> {
  const [r] = await sql()<{ title: string; why: string | null; summary: string | null; source: string | null; source_url: string | null; dedupe_key: string | null; context: Parameters<typeof claudeAsks>[0]["context"] }[]>`
    select title, why, summary, source, source_url, dedupe_key, context from loops where id = ${id} and user_id = ${USER_ID}`.catch(() => []);
  if (!r) return null;
  const mail = r.source === "gmail" || (r.dedupe_key ?? "").startsWith("missive:");
  const o = mail ? await loadOriginal(id).catch(() => null) : null;
  // The email's own action links, plus any whose label starts with the task's verb (Vercel's "Upgrade to Pro").
  const links: FocusLink[] = [];
  if (o) {
    const more = o.html || o.text ? actionLinks(o.html ?? "", o.html ? "" : o.text, verbOf(r.title), 3) : [];
    for (const a of [...o.actions, ...more]) if (!links.some((l) => l.url === a.url)) links.push({ ...a, kind: "action" });
    if (o.otp?.link && !links.some((l) => l.url === o.otp!.link!.url)) links.unshift({ ...o.otp.link, kind: "action" });
  }
  return {
    key, about: r.summary ? firstSentences(r.summary, ASK_MAX) : r.why ? firstSentences(r.why, ASK_MAX) : null,
    links: links.slice(0, 3), emailLoop: o && r.source === "gmail" ? id : null,
    source: r.source ? SRC[r.source] ?? r.source : null, sourceUrl: r.source_url, title: r.title, why: r.why,
    claude: r.source === "claude" ? { id, asks: claudeAsks(r) } : null,
  };
}

async function taskCtx(key: string, id: string, title: string | null): Promise<FocusCtx | null> {
  for (const plan of await todaysPlans().catch(() => [])) {
    const t = (plan.plan.tasks ?? []).find((x) => (x.id ?? x.title) === id || (!!title && x.title === title));
    if (!t) continue;
    const links: FocusLink[] = [];
    for (const l of t.linked ?? []) {
      if (!l.url || links.some((x) => x.url === l.url)) continue;
      links.push({ url: l.url, host: hostOf(l.url), label: (l.title ?? hostOf(l.url)).slice(0, 48), kind: "doc" });
    }
    // Links written into the task's notes count too.
    for (const m of (t.notes ?? "").matchAll(/https?:\/\/[^\s)>\]]+/g)) {
      const url = m[0].replace(/[.,;]+$/, "");
      if (links.some((x) => x.url === url)) continue;
      links.push({ url, host: hostOf(url), label: hostOf(url), kind: "doc" });
    }
    const notes = (t.notes ?? "").replace(/https?:\/\/\S+/g, "").trim();
    return {
      key, about: notes ? firstSentences(notes) : null, links: links.slice(0, 3), emailLoop: null,
      source: SRC[plan.source] ?? plan.source, sourceUrl: t.url ?? null, title: t.title, why: null,
    };
  }
  return null;
}
