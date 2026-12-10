import { NextResponse, type NextRequest } from "next/server";
import { keyMatches } from "@/lib/auth";
import { googleAuthUrl } from "@/lib/gmail";
import { readSession, SESSION_COOKIE, sign } from "@/lib/session";
import { getIntegration } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Connect Gmail. Needs a signed-in session (or ?key=<BRIEFME_KEY> for the very first connect). */
export async function GET(req: NextRequest) {
  if (!process.env.GOOGLE_CLIENT_ID) return new NextResponse("GOOGLE_CLIENT_ID is not set in Vercel yet.", { status: 500 });
  const signedIn = !!readSession(req.cookies.get(SESSION_COOKIE)?.value);
  const existing = await getIntegration<{ refresh_token?: string }>("google").catch(() => null);
  if (!signedIn && existing?.refresh_token && !keyMatches(req.nextUrl.searchParams.get("key"))) {
    // After signing in, carry on with the connect (it used to stop at Settings, so the reconnect never happened).
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(`/api/google/connect${req.nextUrl.search}`)}`, req.url));
  }
  // Signed state instead of a cookie: Google returns to the vercel.app callback, which may not be the host that started this.
  const state = `g.${sign("gconnect", { o: req.nextUrl.origin }, 600)}`;
  return NextResponse.redirect(googleAuthUrl(state));
}
