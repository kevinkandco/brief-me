import { NextResponse, type NextRequest } from "next/server";
import { capture } from "@/lib/firewall";

export const dynamic = "force-dynamic";

/**
 * Capture from anywhere Kevin already is: the iPhone widget, a Siri Shortcut, the Mac app.
 * POST { text, via?, when? }. It becomes something Brief Me reads around and brings back at the
 * right time; it is never sent anywhere.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { text?: string; via?: string; when?: string };
  const via = (body.via ?? "widget").replace(/[^a-z_ -]/gi, "").slice(0, 20) || "widget";
  const r = await capture(String(body.text ?? ""), via, body.when ?? null);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
