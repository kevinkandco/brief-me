import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { Nav } from "../nav";
import { forget, saveCleanupMode, saveProfile, saveSchedule, teach, testAlert } from "../actions";
import { TRUST_AFTER } from "@/lib/cleanup";
import { clearedSearchUrl } from "@/lib/gmail";
import { subscriptionCount, vapidPublicKey } from "@/lib/notify";
import { Alerts } from "../alerts";
import { getProfile, sql } from "@/lib/db";
import { getLessons } from "@/lib/triage";
import { gmailConnected } from "@/lib/gmail";
import { toolStatus } from "@/lib/comments";
import { slackStatusCheck } from "@/lib/slackstatus";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { noise: "Noise", matters: "Matters", interrupt: "Interrupt", dont_interrupt: "Don't interrupt", voice: "Voice", other: "Rule" };

export default async function Settings({ searchParams }: { searchParams: Promise<{ alert?: string; live?: string }> }) {
  const { alert, live } = await searchParams;
  const [gmail, tools, slackSt] = await Promise.all([gmailConnected().catch(() => null), toolStatus().catch(() => []), slackStatusCheck().catch(() => "no_token" as const)]);
  const profile = await getProfile();
  const [devices, vapidKey] = await Promise.all([subscriptionCount(), vapidPublicKey()]);
  const lessons = await getLessons();
  const [hook] = await sql()<{ token: string | null; last: Date | null; n: number }[]>`
    select (select value from app_secrets where key = 'claude_hook_token') as token,
           max(last_seen_at) as last, count(*)::int as n from loops where dedupe_key like 'claude-local:%'`.catch(() => [{ token: null, last: null, n: 0 }]);
  const cleanMode = (profile as { inbox_cleanup?: string }).inbox_cleanup ?? "earn";
  const sched = profile.brief_schedule ?? { mode: "set", morning: "06:45", evening: null, weekends: false };
  const t12 = (h: string) => { const [a, b] = h.split(":").map(Number); return `${a % 12 || 12}${b ? `:${String(b).padStart(2, "0")}` : ""} ${a < 12 ? "AM" : "PM"}`; };
  const me = readSession((await cookies()).get(SESSION_COOKIE)?.value)?.e;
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

      <details className="brief" style={{ marginTop: 10 }}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Brief schedule</span>{sched.mode === "calendar" ? "Before your first meeting" : `Mornings at ${t12(sched.morning)}`}{sched.evening ? ` · evenings at ${t12(sched.evening)}` : ""}{sched.weekends ? " · weekends too" : " · weekdays"}</summary>
        <form action={saveSchedule} className="sched">
          <label className="opt"><input type="radio" name="mode" value="set" defaultChecked={sched.mode !== "calendar"} /><span><b>At set times</b><small>Same time every day.</small></span></label>
          <label className="opt"><input type="radio" name="mode" value="calendar" defaultChecked={sched.mode === "calendar"} /><span><b>Fit my calendar</b><small>About 45 minutes before your first meeting, between 6 and 9 AM. On days with no meetings, at your morning time.</small></span></label>
          <div className="row"><label>Morning brief <input type="time" name="morning" defaultValue={sched.morning} /></label></div>
          <div className="row"><label><input type="checkbox" name="evening_on" defaultChecked={!!sched.evening} /> Evening wrap-up at</label> <input type="time" name="evening" defaultValue={sched.evening ?? "17:30"} aria-label="Evening brief time" /></div>
          <div className="row"><label><input type="checkbox" name="weekends" defaultChecked={sched.weekends} /> Weekends too</label></div>
          <p className="fine">I check in hourly, so a brief lands up to an hour before the time you pick, never after. Coming back from Focus or Offline always gets you a welcome-back brief.</p>
          <button className="primary" type="submit">Save schedule</button>
        </form>
      </details>

      <details className="brief" style={{ marginTop: 10 }}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Inbox</span>{cleanMode === "off" ? "I leave your inbox alone" : cleanMode === "suggest" ? "I suggest what to archive" : "I suggest, then archive senders you've approved"}</summary>
        <form action={saveCleanupMode} className="sched">
          <label className="opt"><input type="radio" name="mode" value="earn" defaultChecked={cleanMode === "earn"} /><span><b>Suggest, then earn it</b><small>I list newsletters, receipts and notices I&apos;d archive. Once you&apos;ve archived {TRUST_AFTER} from a sender and never kept one, I archive that sender on my own.</small></span></label>
          <label className="opt"><input type="radio" name="mode" value="suggest" defaultChecked={cleanMode === "suggest"} /><span><b>Only suggest</b><small>I never move anything unless you tap Archive.</small></span></label>
          <label className="opt"><input type="radio" name="mode" value="off" defaultChecked={cleanMode === "off"} /><span><b>Off</b><small>Leave my inbox as it is.</small></span></label>
          <p className="fine">Archiving only takes mail out of the inbox and labels it Brief Me/Cleared. Nothing is deleted or marked read, and every move has an Undo in your brief.{gmail ? <> <a href={clearedSearchUrl(null)} target="_blank" rel="noreferrer">See everything I cleared</a>.</> : null}</p>
          {gmail && gmail.accounts.some((a) => !a.canArchive) ? (
            <p className="fine">To archive in {gmail.accounts.filter((a) => !a.canArchive).map((a) => a.email ?? "Gmail").join(", ")}, reconnect it once. Google will ask for permission to manage (not delete) mail, and to read (not change) your calendar so your welcome-back brief can say where you were. <a className="btn" href="/api/google/connect?add=1">Reconnect Gmail</a></p>
          ) : gmail && gmail.accounts.some((a) => !a.canCalendar) ? (
            <p className="fine">So your welcome-back brief can say where you were and what meetings you had, reconnect once to let me read (not change) your calendar. <a className="btn" href="/api/google/connect?add=1">Reconnect Google</a></p>
          ) : null}
          <button className="primary" type="submit">Save</button>
        </form>
      </details>

      <details className="brief" style={{ marginTop: 10 }} open={!!alert}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Alerts</span>{devices ? `On for ${devices} ${devices === 1 ? "device" : "devices"}` : "Buzz my phone when something can't wait"}</summary>
        {devices === null ? <p>One database update is still needed before alerts can be saved.</p> : null}
        <Alerts vapidKey={vapidKey} />
        {devices ? (
          <form action={testAlert} style={{ paddingBottom: 14 }}>
            <button type="submit">{alert === "sent" ? "Sent. Check your phone" : alert === "failed" ? "Didn't go through. Try again" : "Send a test alert"}</button>
          </form>
        ) : null}
      </details>

      <details className="brief" style={{ marginTop: 10 }} open={!!live}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Live</span>{gmail ? `Listening to ${gmail.accounts.map((a) => a.email ?? "Gmail").join(", ")} in real time` : "Hear about new mail the moment it lands"}</summary>
        <p>
          {gmail
            ? `Gmail is connected. New mail is sorted within seconds, and replies you save go straight into your Gmail drafts. Nothing is sent unless you confirm it.${gmail.watchExpires ? ` Watch renews daily (current one runs to ${new Date(gmail.watchExpires).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })}).` : ""}`
            : process.env.GOOGLE_CLIENT_ID
              ? "Connect Gmail once. Brief Me can read your mail, write drafts and archive noise (never delete). It only sends when you confirm."
              : "Waiting on the Google setup in Vercel (GOOGLE_CLIENT_ID). The hourly check-in keeps running meanwhile."}
        </p>
        {process.env.GOOGLE_CLIENT_ID ? <p style={{ paddingBottom: 14 }}>{gmail ? <a className="btn" href="/api/google/connect?add=1">Add another Gmail account</a> : <a className="btn primary" href="/api/google/connect">Connect Gmail</a>}</p> : null}
        <p className="fine" style={{ paddingBottom: 14 }}>Slack status: {slackSt === "ok" ? "✓ follows Focus, Offline and Vacation (status + Do Not Disturb)." : slackSt === "missing_scopes" ? "your Slack token is missing two permissions. In your Slack app, add the user scopes users.profile:write and dnd:write, reinstall the app, and paste the new token into SLACK_USER_TOKEN in Vercel." : "to have your Slack status and Do Not Disturb follow your modes, add a Slack user token (scopes users.profile:write, dnd:write) as SLACK_USER_TOKEN in Vercel."}</p>
        <p className="fine" style={{ paddingBottom: 14 }}>Slack: {process.env.SLACK_SIGNING_SECRET ? "listening for DMs and mentions." : "waiting on the Slack app setup (SLACK_SIGNING_SECRET)."}</p>
        {tools.map((t) => <p key={t.tool} className="fine" style={{ paddingBottom: 14 }}>{t.ok ? "✓ " : ""}{t.line}</p>)}
      </details>

      <details className="brief" style={{ marginTop: 10 }}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Claude</span>{hook?.last ? `Hearing Claude Code on your Mac (last ${new Date(hook.last).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})` : "Track your Claude work like a coworker"}</summary>
        <p>Each check-in reads your threads in this Claude project (including decisions waiting on you) and your cloud and Remote Control sessions. Claude Code on your Mac reports itself the moment it needs you, starts work or finishes.</p>
        {hook?.token ? (
          <>
            <p className="fine">{hook.last ? "To reconnect, or on another Mac," : "To connect Claude Code on your Mac,"} run this once in Terminal from the brief-me repo:</p>
            <p><code style={{ wordBreak: "break-all", userSelect: "all", fontSize: 12.5 }}>mac/claude-hooks.sh {hook.token}</code></p>
            <p className="fine" style={{ paddingBottom: 14 }}>Not reachable yet: regular claude.ai chats, Cowork, and threads in your other Claude projects. Claude doesn&apos;t offer a way to read those from outside.</p>
          </>
        ) : <p className="fine" style={{ paddingBottom: 14 }}>One database update is still needed (migration 0009).</p>}
      </details>

      <details className="brief" style={{ marginTop: 10 }}>
        <summary><span className="eyebrow" style={{ marginRight: 10 }}>Use me in Claude</span>Add Brief Me as a connector</summary>
        <p>In Claude, open Settings, Connectors, Add custom connector, and paste this URL. Then say &ldquo;triage&rdquo; or &ldquo;what needs me?&rdquo; in any chat.</p>
        <p><code style={{ wordBreak: "break-all", userSelect: "all", fontSize: 12.5 }}>{connectorUrl}</code></p>
      </details>

      <form action="/api/auth/signout" method="post" style={{ marginTop: 28, display: "flex", alignItems: "center", gap: 12 }}>
        <span className="fine" style={{ flex: 1 }}>Signed in as {me ?? "you"}</span>
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
