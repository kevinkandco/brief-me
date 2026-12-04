import { after, NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { acctFor, newMessagesSince } from "@/lib/gmail";
import { handleIncoming } from "@/lib/realtime";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function tokenOk(t: string | null) {
  const want = process.env.PUSH_SECRET;
  if (!want || !t) return false;
  const a = Buffer.from(t), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Pub/Sub push endpoint for Gmail. Acks at once, then triages in the background. */
export async function POST(req: NextRequest) {
  if (!tokenOk(req.nextUrl.searchParams.get("token"))) return new NextResponse("forbidden", { status: 403 });
  const body = (await req.json().catch(() => null)) as { message?: { data?: string } } | null;
  let historyId: string | undefined;
  let email: string | undefined;
  try {
    const d = JSON.parse(Buffer.from(body?.message?.data ?? "", "base64").toString("utf8")) as { historyId?: number | string; emailAddress?: string };
    historyId = d.historyId ? String(d.historyId) : undefined;
    email = d.emailAddress;
  } catch { /* malformed: ack anyway so Pub/Sub doesn't retry forever */ }

  after(async () => {
    try {
      const items = await newMessagesSince(await acctFor(email), historyId);
      for (const it of items) await handleIncoming(it);
    } catch (e) {
      console.error("gmail push", (e as Error).message);
    }
  });
  return new NextResponse(null, { status: 204 });
}
