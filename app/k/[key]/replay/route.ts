import { keyMatches } from "@/lib/auth";
import { classifyItems, DECISION_MODEL } from "@/lib/classify";
import { getProfile, sql, USER_ID } from "@/lib/db";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Replay eval: run the decision model over items that already have a final call
 * (from Claude or the user) and report agreement, escalation and cost.
 * GET /k/<key>/replay?model=typesafe-ai/jev
 */
export async function GET(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!keyMatches(key)) return new Response("Not found", { status: 404 });
  const model = new URL(req.url).searchParams.get("model") ?? DECISION_MODEL;
  const db = sql();
  const rows = await db<{ item_id: string; summary: string; final_bucket: string }[]>`
    select distinct on (item_id) item_id, summary, final_bucket from classifications
    where user_id = ${USER_ID} and final_bucket is not null and summary is not null
    order by item_id, created_at desc limit 60`;
  const p = await getProfile();
  const results = await classifyItems(rows.map((r) => ({ id: r.item_id, text: r.summary })), p.judgment_md, model);
  for (const r of results) {
    const row = rows.find((x) => x.item_id === r.id)!;
    await db`insert into classifications (user_id, item_id, summary, model, bucket, confidence, probabilities, person_waiting, has_deadline, escalate, cost_usd, error, final_bucket, final_by)
             values (${USER_ID}, ${r.id}, ${row.summary}, ${model}, ${r.bucket}, ${r.confidence}, ${r.probabilities ? db.json(r.probabilities) : null},
                     ${r.person_waiting}, ${r.has_deadline}, ${r.escalate}, ${r.cost_usd}, ${r.error ?? null}, ${row.final_bucket}, 'replay')
             on conflict (user_id, item_id, model) do update set bucket = excluded.bucket, confidence = excluded.confidence, probabilities = excluded.probabilities,
               person_waiting = excluded.person_waiting, has_deadline = excluded.has_deadline, escalate = excluded.escalate,
               cost_usd = excluded.cost_usd, error = excluded.error, created_at = now()`;
  }
  const scored = results.filter((r) => r.bucket);
  const agree = scored.filter((r) => r.bucket === rows.find((x) => x.item_id === r.id)!.final_bucket).length;
  // A miss that matters: the final call needed the user (now/today) but the model said fyi/noise and didn't escalate.
  const dangerous = scored.filter((r) => {
    const f = rows.find((x) => x.item_id === r.id)!.final_bucket;
    return ["now", "today"].includes(f) && ["fyi", "noise"].includes(r.bucket!) && !r.escalate;
  });
  return Response.json({
    model,
    items: rows.length,
    answered: scored.length,
    agreement: scored.length ? Math.round((agree / scored.length) * 100) / 100 : null,
    escalated: results.filter((r) => r.escalate).length,
    dangerous_misses: dangerous.map((d) => d.id),
    total_cost_usd: results.reduce((s, r) => s + (r.cost_usd ?? 0), 0),
    errors: results.filter((r) => r.error).map((r) => ({ id: r.id, error: r.error })),
    rows: results.map((r) => ({ id: r.id, final: rows.find((x) => x.item_id === r.id)!.final_bucket, model: r.bucket, confidence: r.confidence, escalate: r.escalate })),
  });
}
