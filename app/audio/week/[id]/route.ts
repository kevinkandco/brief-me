import { sql, USER_ID } from "@/lib/db";
import { parseRange } from "@/lib/range";
import { ensureLookbackAudio } from "@/lib/lookback";

export const maxDuration = 60;

/** A week look-back MP3, voiced on the first Listen (and again if its words changed). Byte ranges, like brief audio. */
async function serve(req: Request, ctx: { params: Promise<{ id: string }> }, head: boolean) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const db = sql();
  // The first request (no range, or bytes=0-) makes sure the audio matches the current words.
  const range0 = req.headers.get("range");
  if (!range0 || /^bytes=0-1?$/.test(range0) || /^bytes=0-$/.test(range0)) await ensureLookbackAudio(id);
  const [meta] = await db<{ size: number | null; tag: string | null }[]>`
    select octet_length(audio_mp3) as size, md5(audio_mp3) as tag from lookbacks where id = ${id} and user_id = ${USER_ID}`;
  if (!meta?.size) return new Response("Not found", { status: 404 });
  const size = Number(meta.size);
  const etag = `"${meta.tag}"`;
  const base = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "private, no-cache", ETag: etag };
  const ifRange = req.headers.get("if-range");
  const range = ifRange && ifRange !== etag ? "none" : parseRange(range0, size);
  if (range === "bad") return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
  const start = range === "none" ? 0 : range.start;
  const end = range === "none" ? size - 1 : range.end;
  const len = end - start + 1;
  const headers = { ...base, "Content-Length": String(len), ...(range === "none" ? {} : { "Content-Range": `bytes ${start}-${end}/${size}` }) };
  const status = range === "none" ? 200 : 206;
  if (head) return new Response(null, { status, headers });
  const [row] = await db<{ part: Buffer }[]>`
    select substring(audio_mp3 from ${start + 1}::int for ${len}::int) as part from lookbacks where id = ${id} and user_id = ${USER_ID}`;
  if (!row?.part) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(row.part), { status, headers });
}

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) => serve(req, ctx, false);
export const HEAD = (req: Request, ctx: { params: Promise<{ id: string }> }) => serve(req, ctx, true);
