import { sql, USER_ID } from "./db";
import { getIntegration, saveIntegration } from "./realtime";

/**
 * Work in Kevin's OTHER Claude projects, seen through the pull requests their threads open.
 *
 * Brief Me can't list threads in another Claude project, and those threads only report themselves when their
 * project's instructions tell them to (report_work). But every PR a project thread opens starts with the
 * attribution line:
 *
 *   <!-- claude-projects-attribution: {"github_login":"…"} -->
 *   _Requested by … · [project thread](https://claude.ai/code/project/<chan>?thread=<cmsg>)_
 *
 * So one GitHub search finds them in every repo the token can read, and each PR links back to its thread.
 * One loop per thread (dedupe 'claude-pr:<thread id>'), from the most actionable of its PRs:
 *
 *   an open PR that isn't a draft   -> Needs you: "Review and merge #853: …" (with CI state)
 *   only draft PRs open             -> Waiting on Claude: "Claude has draft #834 open: …"
 *   everything merged or closed     -> Handled: "Merged #853: …", "… and it's live" once a production deploy of it succeeded
 *
 * Threads Brief Me already tracks another way (this project's own threads, report_work) are skipped by thread id.
 * The loop is only rewritten when the PR picture changes, so a snooze or a dismiss holds until something new
 * happens. Nothing here merges, comments or changes anything on GitHub.
 */

const THREAD = /claude\.ai\/code\/project\/(chan_[A-Za-z0-9]+)\?thread=(cmsg_[A-Za-z0-9]+)/;
const LOGIN = /claude-projects-attribution:\s*(\{[^}]*\})/;
const EVERY_MS = 10 * 60_000;
const DAYS = 14;

type Pr = {
  repo: string; // owner/name
  number: number;
  title: string;
  url: string;
  draft: boolean;
  state: "open" | "merged" | "closed";
  updated_at: string;
  merged_at: string | null;
  merge_sha: string | null;
  head_sha: string | null;
  ci: "passing" | "failing" | "running" | null;
  live: boolean;
};

export const gh = (token: string) => async <T>(path: string): Promise<T | null> => {
  const r = await fetch(`https://api.github.com/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "brief-me" },
    signal: AbortSignal.timeout(8000),
  });
  return r.ok ? ((await r.json()) as T) : null;
};

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t;
};

/** Pure: the loop a thread's PRs make. Exported for checks. */
export function threadShape(prs: Pr[]) {
  const open = prs.filter((p) => p.state === "open");
  const ready = open.filter((p) => !p.draft).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const drafts = open.filter((p) => p.draft).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const done = prs.filter((p) => p.state === "merged").sort((a, b) => (b.merged_at ?? "").localeCompare(a.merged_at ?? ""));
  const more = (n: number) => (n > 1 ? ` (+${n - 1} more)` : "");
  const ciWords = (p: Pr) => (p.ci === "failing" ? "CI is failing" : p.ci === "running" ? "CI is still running" : p.ci === "passing" ? "CI is green" : "");
  if (ready.length) {
    const p = ready[0];
    const ci = ciWords(p);
    return {
      kind: "you_owe", status: "open", urgency: "today",
      title: clip(`Review and merge #${p.number}: ${p.title}`, 120) + more(ready.length),
      needs: `PR #${p.number} is out of draft and waiting for your review or merge${ci ? `; ${ci}` : ""}.`,
      next: p.ci === "failing" ? "Claude or you fix CI, then you merge" : "You review and merge",
      change: `PR #${p.number} is ready for you`,
    };
  }
  if (drafts.length) {
    const p = drafts[0];
    return {
      kind: "they_owe", status: "waiting", urgency: "later",
      title: clip(`Claude has draft #${p.number} open: ${p.title}`, 120) + more(drafts.length),
      needs: "",
      next: "Claude is still on it; the PR comes out of draft when it's ready for you",
      change: `Claude opened draft #${p.number}`,
    };
  }
  if (done.length) {
    const p = done[0];
    const live = p.live;
    return {
      kind: "they_owe", status: "closed", urgency: "later",
      title: clip(`${live ? "Live" : "Merged"}: #${p.number} ${p.title}`, 120) + more(done.length),
      needs: "",
      next: live ? "" : "Merged; no production deploy of it seen yet",
      change: live ? `#${p.number} is merged and live` : `#${p.number} merged`,
    };
  }
  return null; // all closed without merging: nothing to say
}

