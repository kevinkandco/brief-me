import { pingClaude } from "@/lib/reply";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ ok: true, ...(await pingClaude()) });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
