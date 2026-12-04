import { pingClaude } from "@/lib/reply";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const only = new URL(req.url).searchParams.get("model") ?? undefined;
  try {
    return Response.json({ ok: true, ...(await pingClaude(only)) });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
