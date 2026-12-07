import { sql, USER_ID } from "@/lib/db";
import { readable } from "@/lib/readable";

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
  tool_input?: { description?: string | null; command?: unknown } | null;
};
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

const NEEDS = new Set(["permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input"]);

export async function ingestHook(e: HookEvent, agent: Agent = "claude"): Promise<{ ok: boolean; did: string }> {
  const sid = e.session_id?.trim();
  const ev = e.hook_event_name;
  if (!sid || !ev || !/^[\w-]{6,80}$/.test(sid)) return { ok: false, did: "missing session" };
  const db = sql();
  const key = `${agent}-local:${sid}`;
  const AG = agent === "codex" ? "Codex" : "Claude";
  const TOOL = agent === "codex" ? "Codex" : "Claude Code";
  const name = folder(e.cwd);
  const now = new Date().toISOString();
  const [cur] = await db<{ id: string; status: string; title: string; counterparty: string | null; context: Record<string, unknown> | null }[]>`
    select id, status, title, counterparty, context from loops where user_id = ${USER_ID} and dedupe_key = ${key}`;
  // A custom session title only arrives on some events; keep the best name we've seen.
  const who = e.session_title?.trim() ? `${AG}: ${clip(e.session_title, 60)} (Mac)` : cur?.counterparty ?? `${AG}: ${name} (Mac)`;
  const asked = (cur?.context?.asked as string | undefined) ?? null;
  const base = { where: "mac", cwd: e.cwd ?? null, session: sid, last_active: now };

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
    await upsert("they_owe", "waiting", clip(p, 90), { asked: p, needs: "", next: `${AG} is working on it`, ...(cur ? { change: `You asked: ${clip(p, 120)}`, change_at: now } : {}) }, null);
    return { ok: true, did: "working" };
  }

  if (ev === "Stop") {
    const msg = e.last_assistant_message ?? "";
    if (!msg.trim() && !cur) return { ok: true, did: "nothing to show" };
    const q = msg ? endingQuestion(msg) : null;
    if (q) {
      await upsert("you_owe", "open", `Answer ${AG}: ${clip(q, 110)}`, { needs: clip(q, 280), did: firstSentences(msg), next: `${AG} waits for your answer in ${TOOL} on your Mac`, change: `${AG} asked you something`, change_at: now }, clip(msg, 600));
      return { ok: true, did: "question" };
    }
    // A finished turn with no question: Claude delivered. Show it under Handled as Claude's own work.
    if (!cur) await upsert("they_owe", "waiting", asked ? clip(asked, 90) : `Session in ${name}`, {}, null);
    await db`update loops set status = 'closed', closed_reason = 'finished', closed_at = now(), last_seen_at = now(),
      context = coalesce(context, '{}'::jsonb) || ${db.json({ ...base, did: firstSentences(msg) || "Finished what you asked", needs: "" } as Record<string, string>)}
      where user_id = ${USER_ID} and dedupe_key = ${key} and status <> 'dropped'`;
    return { ok: true, did: "finished" };
  }

  if (ev === "PermissionRequest") {
    // Codex is about to ask for approval. Brief Me never decides it; it only tells Kevin.
    const what = clip(e.tool_input?.description || e.tool_name || "run a tool", 120);
    await upsert("you_owe", "open", clip(`Approve in ${TOOL}: ${what}`, 120), { needs: `Approve: ${what}`, next: `${AG} is paused until you answer in ${TOOL} on your Mac`, change: `${AG} asked to ${what}`, change_at: now }, asked ? `You asked: ${clip(asked, 200)}` : null);
    return { ok: true, did: "needs you" };
  }

  if (ev === "Notification") {
    const type = e.notification_type ?? (/permission/i.test(e.message ?? "") ? "permission_prompt" : "");
    if (!NEEDS.has(type)) return { ok: true, did: `ignored ${type || "notification"}` };
    const m = clip(e.message ?? "Claude needs you", 140);
    const title = type === "permission_prompt" ? `Approve in Claude Code: ${m.replace(/^Claude needs your permission to /i, "")}` : `Answer Claude Code: ${m}`;
    await upsert("you_owe", "open", clip(title, 120), { needs: m, next: `${AG} is paused until you answer in ${TOOL} on your Mac`, change: m, change_at: now }, asked ? `You asked: ${clip(asked, 200)}` : null);
    return { ok: true, did: "needs you" };
  }

  if (ev === "SessionEnd") {
    if (!cur || cur.status === "closed" || cur.status === "dropped") return { ok: true, did: "already closed" };
    // Kevin closed it himself, so it reads as his doing, never as something Brief Me did.
    await db`update loops set status = 'closed', closed_reason = ${`Done (you ended the ${TOOL} session)`}, closed_at = now()
      where id = ${cur.id}`;
    return { ok: true, did: "ended" };
  }
  return { ok: true, did: `ignored ${ev}` };
}
