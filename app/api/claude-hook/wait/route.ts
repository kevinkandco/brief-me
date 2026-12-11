import { NextResponse, type NextRequest } from "next/server";
import { hookAuthed } from "@/lib/hookauth";
import { waitPoll } from "@/lib/claudewait";

export const dynamic = "force-dynamic";

/**
 * The Mac's background waiter (~/.briefme/claude-wait.sh, a Claude Code Stop hook with asyncRewake) asks here
 * every 20 seconds whether Kevin replied in Brief Me. { answer } wakes the session with his words;
 * { done } means there's nothing to wait for; { wait } means ask again.
 */
export async function POST(req: NextRequest) {
  if (!(await hookAuthed(req))) return new NextResponse("forbidden", { status: 403 });
  const body = (await req.json().catch(() => null)) as { session_id?: string } | null;
  if (!body?.session_id) return NextResponse.json({ done: true });
  return NextResponse.json(await waitPoll(body.session_id).catch(() => ({ wait: true })));
}
