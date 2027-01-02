import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { ingestHook, settleHeld, type HookEvent } from "@/lib/claudehook";
import { awayLive, draftClaudeReply, MAC_HOLD_MS, waitForMacAnswer } from "@/lib/claudeanswer";
import { keepGoingNote } from "@/lib/claudewait";
import { isJobSession } from "@/lib/macjobs";

export const dynamic = "force-dynamic";
// A held hook waits up to MAC_HOLD_MS (275s) for Kevin's tap.
export const maxDuration = 300;

/**
 * Claude Code on Kevin's Mac posts its hook events here (see mac/claude-hooks.sh).
 * The token lives in app_secrets 'claude_hook_token'.
 *
 * Most events answer at once with {}. The one exception: while Kevin is away, a permission request is held
 * open for a few minutes so he can answer from Brief Me (Allow once, Deny, or a note). If he doesn't, the hook returns {} and Claude Code asks on the Mac as usual.
 * Brief Me never decides anything here; it only carries Kevin's own tap.
 */
export async function POST(req: NextRequest) {
  const got = req.headers.get("x-hook-token") ?? "";
  const [row] = await sql()<{ value: string }[]>`select value from app_secrets where key = 'claude_hook_token'`;
  const ok = !!row && got.length === row.value.length && timingSafeEqual(Buffer.from(got), Buffer.from(row.value));
  if (!ok) return new NextResponse("forbidden", { status: 403 });
  const body = (await req.json().catch(() => null)) as HookEvent | null;
  const agent = new URL(req.url).searchParams.get("agent") === "codex" ? "codex" : "claude";
  if (!body) return NextResponse.json({});
  // A hand-off the Brief Me app is running on this Mac (lib/macjobs.ts) reports through the app, not as a new item.
  if (agent === "claude" && (await isJobSession(body.session_id).catch(() => false))) return NextResponse.json({});

  // Hooks from the Dec 11 Mac app (x-bm-v 2) come with a background waiter for questions (lib/claudewait.ts),
  // so a question never holds this request: Kevin can reply hours later. Permission requests still hold.
  const late = agent === "claude" && req.headers.get("x-bm-v") === "2";
  if (late && body.hook_event_name === "Stop") {
    // Kevin has left: tell Claude, and it keeps going instead of stopping on its question.
    const note = await keepGoingNote(body).catch(() => null);
    if (note) return NextResponse.json({ decision: "block", reason: note });
  }
  // Never hold a Stop: Claude Code queues what Kevin types in Claude until the hook returns, so a held question made his
  // own answer wait up to 275s and kept the question on his list meanwhile. Older hooks lose the short reply window here.
  // Only Claude Code's HTTP hooks can wait (Codex's forwarder gives up after 4s).
  const holdable = agent === "claude" && body.hook_event_name === "PermissionRequest";
  const hold = holdable && (await awayLive());
  const r = await ingestHook(body, agent, { hold, holdMs: MAC_HOLD_MS, late }).catch((e) => {
    console.error("claude-hook", (e as Error).message);
    return null;
  });
  // A question with the waiter: draft a reply now, so Kevin can send it in one tap whenever he looks.
  if (late && r?.did.startsWith("question") && !r.hold) {
    const { after } = await import("next/server");
    const [row] = await sql()<{ id: string }[]>`select id from loops where dedupe_key = ${`claude-local:${body.session_id}`}`.catch(() => []);
    if (row) after(async () => { await draftClaudeReply(row.id).catch(() => null); });
  }
  if (!r?.hold) return NextResponse.json({});

  // A question gets a draft reply while it waits, so Kevin can send it in one tap.
  const drafting = r.hold.kind === "question" ? draftClaudeReply(r.hold.loopId).catch(() => null) : null;
  const ans = await waitForMacAnswer(r.hold.key, r.hold.at).catch(() => null);
  await drafting;
  if (!ans) return NextResponse.json({});
  return NextResponse.json(await settleHeld(r.hold, ans));
}
