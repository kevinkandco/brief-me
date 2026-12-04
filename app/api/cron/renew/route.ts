import { NextResponse, type NextRequest } from "next/server";
import { startWatch } from "@/lib/gmail";
import { getIntegration } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Daily: renew the Gmail watch (it lapses after 7 days). Vercel Cron sends CRON_SECRET as a bearer token. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new NextResponse("forbidden", { status: 403 });
  const g = await getIntegration<{ refresh_token?: string }>("google").catch(() => null);
  if (!g?.refresh_token) return NextResponse.json({ ok: true, gmail: "not connected" });
  try {
    const w = await startWatch();
    return NextResponse.json({ ok: true, gmail: w });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
