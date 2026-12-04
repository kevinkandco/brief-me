import { NextResponse, type NextRequest } from "next/server";
import { exchangeCode, startWatch } from "@/lib/gmail";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state || state !== req.cookies.get("bm_g_state")?.value) {
    return new NextResponse("That sign-in link expired. Start again from Settings.", { status: 400 });
  }
  try {
    const acct = await exchangeCode(code);
    const w = await startWatch(acct);
    const res = NextResponse.redirect(new URL(`/settings?live=gmail&email=${encodeURIComponent(w.email)}`, req.url));
    res.cookies.delete("bm_g_state");
    return res;
  } catch (e) {
    return new NextResponse(`Couldn't finish connecting Gmail: ${(e as Error).message}`, { status: 500 });
  }
}
