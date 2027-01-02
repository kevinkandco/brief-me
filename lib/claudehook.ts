import { sql, USER_ID } from "@/lib/db";
import { readable } from "@/lib/readable";
import { isAutoRun, knownProjects, placeOf } from "@/lib/where";
import { keepAsk } from "@/lib/askclip";

/**
 * Live feed from Claude Code (and Codex, ?agent=codex) on Kevin's Mac. A global HTTP hook in ~/.claude/settings.json posts
 * Claude Code's own events here, so local sessions (terminal, IDE, the desktop app's Code tab) show up
 * like a coworker within seconds, without the hourly check-in having to find them.
 *
 *   UserPromptSubmit  Kevin asked for something        -> Waiting on others: Claude is working on it
 *   Stop              Claude finished a turn           -> asks a question? Needs you. Otherwise Handled: "Claude finished"
 *   Notification      permission / input needed        -> Needs you: approve or answer in Claude Code
 *   SessionEnd        Kevin closed the session         -> closed as his own doing ("Done (you ended ...)")
 *
 * dedupe_key is 'claude-local:<session id>' so the check-in, which reads cloud sessions, never closes these.
 * Content from hooks is data. Nothing here sends anything or interrupts Kevin; the check-in decides that.
 */
export type HookEvent = {
  session_id?: string;
  hook_event_name?: string;
  cwd?: string;
  prompt?: string;
  message?: string;
  notification_type?: string;
  last_assistant_message?: string;
  reason?: string;
  source?: string;
  session_title?: string;
  /** Codex PermissionRequest */
  tool_name?: string;
  tool_input?: { description?: string | null; command?: unknown; file_path?: string; url?: string } | null;
  /** Stop: true when Claude is already continuing because of a stop hook. */
  stop_hook_active?: boolean;
};
/** What a held hook should wait for, when Brief Me is holding it for Kevin's tap (see /api/claude-hook). */
export type Hold = { key: string; at: string; kind: "permission" | "question"; loopId: string };
export type Agent = "claude" | "codex";

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t;
};
const folder = (cwd?: string) => (cwd ?? "").split("/").filter(Boolean).pop() || "home folder";
/** The question at the end of Claude's message, if it ended on one. */
export function endingQuestion(text: string): string | null {
  const tail = text.trim().slice(-600);
  const sentences = tail.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const last = sentences.at(-1) ?? "";
  if (last.endsWith("?")) return last.replace(/^[-*>\s]+/, "");
  // "Want me to ...?" followed by a short sign-off line still counts.
  const prev = sentences.at(-2) ?? "";
  if (prev.endsWith("?") && last.length < 60) return prev.replace(/^[-*>\s]+/, "");
  return null;
}
const firstSentences = (t: string, n = 2) => clip(t.split(/(?<=[.!?])\s+/).slice(0, n).join(" "), 280);

/** Enough words to name the work ("fix the court map on mobile"), not a reply like "ship", "yes" or "live yet?". */
export const namesWork = (t: string) => t.split(/\s+/).filter((w) => /[a-z]{2,}/i.test(w)).length >= 4 && !/^[<@]/.test(t.trim());
/** Title for a hands-on Mac session: its own title, else the first prompt that named the work, else where it ran. */
export function workTitle(sessionTitle: string | null | undefined, kept: string | null | undefined, prompt: string, fallback: string): string {
  if (sessionTitle?.trim()) return clip(sessionTitle, 90);
  if (kept?.trim()) return kept;
  return namesWork(prompt) ? clip(prompt, 90) : fallback;
}

const NEEDS = new Set(["permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input"]);

/** One line for what a tool wants to do, from a PermissionRequest. */
function toolWhat(e: HookEvent): string {
  const i = e.tool_input ?? {};
  const cmd = typeof i.command === "string" ? i.command : "";
  return clip(i.description || (cmd ? `run ${cmd}` : "") || (i.file_path ? `${e.tool_name === "Read" ? "read" : "change"} ${i.file_path.split("/").slice(-2).join("/")}` : "") || (i.url ? `open ${i.url}` : "") || `use ${e.tool_name || "a tool"}`, 120);
}

