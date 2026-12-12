import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { sql, USER_ID } from "@/lib/db";
import { acctFor, gmail } from "@/lib/gmail";

export const dynamic = "force-dynamic";

// Shown in place: images and PDFs. Everything else downloads. SVG and HTML never render on our origin.
const INLINE = /^(image\/(png|jpe?g|gif|webp|heic|heif)|application\/pdf)$/i;

/**
 * One attachment of a message in an item's thread, for the item panel (thumbnails, PDF preview, download).
 * /api/* skips the sign-in proxy, so this checks the session itself, and only serves files from a message
 * that belongs to the item's own Gmail thread.
 */
export async function GET(req: NextRequest) {
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return new NextResponse("Sign in first", { status: 401 });
  const q = req.nextUrl.searchParams;
  const loop = q.get("loop") ?? "", m = q.get("m") ?? "", a = q.get("a") ?? "";
  const name = (q.get("name") ?? "file").replace(/["\r\n\\/]/g, "_").slice(0, 120);
  const type = (q.get("type") ?? "").toLowerCase();
  const dl = q.get("dl") === "1";
  if (!loop || !/^[\w-]+$/.test(m) || !/^[\w-]+$/.test(a)) return new NextResponse("Bad request", { status: 400 });
  const [row] = await sql()<{ dedupe_key: string | null; context: Record<string, unknown> | null }[]>`
    select dedupe_key, context from loops where id = ${loop} and user_id = ${USER_ID}`.catch(() => []);
  const thread = row?.dedupe_key?.startsWith("gmail:") ? row.dedupe_key.slice(6) : null;
  if (!thread) return new NextResponse("Not found", { status: 404 });
  try {
    const acct = await acctFor((row?.context?.account as string | undefined) ?? null);
    const msg = await gmail<{ threadId: string }>(acct, `messages/${m}?format=minimal`);
    if (msg.threadId !== thread) return new NextResponse("Not found", { status: 404 });
    const att = await gmail<{ data: string }>(acct, `messages/${m}/attachments/${a}`);
    const bytes = Buffer.from(att.data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    const inline = !dl && INLINE.test(type);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": inline ? type : "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        ...(inline && type !== "application/pdf" ? { "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox" } : {}),
      },
    });
  } catch (e) {
    console.error("attachment", (e as Error).message);
    return new NextResponse("Couldn't load this file", { status: 502 });
  }
}
