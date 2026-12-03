import { keyMatches } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function GET(_req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!keyMatches(key)) return new Response("Not found", { status: 404 });
  try {
    const [r] = await sql()<{ loops: number; briefs: number }[]>`
      select (select count(*) from loops)::int as loops, (select count(*) from briefs)::int as briefs`;
    return Response.json({ ok: true, db: r, audio: Boolean(process.env.ELEVENLABS_API_KEY), push: Boolean(process.env.NTFY_TOPIC) });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
