import { NextResponse } from "next/server";

/**
 * Landing page waitlist. Adds the email to the "Brief Me" team in Loops (LOOPS_API_KEY),
 * tagged userGroup "waitlist" and source "brief-me.app". Already on the list counts as success.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: "That email doesn't look right." }, { status: 400 });
  }
  const key = process.env.LOOPS_API_KEY;
  if (!key) return NextResponse.json({ error: "The waitlist opens in a moment. Try again soon." }, { status: 503 });

  const r = await fetch("https://app.loops.so/api/v1/contacts/create", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ email, source: "brief-me.app", userGroup: "waitlist", subscribed: true }),
  });
  if (r.ok || r.status === 409) return NextResponse.json({ ok: true });
  console.error("waitlist: loops", r.status, await r.text().catch(() => ""));
  return NextResponse.json({ error: "Something went wrong. Try again in a minute." }, { status: 502 });
}
