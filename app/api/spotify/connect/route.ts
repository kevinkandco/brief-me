import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE, sign } from "@/lib/session";
import { spotifyAuthUrl, spotifyReady } from "@/lib/spotify";

export const dynamic = "force-dynamic";

/** A page of ours to come back to: where you tapped Reconnect. Settings when there's none. */
const backTo = (p: string | null) => (p && /^\/(?![/\\])[\w\-/?=&%.]*$/.test(p) && !p.startsWith("/settings") ? p : null);

/** Connect Spotify (optional music in modes). Signed-in only. */
export async function GET(req: NextRequest) {
  if (!spotifyReady()) return new NextResponse("SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET need to be set in Vercel.", { status: 500 });
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent("/settings")}`, req.url));
  const state = sign("spconnect", { o: req.nextUrl.origin, n: backTo(req.nextUrl.searchParams.get("next")) }, 600);
  return NextResponse.redirect(spotifyAuthUrl(state));
}
