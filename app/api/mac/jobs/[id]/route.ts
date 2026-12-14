import { NextResponse, type NextRequest } from "next/server";
import { hookAuthed } from "@/lib/hookauth";
import { report } from "@/lib/macjobs";

export const dynamic = "force-dynamic";

/** Steps and the end of a hand-off running on the Mac: {event: "progress", text, step} or {event: "done", ok, text, error, session_id}. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hookAuthed(req))) return new NextResponse("forbidden", { status: 403 });
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as Parameters<typeof report>[1] | null;
  if (!body) return NextResponse.json({ ok: false }, { status: 400 });
  return NextResponse.json(await report(id, body));
}