export async function ciOf(get: ReturnType<typeof gh>, repo: string, sha: string): Promise<Pr["ci"]> {
  const runs = await get<{ check_runs: { status: string; conclusion: string | null }[] }>(`repos/${repo}/commits/${sha}/check-runs?per_page=50`);
  const st = await get<{ state: string; total_count: number }>(`repos/${repo}/commits/${sha}/status`);
  const list = runs?.check_runs ?? [];
  if (!list.length && !st?.total_count) return null;
  if (list.some((r) => ["failure", "timed_out", "cancelled", "action_required"].includes(r.conclusion ?? "")) || st?.state === "failure" || st?.state === "error") return "failing";
  if (list.some((r) => r.status !== "completed") || st?.state === "pending") return "running";
  return "passing";
}

/** A production deployment of this commit finished successfully (Vercel, Netlify and others post these to GitHub). */
export async function liveOf(get: ReturnType<typeof gh>, repo: string, sha: string): Promise<boolean> {
  const deps = await get<{ id: number; environment: string; production_environment?: boolean }[]>(`repos/${repo}/deployments?sha=${sha}&per_page=10`);
  for (const d of (deps ?? []).filter((d) => d.production_environment || /prod/i.test(d.environment))) {
    const sts = await get<{ state: string }[]>(`repos/${repo}/deployments/${d.id}/statuses?per_page=5`);
    if (sts?.[0]?.state === "success") return true;
  }
  return false;
}

type Hit = { number: number; title: string; html_url: string; repository_url: string; body: string | null; updated_at: string; state: string; draft?: boolean; pull_request?: { merged_at: string | null } };
type Groups = Map<string, { chan: string; prs: { it: Hit; repo: string }[] }>;

/** Kevin's project-thread PRs updated in the last two weeks, grouped by the thread that opened them. */
export async function gatherThreads(token: string): Promise<Groups> {
  const get = gh(token);
  const me = process.env.GITHUB_LOGIN ? { login: process.env.GITHUB_LOGIN } : await get<{ login: string }>("user");
  if (!me?.login) return new Map() as Groups;
  const since = new Date(Date.now() - DAYS * 86400_000).toISOString().slice(0, 10);
  // Only repos Kevin (or one of his orgs) owns: the attribution line is on public PRs all over GitHub.
  const orgs = (await get<{ login: string }[]>("user/orgs?per_page=100").catch(() => null)) ?? [];
  const owners = [me.login, ...(process.env.GITHUB_OWNERS ?? "").split(",").map((o) => o.trim()).filter(Boolean), ...orgs.map((o) => o.login)];
  const q = encodeURIComponent(`"claude-projects-attribution" is:pr updated:>=${since} ${[...new Set(owners)].map((o) => `user:${o}`).join(" ")}`);
  const found = { items: [] as Hit[] };
  for (let page = 1; page <= 3; page++) {
    const r = await get<{ items: Hit[] }>(`search/issues?q=${q}&per_page=100&sort=updated&page=${page}`);
    found.items.push(...(r?.items ?? []));
    if ((r?.items.length ?? 0) < 100) break;
  }

  // Group Kevin's PRs by the thread they came from.
  const threads: Groups = new Map();
  for (const it of found?.items ?? []) {
    const body = it.body ?? "";
    const t = body.match(THREAD);
    if (!t) continue;
    try {
      const who = JSON.parse(body.match(LOGIN)?.[1] ?? "{}") as { github_login?: string };
      if ((who.github_login ?? "").toLowerCase() !== me.login.toLowerCase()) continue; // someone else's work
    } catch { continue; }
    const repo = it.repository_url.replace("https://api.github.com/repos/", "");
    const g = threads.get(t[2]) ?? { chan: t[1], prs: [] };
    g.prs.push({ it, repo });
    threads.set(t[2], g);
  }
  return threads;
}