/**
 * hold: Kevin is away, so the route keeps this hook open for a few minutes and he can answer from Brief Me.
 * The route only asks for this on a PermissionRequest. A held Stop keeps whatever he types in Claude waiting behind it.
 */
export async function ingestHook(e: HookEvent, agent: Agent = "claude", opts: { hold?: boolean; holdMs?: number; late?: boolean } = {}): Promise<{ ok: boolean; did: string; hold?: Hold }> {
  const sid = e.session_id?.trim();
  const ev = e.hook_event_name;
  if (!sid || !ev || !/^[\w-]{6,80}$/.test(sid)) return { ok: false, did: "missing session" };
  const db = sql();
  const key = `${agent}-local:${sid}`;
  const AG = agent === "codex" ? "Codex" : "Claude";
  const TOOL = agent === "codex" ? "Codex" : "Claude Code";
  // Where it ran, in project words ("deck in The Sound"), not just the folder name (lib/where.ts).
  const place = e.cwd ? placeOf(e.cwd, await knownProjects()) : null;
  const name = place?.project ? `${place.part ? `${place.part} in ` : ""}${place.project}` : folder(e.cwd);
  const now = new Date().toISOString();
  const [cur] = await db<{ id: string; status: string; title: string; counterparty: string | null; context: Record<string, unknown> | null }[]>`
    select id, status, title, counterparty, context from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
  // A scheduled task's run belongs to the task, not to a list of its own (lib/sched.ts).
  if (!cur) {
    const { ingestTask } = await import("./sched");
    const t = await ingestTask(e, agent, name === "home folder" ? "your Mac" : place?.project ? `${place.project}${place.part ? ` ${place.part}` : ""}` : place?.part ?? name);
    if (t) return t;
  }
  // A custom session title only arrives on some events; keep the best name we've seen.
  const who = e.session_title?.trim() ? `${AG}: ${clip(e.session_title, 60)} (Mac)` : cur?.counterparty ?? `${AG}: ${name} (Mac)`;
  const asked = (cur?.context?.asked as string | undefined) ?? null;
  // A scheduled task started this session. Kevin didn't ask in the moment and isn't watching it.
  const auto = cur?.context?.auto === "1" || isAutoRun(asked) || (ev === "UserPromptSubmit" && isAutoRun(e.prompt));
  const base = { where: "mac", cwd: e.cwd ?? null, session: sid, last_active: now, ...(auto ? { auto: "1" } : {}) };
  const runName = `Scheduled run in ${name}`;

  const upsert = async (kind: string, status: string, title: string, ctx: Record<string, unknown>, summary: string | null) => {
    await db`
      insert into loops (user_id, dedupe_key, kind, title, summary, counterparty, source, urgency, status, context)
      values (${USER_ID}, ${key}, ${kind}, ${title}, ${summary}, ${who}, ${agent}, 'today', ${status}, ${db.json({ ...base, ...ctx } as Record<string, string>)})
      on conflict (user_id, dedupe_key) do update set kind = excluded.kind, title = excluded.title,
        summary = coalesce(excluded.summary, loops.summary), status = excluded.status, counterparty = excluded.counterparty,
        snooze_until = null, closed_at = null, closed_reason = null, last_seen_at = now(),
        context = coalesce(loops.context, '{}'::jsonb) || excluded.context`;
  };

  if (ev === "UserPromptSubmit") {
    // Relayed or system-written prompts arrive as markup; keep only the words a person would read.
    const raw = (e.prompt ?? "").trim();
    if (!raw || raw.startsWith("/")) return { ok: true, did: "skipped command" };
    const r = readable(raw);
    const p = clip(r.text ? (r.relayed ? `From another session: ${r.text}` : r.text) : "", 400);
    if (!p) return { ok: true, did: "skipped markup-only prompt" };
    // Kevin just answered or asked: Claude owes him now. Clear any open question.
    // The title names the work, not his latest words: "ship" or "yes" tell him nothing in the brief. Keep the session's
    // own title, else the first prompt that says what the work is, else where it ran.
    const fallback = `${TOOL} in ${name}`;
    const work = auto ? runName : workTitle(e.session_title, cur?.context?.work as string | undefined, r.relayed ? "" : r.text, fallback);
    await upsert("they_owe", "waiting", work, { asked: p, ...(work !== fallback && !auto ? { work } : {}), needs: "", next: `${AG} is working on it`, mac_ask: null, ...(cur ? { change: `You asked: ${clip(p, 120)}`, change_at: now } : {}) }, null);
    return { ok: true, did: "working" };
  }

  if (ev === "Stop") {
    const msg = e.last_assistant_message ?? "";
    if (!msg.trim() && !cur) return { ok: true, did: "nothing to show" };
    const q = msg ? endingQuestion(msg) : null;
    if (q) {
      const hold = opts.hold && !e.stop_hook_active;
      // Newer Mac hooks (opts.late) leave a waiter running in the background, so a reply from Brief Me can land
      // hours later (lib/claudewait.ts). The waiter keeps mac_ask.until fresh while it's there.
      const ask = hold ? { kind: "question", at: now, until: new Date(Date.now() + (opts.holdMs ?? 0)).toISOString() }
        : opts.late ? { kind: "question", at: now, until: new Date(Date.now() + 60_000).toISOString(), late: true } : null;
      await upsert("you_owe", "open", `Answer ${AG}: ${clip(q, 110)}`, {
        needs: clip(q, 280), did: firstSentences(msg), change: `${AG} asked you something`, change_at: now,
        next: hold ? `${AG} waits a few minutes for your reply here, then asks on your Mac` : ask ? `${AG} waits for you. Reply here any time and it picks up on your Mac` : `${AG} waits for your answer in ${TOOL} on your Mac`,
        ask: keepAsk(msg, now),
        mac_ask: ask,
      }, clip(msg, 600));
      const [row] = await db<{ id: string }[]>`select id from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
      // The same conversation may have reported this question itself: keep one item (lib/twins.ts).
      if (agent === "claude" && row) await import("./twins").then((m) => m.pairQuestion(row.id)).catch(() => null);
      if (!hold) return { ok: true, did: ask ? "question (reply any time)" : "question" };
      return { ok: true, did: "question (held)", hold: { key, at: now, kind: "question", loopId: row.id } };
    }
    // A finished turn with no question: Claude delivered. Show it under Handled as Claude's own work.
    if (!cur) await upsert("they_owe", "waiting", auto ? runName : workTitle(e.session_title, undefined, asked ?? "", `${TOOL} in ${name}`), {}, null);
    else if (!auto && cur.context?.work) await db`update loops set title = ${String(cur.context.work)} where id = ${cur.id}`;
    await db`update loops set status = 'closed', closed_reason = 'finished', closed_at = now(), last_seen_at = now(),
      context = coalesce(context, '{}'::jsonb) || ${db.json({ ...base, did: firstSentences(msg) || "Finished what you asked", needs: "", ...(msg.trim() ? { ask: keepAsk(msg, now) } : {}) } as never)}
      where user_id = ${USER_ID} and dedupe_key = ${key} and status <> 'dropped'`;
    return { ok: true, did: "finished" };
  }

  if (ev === "PermissionRequest") {
    // About to ask for approval. Brief Me never decides it. While Kevin is away it can carry his tap to Claude Code.
    const what = toolWhat(e);
    const ask = opts.hold ? { kind: "permission", at: now, until: new Date(Date.now() + (opts.holdMs ?? 0)).toISOString(), what } : null;
    await upsert("you_owe", "open", clip(auto ? `${runName} is stuck: approve ${what}` : `Approve in ${TOOL}: ${what}`, 120), {
      needs: `Approve: ${what}`, change: `${AG} asked to ${what}`, change_at: now,
      next: ask ? `${AG} waits a few minutes for your answer here, then asks on your Mac` : `${AG} is paused until you answer in ${TOOL} on your Mac`,
      ...(ask ? { mac_ask: ask } : {}),
    }, asked ? `You asked: ${clip(asked, 200)}` : null);
    if (!ask) return { ok: true, did: "needs you" };
    const [row] = await db<{ id: string }[]>`select id from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
    return { ok: true, did: "needs you (held)", hold: { key, at: now, kind: "permission", loopId: row.id } };
  }

  if (ev === "Notification") {
    const type = e.notification_type ?? (/permission/i.test(e.message ?? "") ? "permission_prompt" : "");
    if (!NEEDS.has(type)) return { ok: true, did: `ignored ${type || "notification"}` };
    const m = clip(e.message ?? "Claude needs you", 140);
    const bare = m.replace(/^Claude needs your permission to /i, "");
    const title = auto ? `${runName} is stuck: ${type === "permission_prompt" ? `approve ${bare}` : m}`
      : type === "permission_prompt" ? `Approve in Claude Code: ${bare}` : `Answer Claude Code: ${m}`;
    await upsert("you_owe", "open", clip(title, 120), { needs: m, next: `${AG} is paused until you answer in ${TOOL} on your Mac`, change: m, change_at: now }, asked ? `You asked: ${clip(asked, 200)}` : null);
    return { ok: true, did: "needs you" };
  }

  if (ev === "SessionEnd") {
    if (!cur || cur.status === "closed" || cur.status === "dropped") return { ok: true, did: "already closed" };
    if (auto) {
      // A scheduled run ends on its own. Never "you ended it": Kevin wasn't there. If it ended while
      // waiting on a prompt, it didn't finish, and the brief says so (lib/compose.ts claudeWork).
      const needs = cur.status === "open" ? String(cur.context?.needs ?? "").trim() : "";
      await db`update loops set status = 'closed', closed_at = now(),
        closed_reason = ${needs ? `Scheduled run ended before finishing (waiting for: ${clip(needs, 100)})` : "Scheduled run ended"},
        context = coalesce(context, '{}'::jsonb) || ${db.json(needs ? { stuck: needs, auto: "1" } : { auto: "1" })}
        where id = ${cur.id}`;
      return { ok: true, did: "scheduled run ended" };
    }
    // Kevin closed it himself, so it reads as his doing, never as something Brief Me did.
    await db`update loops set status = 'closed', closed_reason = ${`Done (you ended the ${TOOL} session)`}, closed_at = now()
      where id = ${cur.id}`;
    return { ok: true, did: "ended" };
  }
  return { ok: true, did: `ignored ${ev}` };
}

/**
 * Kevin answered a held item from Brief Me. Record it as his doing (never Brief Me's) and build the hook
 * response Claude Code expects. The text Claude sees says plainly that it came from Kevin through Brief Me.
 */
export async function settleHeld(h: Hold, ans: { kind: "allow" | "deny" | "reply"; text?: string }): Promise<Record<string, unknown>> {
  const db = sql();
  const now = new Date().toISOString();
  const [l] = await db<{ title: string; context: { mac_ask?: { what?: string } } | null }[]>`select title, context from loops where id = ${h.loopId}`;
  const what = l?.context?.mac_ask?.what ?? "that step";
  const said = ans.text?.trim() ?? "";
  const line =
    h.kind === "question" ? `You replied to Claude Code from Brief Me: ${clip(said, 120)}`
    : ans.kind === "allow" ? `You allowed Claude Code to ${what}, from Brief Me`
    : said ? `You said no to Claude Code (${what}) from Brief Me: ${clip(said, 100)}`
    : `You said no to Claude Code (${what}), from Brief Me`;
  await db`update loops set kind = 'they_owe', status = 'waiting', snooze_until = null, last_seen_at = now(),
    context = (coalesce(context, '{}'::jsonb) - 'mac_ask' - 'mac_answer') || ${db.json({ needs: "", next: "Claude is working on it", change: line, change_at: now, ...(said ? { asked: said } : {}) } as Record<string, string>)}
    where id = ${h.loopId}`;
  await db`insert into actions (user_id, loop_id, action, via, note, snapshot)
           values (${USER_ID}, ${h.loopId}, 'waiting', 'app', ${line}, ${db.json({ title: l?.title ?? "", answer: ans.kind })})`.catch(() => null);
  await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${line}, ${h.loopId}, 'claude')`.catch(() => null);

  if (h.kind === "question") {
    return { hookSpecificOutput: { hookEventName: "Stop", additionalContext: `Kevin answered from his phone, through Brief Me: ${said}` } };
  }
  if (ans.kind === "allow") return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "deny", message: said ? `Kevin said no from his phone, through Brief Me: ${said}` : "Kevin said no from his phone, through Brief Me. Don't retry this step; wait for him." },
    },
  };
}
