import { NextResponse, type NextRequest } from "next/server";
import { NONCE_COOKIE, safeNext, sessionCookie, sign, verify } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Back from Google on this host: check the ticket belongs to this browser, then set the session. */
export async function GET(req: NextRequest) {
  const t = verify<{ e: string; n: string; next: string; app?: string }>("ticket", req.nextUrl.searchParams.get("t"));
  if (!t || t.n !== req.cookies.get(NONCE_COOKIE)?.value) return NextResponse.redirect(new URL("/login?error=expired", req.url));
  const to = t.app === "mac" ? `/login/mac?t=${encodeURIComponent(sign("pair", { e: t.e }, 600))}` : safeNext(t.next);
  const res = NextResponse.redirect(new URL(to, req.url));
  const c = sessionCookie(t.e);
  res.cookies.set(c.name, c.value, c.options);
  res.cookies.set("bm_last_email", t.e, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 400 * 86400 });
  res.cookies.delete({ name: NONCE_COOKIE, path: "/api/auth" });
  return res;
}
