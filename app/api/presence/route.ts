import { NextResponse, type NextRequest } from "next/server";
import { hookAuthed } from "@/lib/hookauth";
import { macClaudeWorking } from "@/lib/claudewait";

export const dynamic = "force-dynamic";

/**
 * The Mac app says where Kevin is (Paper Pa1E F), so he never has to start a mode to leave:
 *   away  the screen has been locked or idle for 10 minutes: save his place, Focus becomes Away, running Claude work keeps going
 *   back  he unlocked: an Away the Mac started ends (one he chose himself keeps running)
 *   check nothing changes; just answers
 * Every answer says whether Claude Code is working on the Mac, so the app can keep the Mac awake for it.
 */
export async function POST(req: NextRequest) {
  if (!(await hookAuthed(req))) return new NextResponse("forbidden", { status: 403 });
  const body = (await req.json().catch(() => null)) as { state?: string } | null;
  const { stepAway, backAtMac } = await import("@/lib/leave");
  let did = "nothing";
  if (body?.state === "away") did = (await stepAway({ keepGoing: true, how: "mac" }).catch(() => ({ did: "error" }))).did;
  else if (body?.state === "back") did = (await backAtMac().catch(() => ({ did: "error" }))).did;
  return NextResponse.json({ did, claude_working: await macClaudeWorking().catch(() => false) });
}
