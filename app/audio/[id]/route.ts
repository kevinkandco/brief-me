import { sql, USER_ID } from "@/lib/db";
import { parseRange } from "@/lib/range";
import { ensureAudio } from "@/lib/audio";

export const maxDuration = 60;

/**
 * The brief's MP3. Audio is behind the same cookie gate as the app (see proxy.ts).
 *
 * Browsers fetch audio in byte ranges, and Safari and the Mac app's web view (WebKit) rely on it: they ask
 * for "bytes=0-1" first, then for pieces as they play. This route used to ignore Range and send the whole
 * file with a 200 every time, which WebKit can't stitch together reliably, so playback stopped partway
 * through. Now each range gets a proper 206 with only those bytes, read straight from the database.
 * A brief that hasn't been voiced yet is voiced here on the first request (a few seconds' wait).
 */
async function serve(req: Request, ctx: { params: Promise<{ id: string }> }, head: boolean) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const db = sql();
  const read = () => db<{ size: number | null; audio_url: string | null; tag: string | null }[]>`
    select octet_length(audio_mp3) as size, audio_url, md5(audio_mp3) as tag from briefs where id = ${id} and user_id = ${USER_ID}`;
  let [meta] = await read();
  // Voiced on first play: most briefs are never played, so they're only sent to ElevenLabs when one is.
  if (meta && !meta.size && !meta.audio_url && (await ensureAudio(id))) [meta] = await read();
  if (!meta?.size && meta?.audio_url) return Response.redirect(meta.audio_url, 302);
  if (!meta?.size) return new Response("Not found", { status: 404 });

  const size = Number(meta.size);
  // attach_audio can replace a brief's audio, so the tag follows the bytes, not the id.
  const etag = `"${meta.tag}"`;
  const base = {
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
    ETag: etag,
  };

  // If-Range: only honour the range when the client's copy is the current one.
  const ifRange = req.headers.get("if-range");
  const range = ifRange && ifRange !== etag ? "none" : parseRange(req.headers.get("range"), size);
  if (range === "bad") return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });

  const start = range === "none" ? 0 : range.start;
  const end = range === "none" ? size - 1 : range.end;
  const len = end - start + 1;
  const headers = {
    ...base,
    "Content-Length": String(len),
    ...(range === "none" ? {} : { "Content-Range": `bytes ${start}-${end}/${size}` }),
  };
  const status = range === "none" ? 200 : 206;
  if (head) return new Response(null, { status, headers });

  // Postgres substring on bytea is 1-based.
  const [row] = await db<{ part: Buffer }[]>`
    select substring(audio_mp3 from ${start + 1}::int for ${len}::int) as part from briefs where id = ${id} and user_id = ${USER_ID}`;
  if (!row?.part) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(row.part), { status, headers });
}

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) => serve(req, ctx, false);
export const HEAD = (req: Request, ctx: { params: Promise<{ id: string }> }) => serve(req, ctx, true);
