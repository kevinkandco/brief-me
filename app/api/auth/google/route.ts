import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { NONCE_COOKIE, safeNext, sign } from "@/lib/session";
import { googleSignInUrl } from "@/lib/signin";

export const dynamic = "force-dynamic";

/** Start "Continue with Google". ?next=/path returns there; ?app=mac hands the session to the Mac app after. */
export async function GET(req: NextRequest) {
  if (!process.env.GOOGLE_CLIENT_ID) return new NextResponse("GOOGLE_CLIENT_ID is not set.", { status: 500 });
  const q = req.nextUrl.searchParams;
  const n = randomBytes(16).toString("base64url");
  const state = `s.${sign("signin", { n, o: req.nextUrl.origin, next: safeNext(q.get("next")), app: q.get("app") === "mac" ? "mac" : undefined }, 600)}`;
  const res = NextResponse.redirect(googleSignInUrl(state, req.cookies.get("bm_last_email")?.value));
  res.cookies.set(NONCE_COOKIE, n, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/auth", maxAge: 600 });
  return res;
}
