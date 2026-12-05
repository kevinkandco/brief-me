import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { ingestHook, type HookEvent } from "@/lib/claudehook";

export const dynamic = "force-dynamic";

/**
 * Claude Code on Kevin's Mac posts its hook events here (see mac/claude-hooks.sh).
 * The token lives in app_secrets 'claude_hook_token'. Always answers fast with {} so Claude Code never waits on it.
 */
export async function POST(req: NextRequest) {
  const got = req.headers.get("x-hook-token") ?? "";
  const [row] = await sql()<{ value: string }[]>`select value from app_secrets where key = 'claude_hook_token'`;
  const ok = !!row && got.length === row.value.length && timingSafeEqual(Buffer.from(got), Buffer.from(row.value));
  if (!ok) return new NextResponse("forbidden", { status: 403 });
  const body = (await req.json().catch(() => null)) as HookEvent | null;
  if (body) await ingestHook(body).catch((e) => console.error("claude-hook", (e as Error).message));
  return NextResponse.json({});
}
