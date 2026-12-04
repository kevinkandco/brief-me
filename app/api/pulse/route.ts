import { sql, USER_ID } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Tiny status feed for the Mac app: the latest interrupt and how many things need Kevin. */
export async function GET() {
  const db = sql();
  const [ev] = await db<{ id: string; summary: string; reason: string | null; loop_id: string | null; created_at: Date }[]>`
    select id, summary, reason, loop_id, created_at from events
    where user_id = ${USER_ID} and type = 'notified' and created_at > now() - interval '24 hours'
    order by created_at desc limit 1`;
  const [n] = await db<{ n: number }[]>`
    select count(*)::int as n from loops where user_id = ${USER_ID} and kind <> 'they_owe'
    and (status = 'open' or (status = 'snoozed' and snooze_until <= now())) and coalesce(context->>'ahead','') = ''`;
  return Response.json({
    needs: n?.n ?? 0,
    interrupt: ev ? { id: ev.id, summary: ev.summary, reason: ev.reason, at: ev.created_at, path: ev.loop_id ? `/?item=${ev.loop_id}` : "/" } : null,
  }, { headers: { "Cache-Control": "no-store" } });
}
