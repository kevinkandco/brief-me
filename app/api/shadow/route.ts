import { after, NextResponse, type NextRequest } from "next/server";
import { runBaseline } from "@/lib/firewall";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Called by the database when a check-in's shadow calls are in (migration 0011): asks plain Claude
 * for its calls on the same snapshot. No secret needed: it only ever fills in a pending run, once.
 */
export async function POST(req: NextRequest) {
  const { run_id } = (await req.json().catch(() => ({}))) as { run_id?: string };
  if (!run_id || !/^[0-9a-f-]{36}$/i.test(run_id)) return NextResponse.json({ ok: false }, { status: 400 });
  after(async () => { await runBaseline(run_id).catch((e) => console.error("baseline", e)); });
  return NextResponse.json({ ok: true, queued: true });
}
