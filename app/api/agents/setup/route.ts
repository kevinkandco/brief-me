import { NextResponse, type NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { readSession, SESSION_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * The Mac app calls this from its signed-in window to wire up Claude Code and Codex on that Mac.
 * Only a signed-in session gets the hook token.
 */
export async function GET(req: NextRequest) {
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return new NextResponse("Sign in first", { status: 401 });
  const [row] = await sql()<{ value: string }[]>`select value from app_secrets where key = 'claude_hook_token'`;
  if (!row) return NextResponse.json({ ok: false, error: "No hook token yet" }, { status: 500 });
  const base = process.env.CANONICAL_URL || process.env.PUBLIC_BASE_URL || new URL(req.url).origin;
  return NextResponse.json({ ok: true, token: row.value, url: `${base.replace(/\/$/, "")}/api/claude-hook` }, { headers: { "cache-control": "no-store" } });
}
