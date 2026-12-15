import { NextResponse, type NextRequest } from "next/server";
import { hookAuthed } from "@/lib/hookauth";
import { claim } from "@/lib/macjobs";

export const dynamic = "force-dynamic";

/** The Mac app asks for a hand-off to run on this Mac (every 20 seconds). Answers {job: null} when there's none. */
export async function GET(req: NextRequest) {
  if (!(await hookAuthed(req))) return new NextResponse("forbidden", { status: 403 });
  const machine = new URL(req.url).searchParams.get("machine") ?? "";
  return NextResponse.json({ job: await claim(machine).catch((e) => { console.error("mac claim", (e as Error).message); return null; }) }, { headers: { "cache-control": "no-store" } });
}
