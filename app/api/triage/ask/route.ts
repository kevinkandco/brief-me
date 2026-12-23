import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { canWriteNow } from "@/lib/reply";
import { askAbout, type AskInput } from "@/lib/itemchat";
import type { ChatEvent } from "@/lib/plantypes";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** One message to Claude about an item, answered as it's written: a JSON object per line (ChatEvent). */
export async function POST(req: NextRequest) {
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as Partial<AskInput>;
  const said = String(b.said ?? "").trim().slice(0, 6000);
  if (!b.id || !/^[0-9a-f-]{36}$/i.test(b.id) || !said) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  if (!canWriteNow()) return NextResponse.json({ error: "Claude isn't connected here yet." }, { status: 503 });
  const input: AskInput = { id: b.id, said, reply: b.reply ? String(b.reply).slice(0, 20_000) : null, steps: Array.isArray(b.steps) ? b.steps.slice(0, 12) : [], side: b.side ?? null };
  const stop = new AbortController();
  req.signal.addEventListener("abort", () => stop.abort());
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(c) {
      const emit = (e: ChatEvent) => { try { c.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); } catch { stop.abort(); } };
      try { await askAbout(input, emit, stop.signal); }
      catch (e) { console.error("ask", (e as Error).message); emit({ t: "err", error: "Couldn't reach Claude. Try again in a minute." }); }
      try { c.close(); } catch { /* he moved on */ }
    },
    cancel() { stop.abort(); },
  });
  return new NextResponse(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
