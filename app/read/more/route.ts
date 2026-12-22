import { NextResponse, type NextRequest } from "next/server";
import { weekList } from "@/lib/reading";
import { searchNewsletters, senderIssues } from "@/lib/readmore";

export const dynamic = "force-dynamic";

/**
 * More to read: ?week, ?from=<sender>[&before=<iso>][&n=4], or ?q=<words>. A plain GET rather than a server action, so
 * a search you've typed past can be dropped and never holds up an Add. Signed-in only, like every page (proxy.ts).
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  try {
    const from = p.get("from"), q = p.get("q");
    const n = Math.min(10, Math.max(1, Math.floor(Number(p.get("n"))) || 10));
    const out = from ? await senderIssues(from.toLowerCase(), p.get("before"), n) : q ? await searchNewsletters(q) : { items: await weekList() };
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("read more", (e as Error).message);
    return NextResponse.json({ error: "Couldn't reach Gmail. Try again in a minute." }, { status: 502 });
  }
}
