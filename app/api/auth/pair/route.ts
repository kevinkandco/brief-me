import { NextResponse, type NextRequest } from "next/server";
import { sessionCookie, verify } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The Mac app opens this inside its own window with a 10-minute pairing token from a browser sign-in. */
export async function GET(req: NextRequest) {
  const p = verify<{ e: string }>("pair", req.nextUrl.searchParams.get("t"));
  if (!p) return NextResponse.redirect(new URL("/login?error=expired", req.url));
  const res = NextResponse.redirect(new URL("/", req.url));
  const c = sessionCookie(p.e);
  res.cookies.set(c.name, c.value, c.options);
  return res;
}
