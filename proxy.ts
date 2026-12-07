import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";

/**
 * Every page (and server action) needs a signed-in session. Left open on purpose, each with its own check:
 * /api/* (widget pulse, Mac poll, pg_cron poll, push, cron, Claude hook, sign-in itself) and /k/<key>/* (MCP connector).
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = req.nextUrl.hostname;

  // brief-me.app is the public landing page. Everything else there goes to the landing page; the app lives on CANONICAL_URL.
  if (host === "www.brief-me.app") return NextResponse.redirect(new URL(pathname + search, "https://brief-me.app"), 308);
  if (host === "brief-me.app") {
    if (pathname === "/") return NextResponse.rewrite(new URL("/landing", req.url));
    return NextResponse.redirect(new URL("/", req.url), 307);
  }
  if (pathname === "/landing") return NextResponse.next(); // preview of the landing page on any host

  // Once the custom domain is live, send old app links on other hosts there (APIs stay put).
  const canonical = process.env.CANONICAL_URL;
  if (canonical && req.method === "GET") {
    const c = new URL(canonical);
    if (req.nextUrl.hostname !== c.hostname && req.nextUrl.hostname !== "localhost") {
      return NextResponse.redirect(new URL(pathname + search, c), 308);
    }
  }

  if (pathname === "/login" || pathname.startsWith("/login/")) return NextResponse.next();
  if (readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (req.method !== "GET" && req.method !== "HEAD") return new NextResponse("Sign in first", { status: 401 });
  const to = new URL("/login", req.url);
  if (pathname !== "/" || search) to.searchParams.set("next", pathname + search);
  return NextResponse.redirect(to);
}

export const config = {
  matcher: ["/((?!api/|k/|_next/|favicon|icon-|apple-touch-icon|sw\\.js|manifest|ext-apps-|robots\\.txt).*)"],
};
