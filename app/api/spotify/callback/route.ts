import { NextResponse, type NextRequest } from "next/server";
import { trustedOrigin, verify } from "@/lib/session";
import { exchangeSpotifyCode } from "@/lib/spotify";

export const dynamic = "force-dynamic";

/** Spotify's registered redirect. Saves the tokens, then back to where you were, or Settings. */
export async function GET(req: NextRequest) {
  const s = verify<{ o: string; n?: string | null }>("spconnect", req.nextUrl.searchParams.get("state"));
  if (!s || !trustedOrigin(s.o)) return new NextResponse("That link expired. Start again from Settings.", { status: 400 });
  const code = req.nextUrl.searchParams.get("code");
  if (!code) return NextResponse.redirect(s.n ? `${s.o}${s.n}` : `${s.o}/settings?music=cancelled#music`);
  try {
    await exchangeSpotifyCode(code);
    return NextResponse.redirect(s.n ? `${s.o}${s.n}` : `${s.o}/settings?music=connected#music`);
  } catch (e) {
    return new NextResponse(`Couldn't finish connecting Spotify: ${(e as Error).message}`, { status: 500 });
  }
}
