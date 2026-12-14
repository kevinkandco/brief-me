import { NextResponse, type NextRequest } from "next/server";
import { hookAuthed } from "@/lib/hookauth";
import { hello } from "@/lib/macjobs";

export const dynamic = "force-dynamic";

/** The Mac app says who it is and which folders Claude Code has worked in on it (lib/macjobs.ts). */
export async function POST(req: NextRequest) {
  if (!(await hookAuthed(req))) return new NextResponse("forbidden", { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ ok: false }, { status: 400 });
  return NextResponse.json(await hello(body));
}
