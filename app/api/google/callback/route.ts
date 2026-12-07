import { NextResponse, type NextRequest } from "next/server";
import { exchangeCode, startWatch } from "@/lib/gmail";
import { sign, trustedOrigin, verify } from "@/lib/session";
import { googleEmail, isAllowed } from "@/lib/signin";

export const dynamic = "force-dynamic";

/** Google's one registered callback. Handles both app sign-in (state "s.") and Gmail connect (state "g."). */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state") ?? "";

  if (state.startsWith("s.")) {
    const s = verify<{ n: string; o: string; next: string; app?: string }>("signin", state.slice(2));
    if (!s || !trustedOrigin(s.o)) return NextResponse.redirect(new URL("/login?error=expired", req.url));
    const back = (q: string) => NextResponse.redirect(`${s.o}/login?${q}`);
    if (!code) return back("error=cancelled");
    try {
      const email = await googleEmail(code);
      if (!(await isAllowed(email))) return back(`error=not_allowed&email=${encodeURIComponent(email)}`);
      const t = sign("ticket", { e: email, n: s.n, next: s.next, app: s.app }, 180);
      return NextResponse.redirect(`${s.o}/api/auth/finish?t=${encodeURIComponent(t)}`);
    } catch {
      return back("error=failed");
    }
  }

  const g = state.startsWith("g.") ? verify<{ o: string }>("gconnect", state.slice(2)) : null;
  if (!code || !g || !trustedOrigin(g.o)) {
    return new NextResponse("That sign-in link expired. Start again from Settings.", { status: 400 });
  }
  try {
    const acct = await exchangeCode(code);
    const w = await startWatch(acct);
    return NextResponse.redirect(`${g.o}/settings?live=gmail&email=${encodeURIComponent(w.email)}`);
  } catch (e) {
    return new NextResponse(`Couldn't finish connecting Gmail: ${(e as Error).message}`, { status: 500 });
  }
}
