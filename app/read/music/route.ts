import { NextResponse, type NextRequest } from "next/server";
import { activeMode, getProfile } from "@/lib/db";
import * as music from "@/lib/spotify";

export const dynamic = "force-dynamic";

/**
 * Music in the reader and in triage (side: "triage"): open, play, pause, pick, close. A plain POST rather than a server action, because Spotify can take
 * a second and actions run one at a time: Done must never wait for it. Signed-in only, like every page (proxy.ts).
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { op?: string; side?: string; aside?: boolean; pick?: unknown } | null;
  try {
    const mode = activeMode(await getProfile());
    const aside = !!b?.aside;
    const side: music.Side = b?.side === "triage" ? "triage" : "reading";
    let now: music.Now | null = null;
    if (b?.op === "open") now = await music.sideOpen(side, mode, aside);
    else if (b?.op === "play") now = await music.sidePlay(side, mode, aside);
    else if (b?.op === "pause") now = await music.sidePause(side, mode);
    else if (b?.op === "pick") {
      const c = music.cleanChoice(b.pick);
      if (!c) return NextResponse.json({ error: "Pick a playlist or album" }, { status: 400 });
      now = await music.sidePlay(side, mode, aside, c);
    } else if (b?.op === "close") await music.sideClose(side, mode);
    else return NextResponse.json({ error: "Unknown" }, { status: 400 });
    return NextResponse.json({ now }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("side music", (e as Error).message);
    return NextResponse.json({ error: "Couldn't reach Spotify" }, { status: 502 });
  }
}
