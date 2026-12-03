import { sql, USER_ID } from "@/lib/db";

// Audio is behind the same cookie gate as the app (see proxy.ts).
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const [row] = await sql()<{ audio_mp3: Buffer | null; audio_url: string | null }[]>`select audio_mp3, audio_url from briefs where id = ${id} and user_id = ${USER_ID}`;
  if (!row?.audio_mp3 && row?.audio_url) return Response.redirect(row.audio_url, 302);
  if (!row?.audio_mp3) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(row.audio_mp3), {
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=86400" },
  });
}
