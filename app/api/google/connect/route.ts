import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { keyMatches } from "@/lib/auth";
import { googleAuthUrl } from "@/lib/gmail";
import { getIntegration } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Start the one-time Gmail connect. Open once; re-connecting needs ?key=<BRIEFME_KEY>. */
export async function GET(req: NextRequest) {
  if (!process.env.GOOGLE_CLIENT_ID) return new NextResponse("GOOGLE_CLIENT_ID is not set in Vercel yet.", { status: 500 });
  // ?add=1 connects another account; reconnecting the first one still needs the key.
  const adding = req.nextUrl.searchParams.get("add") === "1";
  const existing = await getIntegration<{ refresh_token?: string }>("google").catch(() => null);
  if (existing?.refresh_token && !adding && !keyMatches(req.nextUrl.searchParams.get("key"))) {
    return new NextResponse("Gmail is already connected. Add ?key=<your Brief Me key> to reconnect.", { status: 403 });
  }
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl(state));
  res.cookies.set("bm_g_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/api/google" });
  return res;
}
