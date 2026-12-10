import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { pollAll } from "@/lib/gmail";
import { handleIncoming } from "@/lib/realtime";
import { gate } from "@/lib/gate";
import { delegateThreads, watchDelegates } from "@/lib/delegate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Notification emails from tools are pointers, not items. The hourly check-in folds them into the tool's item.
const POINTER = /notion\.so|notifications@github\.com|linear\.app|asana\.com/i;

/** Called every minute by pg_cron in Supabase with a token that only the database and the app know. */
export async function POST(req: NextRequest) {
  const got = req.headers.get("x-poll-token") ?? "";
  const [row] = await sql()<{ value: string }[]>`select value from app_secrets where key = 'poll_token'`;
  const ok = !!row && got.length === row.value.length && timingSafeEqual(Buffer.from(got), Buffer.from(row.value));
  if (!ok) return new NextResponse("forbidden", { status: 403 });
  const items = await pollAll();
  let handled = 0;
  // Replies on a thread Kevin handed to someone are read by watchDelegates, not treated as new items.
  const handedOff = await delegateThreads().catch(() => new Set<string>());
  for (const it of items) {
    if (POINTER.test(it.from) || handedOff.has(it.dedupeKey)) continue;
    const r = await handleIncoming(it).catch((e) => { console.error("live", (e as Error).message); return null; });
    if (r) handled++;
  }
  // Hand-offs to people: read what came back and sort it (looks done / asked you / quiet).
  const handoffs = await watchDelegates().catch((e) => { console.error("handoffs", (e as Error).message); return 0; });
  // Fire the check-in only when there's a reason (lib/gate.ts). Never let it break the poll.
  const checkin = await gate().catch((e) => ({ fire: false, why: `gate error: ${(e as Error).message.slice(0, 120)}` }));
  return NextResponse.json({ ok: true, seen: items.length, handled, handoffs, checkin });
}
