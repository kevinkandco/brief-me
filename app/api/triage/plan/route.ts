import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { sql, USER_ID } from "@/lib/db";
import { canWriteNow } from "@/lib/reply";
import { PlanError, planFor } from "@/lib/plan";

export const dynamic = "force-dynamic";
// Reads the whole thread, past emails and the calendar, then writes.
export const maxDuration = 300;
/** Cards looked at before he gets to them, per day. The one he's on is always worked out. */
const AHEAD_A_DAY = 40;

/** What Claude would do about an item (lib/plan.ts). /api/* skips the sign-in proxy, so this checks the session itself. */
export async function POST(req: NextRequest) {
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { id?: string; flowId?: string; scratch?: boolean; redo?: boolean; ahead?: boolean };
  if (!b.id || !/^[0-9a-f-]{36}$/i.test(b.id)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  if (!canWriteNow()) return NextResponse.json({ error: "Claude isn't connected here yet." }, { status: 503 });
  try {
    if (b.ahead) {
      const [n] = await sql()<{ n: number }[]>`select count(*)::int as n from item_plans where user_id = ${USER_ID} and made_at > now() - interval '24 hours' and loop_id <> ${b.id}`;
      if (n.n >= AHEAD_A_DAY) return NextResponse.json({ skipped: true });
    }
    return NextResponse.json(await planFor(b.id, { flowId: b.flowId ?? null, scratch: !!b.scratch, redo: !!b.redo }));
  } catch (e) {
    console.error("plan", (e as Error).message);
    return NextResponse.json({ error: e instanceof PlanError ? `${e.message}.` : "Couldn't look into this one right now." }, { status: 502 });
  }
}
