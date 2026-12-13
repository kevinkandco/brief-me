import { after, NextResponse, type NextRequest } from "next/server";
import { gmailAccounts, startWatch } from "@/lib/gmail";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Daily: renew the Gmail watch (it lapses after 7 days). Vercel Cron sends CRON_SECRET as a bearer token. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new NextResponse("forbidden", { status: 403 });
  const accounts = await gmailAccounts().catch(() => []);
  if (!accounts.length) return NextResponse.json({ ok: true, gmail: "not connected" });
  const results = await Promise.all(accounts.map((a) => startWatch(a.acct).then((w) => ({ ok: true, ...w })).catch((e) => ({ ok: false, acct: a.acct, error: (e as Error).message }))));
  // Also daily: suggest people and projects that seem to matter, from sent mail, calendar and recent items.
  const { knowledgeReady, suggestFromSignals } = await import("@/lib/knowledge");
  const suggestions = (await knowledgeReady()) ? await suggestFromSignals().catch((e) => ({ error: (e as Error).message })) : "needs migration 0012";
  // And the people you've emailed, for To / Cc search (Pa1H). Built after the response.
  after(async () => { const { buildPeopleIndex } = await import("@/lib/people"); await buildPeopleIndex().catch((e) => console.error("people index", e)); });
  return NextResponse.json({ ok: results.every((r) => r.ok), gmail: results, suggestions }, { status: results.every((r) => r.ok) ? 200 : 500 });
}
