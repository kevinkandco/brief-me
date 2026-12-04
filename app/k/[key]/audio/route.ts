import { keyMatches } from "@/lib/auth";
import { sql, USER_ID } from "@/lib/db";
import { synthesize } from "@/lib/audio";

export const maxDuration = 60;

/** Makes the ElevenLabs audio for the latest brief if it doesn't have it yet (?force remakes it). */
export async function GET(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!keyMatches(key)) return new Response("Not found", { status: 404 });
  const [b] = await sql()<{ id: string; spoken_text: string | null; has: boolean }[]>`
    select id, spoken_text, (audio_mp3 is not null or audio_url is not null) as has from briefs where user_id = ${USER_ID} order by created_at desc limit 1`;
  if (!b?.spoken_text) return Response.json({ ok: false, why: "no brief with spoken text" });
  const force = new URL(req.url).searchParams.has("force");
  if (b.has && !force) return Response.json({ ok: true, brief: b.id, audio: "already made" });
  try {
    const made = await synthesize(b.id, b.spoken_text);
    return Response.json({ ok: made, brief: b.id, audio: made ? "made" : "ELEVENLABS_API_KEY not set" });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
