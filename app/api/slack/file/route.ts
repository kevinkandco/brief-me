import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { sql, USER_ID } from "@/lib/db";
import { slackTarget } from "@/lib/slackpost";
import { slackApi } from "@/lib/slackread";

export const dynamic = "force-dynamic";

const INLINE = /^(image\/(png|jpe?g|gif|webp|heic|heif)|application\/pdf)$/i;

/**
 * A file shared in an item's Slack conversation (Slack file URLs need the token, so the app fetches it).
 * Checks the session, and that the file was shared in the item's own channel.
 */
export async function GET(req: NextRequest) {
  if (!readSession(req.cookies.get(SESSION_COOKIE)?.value)) return new NextResponse("Sign in first", { status: 401 });
  const q = req.nextUrl.searchParams;
  const loop = q.get("loop") ?? "", f = q.get("f") ?? "";
  if (!loop || !/^F[A-Z0-9]+$/.test(f)) return new NextResponse("Bad request", { status: 400 });
  const [row] = await sql()<{ dedupe_key: string | null }[]>`select dedupe_key from loops where id = ${loop} and user_id = ${USER_ID}`.catch(() => []);
  const t = row?.dedupe_key ? slackTarget(row.dedupe_key) : null;
  const token = process.env.SLACK_USER_TOKEN;
  if (!t || !token) return new NextResponse("Not found", { status: 404 });
  type Info = { ok: boolean; error?: string; file?: { name?: string; mimetype?: string; url_private_download?: string; url_private?: string; thumb_360?: string; channels?: string[]; groups?: string[]; ims?: string[]; shares?: Record<string, Record<string, unknown>> } };
  const info = await slackApi<Info>("files.info", { file: f });
  const file = info.file;
  const shared = [...(file?.channels ?? []), ...(file?.groups ?? []), ...(file?.ims ?? []), ...Object.values(file?.shares ?? {}).flatMap((x) => Object.keys(x))];
  if (!info.ok || !file || !shared.includes(t.channel)) return new NextResponse("Not found", { status: 404 });
  const thumb = q.get("thumb") === "1" && file.thumb_360;
  const url = thumb ? file.thumb_360! : file.url_private_download ?? file.url_private;
  if (!url || !/^https:\/\/files\.slack\.com\//.test(url)) return new NextResponse("Not found", { status: 404 });
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return new NextResponse("Couldn't load this file", { status: 502 });
  const type = thumb ? "image/png" : (file.mimetype ?? "").toLowerCase();
  const inline = q.get("dl") !== "1" && (thumb || INLINE.test(type));
  const name = (file.name ?? "file").replace(/["\r\n\\/]/g, "_").slice(0, 120);
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": inline ? (thumb ? r.headers.get("content-type") ?? "image/png" : type) : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ...(inline && type !== "application/pdf" ? { "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox" } : {}),
    },
  });
}
