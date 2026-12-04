import { Nav } from "../nav";
import { forget, saveProfile, teach, testAlert } from "../actions";
import { sql, USER_ID } from "@/lib/db";
import { getProfile } from "@/lib/db";
import { getLessons } from "@/lib/triage";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { noise: "Noise", matters: "Matters", interrupt: "Interrupt", dont_interrupt: "Don't interrupt", voice: "Voice", other: "Rule" };

type Live = { gmail: { email?: string; watch_expires?: number; refresh_token?: string } | null; lastGmail: Date | null; lastSlack: Date | null };
async function liveState(): Promise<Live | null> {
  try {
    const db = sql();
    const [g] = await db<{ data: Live["gmail"] }[]>`select data from integrations where user_id = ${USER_ID} and provider = 'google'`;
    const [r] = await db<{ gmail: Date | null; slack: Date | null }[]>`
      select max(created_at) filter (where provider = 'gmail') as gmail, max(created_at) filter (where provider = 'slack') as slack
      from seen_messages where user_id = ${USER_ID}`;
    return { gmail: g?.data ?? null, lastGmail: r?.gmail ?? null, lastSlack: r?.slack ?? null };
  } catch {
    return null; // migration 0006 not applied yet
  }
}
const t = (d: Date | null) => (d ? new Date(d).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) : "nothing yet");

export default async function Settings({ searchParams }: { searchParams: Promise<{ live?: string; alert?: string }> }) {
  const { live: justConnected, alert } = await searchParams;
  const profile = await getProfile();
  const live = await liveState();
  const ntfy = process.env.NTFY_TOPIC;
  const lessons = await getLessons();
  const host = process.env.PUBLIC_BASE_URL || "https://brief-me-beige.vercel.app";
  const connectorUrl = `${host}/k/${process.env.BRIEFME_KEY ?? ""}/mcp`;
  return (
    <main className="shell">
      <Nav on="settings" profile={profile} />
      <div className="eyebrow">What I know</div>
      <h1>{lessons.length ? `${lessons.length} things I've learned about you` : "Teach me what matters"}</h1>
      <p className="sub">Every time you mark something not important, grade a call, or tell Claude a rule, it lands here. I read this before every check-in.</p>

      <form action={teach} style={{ display: "flex", gap: 8 }}>
        <input type="text" name="rule" placeholder="e.g. Anything from my accountant matters" style={{ flex: 1 }} aria-label="New rule" />
        <button className="primary" type="submit">Teach</button>
      </form>

      {lessons.length ? (
        <div style={{ marginTop: 18 }}>
          {lessons.map((l) => (
            <form action={forget} className="lesson" key={l.id}>
              <input type="hidden" name="id" value={l.id} />
              <small>{KIND[l.kind] ?? "Rule"}</small>
              <span>{l.rule}</span>
              <button type="submit" style={{ border: 0, padding: "4px 8px" }} aria-label={`Forget: ${l.rule}`}>Forget</button>
            </form>
          ))}
        </div>
      ) : (
        <p className="empty" style={{ marginTop: 18 }}>Nothing yet. Triage a few items and I&apos;ll start learning.</p>
      )}

      <details className="brief" style={{ marginTop: 34 }}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Your brief to me</span>Who matters, what&apos;s noise, when to interrupt</summary>
        <form action={saveProfile} style={{ paddingBottom: 16 }}>
          <textarea name="judgment_md" defaultValue={profile.judgment_md} aria-label="Judgment profile" />
          <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap", margin: "14px 0" }}>
            <label className="fine"><input type="checkbox" name="shadow_mode" defaultChecked={profile.shadow_mode} /> Shadow mode (log interrupts, don&apos;t buzz)</label>
            <label className="fine">Cooldown <input type="number" name="cooldown_minutes" defaultValue={profile.cooldown_minutes} min={5} style={{ width: 80 }} /> min</label>
          </div>
          <button className="primary" type="submit">Save</button>
        </form>
      </details>

      <details className="brief" style={{ marginTop: 10 }} open={!!justConnected || !!alert}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Live watch</span>{live?.gmail?.refresh_token ? "Gmail is live" : "Real-time Gmail and Slack"}</summary>
        {live === null ? <p>Run the 0006 database update first, then this lights up.</p> : (
          <>
            <p><b>Gmail</b> · {live.gmail?.refresh_token ? `Live for ${live.gmail.email ?? "your inbox"}. Last message triaged: ${t(live.lastGmail)}.` : "Not connected."}{live.gmail?.refresh_token ? null : <> <a href="/api/google/connect">Connect Gmail →</a></>}</p>
            <p><b>Slack</b> · {process.env.SLACK_SIGNING_SECRET ? `Listening. Last DM or mention triaged: ${t(live.lastSlack)}.` : "Not set up yet."}</p>
          </>
        )}
        <p><b>Phone alerts</b> · {ntfy ? <>Install the free ntfy app and subscribe to <code style={{ userSelect: "all" }}>{ntfy}</code> (or open <a href={`https://ntfy.sh/${ntfy}`} target="_blank" rel="noreferrer">ntfy.sh/{ntfy}</a>).</> : "Not set up yet."}</p>
        {ntfy ? (
          <form action={testAlert} style={{ paddingBottom: 14 }}>
            <button type="submit">{alert === "sent" ? "Sent. Check your phone" : alert === "failed" ? "Didn't go through. Try again" : "Send a test alert"}</button>
          </form>
        ) : null}
      </details>

      <details className="brief" style={{ marginTop: 10 }}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Use me in Claude</span>Add Brief Me as a connector</summary>
        <p>In Claude, open Settings, Connectors, Add custom connector, and paste this URL. Then say &ldquo;triage&rdquo; or &ldquo;what needs me?&rdquo; in any chat.</p>
        <p><code style={{ wordBreak: "break-all", userSelect: "all", fontSize: 12.5 }}>{connectorUrl}</code></p>
      </details>
    </main>
  );
}
