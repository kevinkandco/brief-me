import { NextResponse, type NextRequest } from "next/server";

// Gate the web app behind the BRIEFME_KEY cookie. The MCP route checks the key in its own path.
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/k/") || pathname.startsWith("/login") || pathname.startsWith("/_next") || pathname === "/favicon.ico") {
    return NextResponse.next();
  }
  const key = process.env.BRIEFME_KEY;
  if (!key || req.cookies.get("bm_key")?.value !== key) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return NextResponse.next();
}