/** Throttled: runs at most every 10 minutes (called from the minute poll). */
export async function syncProjectPRs(force = false) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return { ok: false, why: "no GITHUB_TOKEN" };
  const mark = (await getIntegration<{ at?: number }>("project_prs").catch(() => null)) ?? {};
  if (!force && mark.at && Date.now() - mark.at < EVERY_MS) return { ok: true, skipped: true };
  await saveIntegration("project_prs", { at: Date.now() });

  const get = gh(token);
  const threads = await gatherThreads(token);
  if (!threads.size) return { ok: true, threads: 0 };

  // Skip threads Brief Me already follows another way (this project's own threads, report_work).
  const db = sql();
  const ids = [...threads.keys()];
  const known = await db<{ t: string }[]>`
    select context->>'thread_id' as t from loops
    where user_id = ${USER_ID} and context->>'thread_id' = any(${ids}) and dedupe_key not like 'claude-pr:%'`;
  for (const k of known) threads.delete(k.t);
  // Projects the check-in already reads thread by thread (the Brief Me project itself): leave all their threads to it.
  const chans = [...new Set([...threads.values()].map((g) => g.chan))];
  const followed = await db<{ c: string }[]>`
    select distinct substring(source_url from 'code/project/(chan_[A-Za-z0-9]+)') as c from loops
    where user_id = ${USER_ID} and dedupe_key like 'claude:%' and source_url like 'https://claude.ai/code/project/%'`;
  const skip = new Set(followed.map((f) => f.c).filter((c) => chans.includes(c)));
  for (const [t, g] of threads) if (skip.has(g.chan)) threads.delete(t);

  let wrote = 0;
  for (const [thread, g] of threads) {
    // The search hit already says open / draft / merged; only the PR that decides the row gets CI or deploy checks.
    const prs: Pr[] = g.prs.map(({ it, repo }) => ({
      repo, number: it.number, title: it.title, url: it.html_url, draft: !!it.draft, updated_at: it.updated_at,
      state: it.pull_request?.merged_at ? "merged" : it.state === "closed" ? "closed" : "open",
      merged_at: it.pull_request?.merged_at ?? null, merge_sha: null, head_sha: null, ci: null, live: false,
    }));
    const lead = [...prs].sort((x, y) => y.updated_at.localeCompare(x.updated_at));
    const ready = lead.find((p) => p.state === "open" && !p.draft);
    const merged = !prs.some((p) => p.state === "open") ? lead.find((p) => p.state === "merged") : undefined;
    if (merged && Date.now() - Date.parse(merged.merged_at ?? merged.updated_at) > 2 * 86400_000) {
      const [seen] = await db<{ id: string }[]>`select id from loops where user_id = ${USER_ID} and dedupe_key = ${`claude-pr:${thread}`}`;
      if (!seen) continue; // merged a while ago and never seen before: old news
    }
    for (const p of [ready, merged].filter(Boolean) as Pr[]) {
      const full = await get<{ merge_commit_sha: string | null; head: { sha: string } }>(`repos/${p.repo}/pulls/${p.number}`).catch(() => null);
      if (!full) continue;
      if (p === ready) p.ci = await ciOf(get, p.repo, full.head.sha).catch(() => null);
      if (p === merged && full.merge_commit_sha) p.live = await liveOf(get, p.repo, full.merge_commit_sha).catch(() => false);
    }
    const shape = threadShape(prs);
    const key = `claude-pr:${thread}`;
    if (!shape) {
      // Every PR closed without merging: settle a row we put up earlier.
      await db`update loops set status = 'closed', closed_reason = 'PR closed', closed_at = now()
               where user_id = ${USER_ID} and dedupe_key = ${key} and status in ('open','waiting','snoozed')`;
      continue;
    }
    const sig = prs.map((p) => `${p.repo}#${p.number}:${p.state}:${p.draft ? "d" : ""}:${p.ci ?? ""}:${p.live ? "live" : ""}`).sort().join("|");
    const [cur] = await db<{ id: string; status: string; context: { sig?: string } | null }[]>`
      select id, status, context from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
    if (cur?.context?.sig === sig) continue; // nothing new: keep Kevin's snooze or dismiss
    const repoName = prs[0].repo.split("/")[1];
    const now = new Date().toISOString();
    const url = `https://claude.ai/code/project/${g.chan}?thread=${thread}`;
    const did = prs.map((p) => `#${p.number} ${p.title} (${p.state === "open" ? (p.draft ? "draft" : "ready") : p.live ? "merged, live" : p.state})`).join("; ");
    const ctx = {
      where: "project", place: prs[0].repo, thread_id: thread, project_id: g.chan, from_prs: "1", sig,
      prs: prs.map((p) => ({ repo: p.repo, number: p.number, title: p.title, url: p.url, state: p.state, draft: p.draft, ci: p.ci, live: p.live })),
      did: clip(did, 600), needs: shape.needs, next: shape.next, change: shape.change, change_at: now, last_active: now,
    };
    await db`
      insert into loops (user_id, dedupe_key, kind, title, summary, counterparty, source, source_url, urgency, status, closed_reason, closed_at, context)
      values (${USER_ID}, ${key}, ${shape.kind}, ${shape.title}, ${clip(did, 400)}, ${`Claude: ${repoName}`}, 'claude', ${url}, ${shape.urgency}, ${shape.status},
              ${shape.status === "closed" ? "finished" : null}, ${shape.status === "closed" ? now : null}, ${db.json(ctx as never)})
      on conflict (user_id, dedupe_key) do update set kind = excluded.kind, title = excluded.title, summary = excluded.summary,
        source_url = excluded.source_url, urgency = excluded.urgency, status = excluded.status, closed_reason = excluded.closed_reason,
        closed_at = excluded.closed_at, snooze_until = null, last_seen_at = now(), context = coalesce(loops.context, '{}'::jsonb) || excluded.context`;
    wrote++;
  }
  return { ok: true, threads: threads.size, wrote };
}
