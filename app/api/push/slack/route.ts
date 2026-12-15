import { after, NextResponse, type NextRequest } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { handleIncoming } from "@/lib/realtime";
import { dmConversationKey } from "@/lib/livereply";

export const dynamic = "force-dynamic";

/** Optional: with SLACK_USER_TOKEN set, show real names instead of Slack user ids. */
async function slackName(id: string) {
  const token = process.env.SLACK_USER_TOKEN;
  if (!token) return null;
  try {
    const r = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
    const j = (await r.json()) as { ok: boolean; user?: { real_name?: string; profile?: { display_name?: string } } };
    return j.ok ? j.user?.real_name || j.user?.profile?.display_name || null : null;
  } catch { return null; }
}
export const maxDuration = 60;

function verify(raw: string, ts: string | null, sig: string | null) {
  const secret = process.env.SLACK_SIGNING_SECRET;
  if (!secret || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const mine = "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${raw}`).digest("hex");
  const a = Buffer.from(mine), b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

type SlackEvent = { type: string; subtype?: string; user?: string; bot_id?: string; text?: string; channel?: string; channel_type?: string; ts?: string; thread_ts?: string };
type Envelope = { type: string; challenge?: string; team_id?: string; event?: SlackEvent; event_id?: string; authorizations?: { user_id?: string }[] };

/** Slack Events API: DMs to Kevin and messages that mention him. */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  // Echoing the setup challenge is harmless, and lets the URL verify before the signing secret is in Vercel.
  try { const probe = JSON.parse(raw) as Envelope; if (probe.type === "url_verification") return NextResponse.json({ challenge: probe.challenge }); } catch { /* fall through */ }
  if (!verify(raw, req.headers.get("x-slack-request-timestamp"), req.headers.get("x-slack-signature"))) {
    return new NextResponse("bad signature", { status: 401 });
  }
  const env = JSON.parse(raw) as Envelope;
  if (req.headers.get("x-slack-retry-num")) return new NextResponse(null, { status: 200 }); // we already took it

  const e = env.event;
  const kevin = process.env.SLACK_USER_ID ?? env.authorizations?.find((a) => a.user_id)?.user_id;
  if (env.type === "event_callback" && e?.type === "message" && !e.subtype && !e.bot_id && e.user && e.user !== kevin && e.text && e.channel && e.ts) {
    const direct = e.channel_type === "im" || e.channel_type === "mpim";
    const mentioned = !!kevin && e.text.includes(`<@${kevin}>`);
    if (direct || mentioned) {
      const threadTs = e.thread_ts ?? e.ts;
      const msg = { channel: e.channel, ts: e.ts, threadTs, user: e.user, text: e.text, team: env.team_id };
      after(async () => {
        try {
          const name = (await slackName(msg.user)) ?? `Slack user ${msg.user}`;
          // A DM has no threads: a message from the same person within a day joins the open item (lib/livereply.ts).
          const key = `slack:${msg.channel}:${msg.threadTs}`;
          const dedupeKey = direct && !e.thread_ts ? await dmConversationKey(msg.channel, key) : key;
          await handleIncoming({
            provider: "slack",
            msgId: `${msg.channel}:${msg.ts}`,
            dedupeKey,
            from: `${name}${direct ? " (DM)" : " (mention)"}`,
            text: msg.text,
            sourceUrl: msg.team ? `https://app.slack.com/client/${msg.team}/${msg.channel}` : null,
          });
        } catch (err) {
          console.error("slack push", (err as Error).message);
        }
      });
    }
  }
  return new NextResponse(null, { status: 200 });
}
