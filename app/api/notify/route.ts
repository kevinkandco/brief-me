import { NextResponse, type NextRequest } from "next/server";
import { sql, USER_ID } from "@/lib/db";
import { pushToPhone } from "@/lib/notify";

export const dynamic = "force-dynamic";

const BASE = process.env.PUBLIC_BASE_URL ?? "https://brief-me-beige.vercel.app";

/**
 * Called by the database the moment a 'notified' event is written (see migration 0006).
 * No secret needed: it only ever sends a fresh, not-yet-sent interrupt that is already in the database.
 */
export async function POST(req: NextRequest) {
  const { event_id } = (await req.json().catch(() => ({}))) as { event_id?: string };
  if (!event_id) return NextResponse.json({ ok: false }, { status: 400 });
  const [ev] = await sql()<{ summary: string; reason: string | null; loop_id: string | null }[]>`
    update events set pushed_at = now()
    where id = ${event_id} and user_id = ${USER_ID} and type = 'notified' and pushed_at is null and created_at > now() - interval '10 minutes'
    returning summary, reason, loop_id`;
  if (!ev) return NextResponse.json({ ok: true, sent: 0 });
  const url = ev.loop_id ? `${BASE}/needs?open=${ev.loop_id}` : BASE;
  const sent = await pushToPhone("Brief Me", ev.reason ? `${ev.summary} ${ev.reason}` : ev.summary, url, ev.loop_id ?? undefined);
  return NextResponse.json({ ok: true, sent });
}
