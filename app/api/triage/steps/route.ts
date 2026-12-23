import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { loadPlan } from "@/lib/plan";
import { armSteps, runSteps } from "@/lib/steps";
import { learnFromSend } from "@/lib/workflows";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const iso = z.string().datetime({ offset: true });
const Body = z.object({
  id: z.string().uuid(),
  steps: z.array(z.object({
    id: z.string().min(4).max(20), kind: z.enum(["hold", "event", "release", "back", "task", "claude"]), label: z.string().max(400), on: z.boolean(),
    slots: z.array(z.object({ start: iso, end: iso })).max(6).optional(), title: z.string().max(200).optional(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    detail: z.string().max(4000).optional(), note: z.string().nullish(),
  })).max(12),
  /** The email is scheduled: the steps wait for it. */
  arm: z.boolean().optional(),
  sent: z.object({ flowId: z.string().uuid().nullable(), wrote: z.string().max(20_000).nullable(), text: z.string().max(40_000) }).nullish(),
});

/** Kevin's Send went through (or he pressed Do it): run the steps he saw ticked, and learn from what he changed. */
export async function POST(req: NextRequest) {
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const { id, steps, arm, sent } = p.data;
  const on = steps.filter((s) => s.on);
  if (sent) after(async () => {
    const saved = await loadPlan(id).catch(() => null);
    await learnFromSend(id, { flowId: sent.flowId, person: saved?.person ?? null, personName: saved?.person_name ?? null, wrote: sent.wrote, sent: sent.text });
  });
  try {
    if (arm) { await armSteps(id, on); return NextResponse.json({ results: [] }); }
    return NextResponse.json({ results: await runSteps(id, on) });
  } catch (e) {
    console.error("steps", (e as Error).message);
    return NextResponse.json({ error: "Your reply went out, but the rest didn't happen. Check your calendar and tasks." }, { status: 500 });
  }
}
