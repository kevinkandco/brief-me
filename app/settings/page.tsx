import { remember } from "@/lib/memo";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { readSession, SESSION_COOKIE } from "@/lib/session";
import { Nav } from "../nav";
import { editLesson, forget, saveCleanupMode, saveFocusSettings, saveLater, savePipeline, saveProfile, savePrepLead, saveSchedule, teach, testAlert } from "../actions";
import { pipeline } from "@/lib/pipeline";
import { laterDefaults } from "@/lib/later";
import { focusPrefs } from "@/lib/nextfocus";
import { clearedSearchUrl } from "@/lib/gmail";
import { subscriptionCount, vapidPublicKey } from "@/lib/notify";
import { Alerts } from "../alerts";
import { getProfile, sql } from "@/lib/db";
import { getLessons } from "@/lib/triage";
import { gmailConnected } from "@/lib/gmail";
import { toolStatus, TOOL_NAME } from "@/lib/comments";
import { slackStatusCheck } from "@/lib/slackstatus";
import { WhoMatters } from "./know";
import { getMusic, spotifyReady } from "@/lib/spotify";
import { MusicSettings } from "./music";
import { CalendarsRow } from "./calendars";
import { calendars as loadCalendars } from "@/lib/calprefs";
import { getPlaces } from "@/lib/places";
import { PlacesRow } from "./places";

// Live token checks against Notion, GitHub, Slack and the rest: good for five minutes, so Settings opens fast.
const toolsOnce = remember(5 * 60_000, () => toolStatus());
const slackOnce = remember(5 * 60_000, () => slackStatusCheck());

export const dynamic = "force-dynamic";

/** Lessons grouped by what they do, in the order a person thinks about them. */
const GROUPS: { title: string; kinds: string[] }[] = [
  { title: "Always tell me", kinds: ["matters", "interrupt"] },
  { title: "Can wait", kinds: ["dont_interrupt"] },
  { title: "Keep out", kinds: ["noise"] },
  { title: "How I write", kinds: ["voice"] },
  { title: "How I work", kinds: [] },
];
const groupOf = (kind: string) => GROUPS.find((g) => g.kinds.includes(kind)) ?? GROUPS[GROUPS.length - 1];

/** First line or first sentence as the headline; the rest shows when the rule is opened. */
function splitRule(rule: string): [string, string] {
  const text = rule.trim();
  const nl = text.indexOf("\n");
  const dot = text.search(/[.!?]\s/);
  const cut = [nl, dot >= 0 ? dot + 1 : -1].filter((i) => i > 0).sort((a, b) => a - b)[0];
  if (!cut || cut >= text.length - 1) return [text, ""];
  return [text.slice(0, cut).trim(), text.slice(cut).trim()];
}

const PT = "America/Los_Angeles";
const day = (d: Date | string | number) => new Date(d).toLocaleDateString("en-US", { timeZone: PT, month: "short", day: "numeric" });
const time = (d: Date | string | number) => new Date(d).toLocaleString("en-US", { timeZone: PT, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Chevron() {
  return (
    <svg className="chev" width="7" height="12" viewBox="0 0 7 12" fill="none" aria-hidden="true">
      <path d="M1 1l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Row({ label, value, warn, open, id, children }: { label: string; value: ReactNode; warn?: boolean; open?: boolean; id?: string; children: ReactNode }) {
  return (
    <details className="set" open={open} id={id}>
      <summary>
        <span className="set-l">{label}</span>
        <span className="set-v">{warn ? <i className="dot warn" aria-label="Needs you" /> : null}{value}</span>
        <Chevron />
      </summary>
      <div className="set-body">{children}</div>
    </details>
  );
}

type Conn = { name: string; line: string; state: "ok" | "warn" | "off"; action?: ReactNode; more?: ReactNode };

export default async function Settings({ searchParams }: { searchParams: Promise<{ alert?: string; live?: string; music?: string; cal?: string; claude?: string }> }) {
  const sp = await searchParams;
  const { alert, live } = sp;
  const music = await getMusic().catch(() => null);
  const places = await getPlaces().catch(() => ({ projects: [], seen: null }));
  const [gmail, tools, slackSt, cals] = await Promise.all([gmailConnected().catch(() => null), toolsOnce().catch(() => []), slackOnce().catch(() => "no_token" as const), loadCalendars().catch(() => ({ cals: [], needsList: [], targets: [] }))]);
  const profile = await getProfile();
  const sorting = await pipeline().catch(() => "agent" as const);
  const prepLead = profile.prep_lead_min === undefined ? 10 : profile.prep_lead_min;
  const [devices, vapidKey] = await Promise.all([subscriptionCount(), vapidPublicKey()]);
  const lessons = (await getLessons()).filter((l) => l.source !== "knowledge");
  const [hook] = await sql()<{ token: string | null; last: Date | null; n: number }[]>`
    select (select value from app_secrets where key = 'claude_hook_token') as token,
           max(last_seen_at) as last, count(*)::int as n from loops where dedupe_key like 'claude-local:%'`.catch(() => [{ token: null, last: null, n: 0 }]);
  const cleanMode = (profile as { inbox_cleanup?: string }).inbox_cleanup ?? "earn";
  const sched = profile.brief_schedule ?? { mode: "set", morning: "06:45", evening: null, weekends: false };
  const t12 = (h: string) => { const [a, b] = h.split(":").map(Number); return `${a % 12 || 12}${b ? `:${String(b).padStart(2, "0")}` : ""} ${a < 12 ? "AM" : "PM"}`; };
  const me = readSession((await cookies()).get(SESSION_COOKIE)?.value)?.e;
  const host = process.env.PUBLIC_BASE_URL || "https://brief-me-beige.vercel.app";
  const connectorUrl = `${host}/k/${process.env.BRIEFME_KEY ?? ""}/mcp`;

  // Rules, grouped.
  const fresh = Date.now() - 48 * 3600e3;
  const groups = GROUPS.map((g) => ({ ...g, items: lessons.filter((l) => groupOf(l.kind) === g) })).filter((g) => g.items.length);

  // Settings values, one short phrase each.
  const later = laterDefaults(profile.later_defaults);
  const fp = focusPrefs(profile.focus_prefs);
  const schedValue = `${sched.weekends ? "Every day" : "Weekdays"}, ${sched.mode === "calendar" ? "before meetings" : t12(sched.morning)}${sched.evening ? ` + ${t12(sched.evening)}` : ""}`;
  const cleanLabel = cleanMode === "off" ? "Off" : cleanMode === "suggest" ? "Only list" : "Clean up by type";
  const needsArchive = gmail ? gmail.accounts.filter((a) => !a.canArchive) : [];
  const needsCalendar = gmail ? gmail.accounts.filter((a) => !a.canCalendar) : [];
  const needsBlock = gmail ? gmail.accounts.filter((a) => a.canCalendar && !a.canBlock) : [];
  const names = (xs: { email: string | null }[]) => xs.map((a) => a.email ?? "Gmail").join(", ");
  const reconnect = <a className="btn sm" href="/api/google/connect?add=1">Reconnect</a>;

  const conns: Conn[] = [
    gmail
      ? {
          name: "Gmail",
          state: "ok",
          line: `${gmail.accounts.length === 1 ? names(gmail.accounts) : `${gmail.accounts.length} accounts`}, sorted within seconds. Drafts go to Gmail; nothing sends unless you confirm.`,
          more: (
            <>
              {gmail.accounts.length > 1 ? <>{names(gmail.accounts)}. </> : null}
              {gmail.watchExpires ? <>Watch renews daily (current one runs to {day(gmail.watchExpires)}). </> : null}
              {process.env.GOOGLE_CLIENT_ID ? <a href="/api/google/connect?add=1">Add or reconnect an account</a> : null}
            </>
          ),
        }
      : {
          name: "Gmail",
          state: "off",
          line: process.env.GOOGLE_CLIENT_ID ? "Read mail, write drafts, archive noise (never delete). Sends only when you confirm." : "Waiting on the Google setup in Vercel (GOOGLE_CLIENT_ID).",
          action: process.env.GOOGLE_CLIENT_ID ? <a className="btn sm primary" href="/api/google/connect">Connect</a> : undefined,
        },
    ...(gmail
      ? [needsCalendar.length
          ? { name: "Calendar", state: "warn" as const, line: `Reconnect ${names(needsCalendar)} once so your welcome-back brief can say where you were. Read only.`, action: reconnect }
          : needsBlock.length
            ? { name: "Calendar", state: "warn" as const, line: `Reconnect ${names(needsBlock)} (pick that account on Google) so Block it can put busy time on that calendar too.`, action: reconnect }
            : { name: "Calendar", state: "ok" as const, line: "Reads the calendars you pick under Calendars; Block it puts busy time on the ones you choose." }]
      : []),
    process.env.SLACK_SIGNING_SECRET
      ? { name: "Slack", state: "ok", line: "Listening for DMs and mentions." }
      : { name: "Slack", state: "off", line: "Waiting on the Slack app setup (SLACK_SIGNING_SECRET)." },
    slackSt === "ok"
      ? { name: "Slack status", state: "ok", line: "Follows Focus, Offline and Vacation, with Do Not Disturb." }
      : slackSt === "missing_scopes"
        ? { name: "Slack status", state: "warn", line: "Your Slack token is missing two permissions.", more: "In your Slack app, add the user scopes users.profile:write and dnd:write, reinstall the app, and paste the new token into SLACK_USER_TOKEN in Vercel." }
        : { name: "Slack status", state: "off", line: "Off. Your Slack status can follow your modes.", more: "Add a Slack user token (scopes users.profile:write, dnd:write) as SLACK_USER_TOKEN in Vercel." },
    {
      name: "Claude",
      state: hook?.last ? "ok" : hook?.token ? "off" : "warn",
      line: hook?.last ? `Hearing Claude Code on your Mac. Last heard ${time(hook.last)}.` : "Reading your threads in this Claude project and your cloud sessions.",
      more: hook?.token ? (
        <>
          Each check-in reads your threads in this Claude project (including decisions waiting on you) and your cloud and Remote Control sessions. Claude Code on your Mac reports itself the moment it needs you, starts work or finishes. {hook.last ? "To reconnect, or on another Mac," : "To connect Claude Code on your Mac,"} run this once in Terminal from the brief-me repo:
          <code className="copy">mac/claude-hooks.sh {hook.token}</code>
          Not reachable yet: regular claude.ai chats, Cowork, and threads in your other Claude projects. Claude doesn&apos;t offer a way to read those from outside.
        </>
      ) : "One database update is still needed (migration 0009).",
    },
    ...tools.map((t): Conn => {
      const name = TOOL_NAME[t.tool];
      const line = t.line.startsWith(`${name}: `) ? t.line.slice(name.length + 2) : t.line;
      const off = !t.ok && /not connected/i.test(line);
      return { name, state: t.ok ? "ok" : off ? "off" : "warn", line: line.charAt(0).toUpperCase() + line.slice(1) };
    }),
  ];
  const connWarn = conns.some((c) => c.state === "warn");
  const onNames = conns.filter((c) => c.state === "ok").map((c) => c.name);
  const connValue = onNames.length > 3 ? `${onNames.slice(0, 3).join(", ")} +${onNames.length - 3}` : onNames.join(", ") || "Nothing yet";

  return (
    <main className="shell know">
      <Nav on="settings" profile={profile} />
      <div className="know-cols">
        <section className="know-main" aria-label="What I know">
          <div className="eyebrow">What I know</div>
          <h1 className="know-h1">Who and what matters</h1>
          <p className="sub">I judge everything that comes in against this. Tap a name to change it.</p>

          <WhoMatters />

          <div className="rules-h">
            <span className="eyebrow">Workflows</span>
          </div>
          <p className="sub sm">How you answer the things that keep coming in. I use these to write your replies. <a href="/workflows">See your workflows</a></p>

          <div className="rules-h" id="rules">
            <span className="eyebrow">Rules</span><span className="n">{lessons.length}</span>
          </div>
          <p className="sub sm">I read these before every check-in.{lessons.length ? " Tap one to see all of it, change it or forget it." : " Mark something not important, grade a call, or type a rule below."}</p>

          <form action={teach} className="teach">
            <input type="text" name="rule" placeholder="Teach me something new…" aria-label="New rule" autoComplete="off" />
            <button type="submit">Teach</button>
          </form>

          {groups.length ? (
            groups.map((g) => (
              <div className="rgroup" key={g.title}>
                <div className="rgroup-h"><span className="eyebrow">{g.title}</span><span className="n">{g.items.length}</span></div>
                {g.items.map((l) => {
                  const [head, rest] = splitRule(l.rule);
                  const isNew = new Date(l.created_at).getTime() > fresh;
                  return (
                    <details className="rule" key={l.id}>
                      <summary>
                        <span className="rule-t">{head}</span>
                        {isNew ? <span className="new">New</span> : null}
                      </summary>
                      <div className="rule-body">
                        {rest ? <p className="rule-rest">{rest}</p> : null}
                        <div className="rule-acts">
                          <span className="fine">Learned {day(l.created_at)}{l.source && l.source !== "user" ? ` from ${l.source === "triage" ? "your triage" : l.source}` : ""}</span>
                          <details className="rule-edit">
                            <summary>Edit</summary>
                            <form action={editLesson}>
                              <input type="hidden" name="id" value={l.id} />
                              <textarea name="rule" defaultValue={l.rule} aria-label="Edit rule" rows={4} />
                              <button className="primary" type="submit">Save</button>
                            </form>
                          </details>
                          <form action={forget}>
                            <input type="hidden" name="id" value={l.id} />
                            <button type="submit" className="link" aria-label={`Forget: ${head}`}>Forget</button>
                          </form>
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            ))
          ) : (
            <p className="empty" style={{ marginTop: 22 }}>Nothing yet. Triage a few items and I&apos;ll start learning.</p>
          )}
        </section>

        <aside className="know-side" aria-label="Settings">
          <div className="sgroup">
            <div className="eyebrow">Your brief to me</div>
            <div className="sets">
              <Row label="Anything else, in your words" value="Edit">
                <form action={saveProfile}>
                  <textarea name="judgment_md" defaultValue={profile.judgment_md} aria-label="Judgment profile" />
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>
            </div>
          </div>

          <div className="sgroup">
            <div className="eyebrow">Settings</div>
            <div className="sets">
              <Row label="Brief" value={schedValue}>
                <form action={saveSchedule} className="sched">
                  <label className="opt"><input type="radio" name="mode" value="set" defaultChecked={sched.mode !== "calendar"} /><span><b>At set times</b><small>Same time every day.</small></span></label>
                  <label className="opt"><input type="radio" name="mode" value="calendar" defaultChecked={sched.mode === "calendar"} /><span><b>Fit my calendar</b><small>About 45 minutes before your first meeting, between 6 and 9 AM. On days with no meetings, at your morning time.</small></span></label>
                  <div className="row"><label>Morning brief <input type="time" name="morning" defaultValue={sched.morning} /></label></div>
                  <div className="row"><label><input type="checkbox" name="evening_on" defaultChecked={!!sched.evening} /> Evening wrap-up at</label> <input type="time" name="evening" defaultValue={sched.evening ?? "17:30"} aria-label="Evening brief time" /></div>
                  <div className="row"><label><input type="checkbox" name="weekends" defaultChecked={sched.weekends} /> Weekends too</label></div>
                  <p className="fine">I check in hourly, so a brief lands up to an hour before the time you pick, never after. Coming back from Focus or Offline always gets you a welcome-back brief.</p>
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              <Row label="Later" value={`Tomorrow ${t12(later.morning)}`} id="later">
                <form action={saveLater} className="sched">
                  <p className="fine">What each Later choice means when you push something back in triage.</p>
                  <div className="row"><label>Later today, in <input type="number" name="later_hours" defaultValue={later.later_hours} min={1} max={12} style={{ width: 64 }} /> hours</label></div>
                  <div className="row"><label>This evening at <input type="time" name="evening" defaultValue={later.evening} /></label></div>
                  <div className="row"><label>Tomorrow, and &ldquo;in N days&rdquo;, at <input type="time" name="morning" defaultValue={later.morning} /></label></div>
                  <div className="row"><label>This weekend, Saturday at <input type="time" name="weekend" defaultValue={later.weekend} /></label></div>
                  <div className="row"><label>Next week, Monday at <input type="time" name="next_week" defaultValue={later.next_week} /></label></div>
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              <Row label="Focus" value={fp.order === "first" ? "Marked things go first" : "Marked things after your picks"} id="focus">
                <form action={saveFocusSettings} className="sched">
                  <p className="fine">What Next focus (F) in triage does with what you mark.</p>
                  <div className="row"><label>Next focus is <select name="next" defaultValue={fp.next}>
                    <option value="any">The next focus on my calendar, or one I start</option>
                    <option value="calendar">Only focus blocks on my calendar</option>
                  </select></label></div>
                  <div className="row"><label>In that focus they go <select name="order" defaultValue={fp.order}>
                    <option value="first">Up first, before my picks</option>
                    <option value="after">After my picks</option>
                  </select></label></div>
                  <div className="row"><label>If no focus is planned <select name="none" defaultValue={fp.none}>
                    <option value="suggest">Suggest a block on home</option>
                    <option value="wait">Wait for my next focus</option>
                  </select></label></div>
                  <div className="row"><label>Not done when it ends <select name="carry" defaultValue={fp.carry}>
                    <option value="next">Up first in the next one</option>
                    <option value="triage">Back to triage</option>
                  </select></label></div>
                  <div className="row"><label><input type="checkbox" name="task_tool" defaultChecked={fp.task_tool} /> Also add them to today in my task list</label></div>
                  <p className="fine">If something rolls over twice without getting done, it goes back to triage and I ask if it still matters.</p>
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              {spotifyReady() ? (
                <Row label="Music in modes" value={music ? (music.focus ? music.focus.name : "Off") : "Not connected"} id="music" open={!!sp.music}>
                  {music ? (
                    <MusicSettings focus={music.focus ?? null} away={music.away ?? null} reading={music.reading ?? null} triage={music.triage ?? null} recent={music.recent ?? []} auto={!!music.auto} />
                  ) : (
                    <>
                      <p className="fine">Optional. Pick a playlist or album that starts when Focus starts and pauses when it ends. Needs Spotify Premium.</p>
                      <a className="btn primary" href="/api/spotify/connect">Connect Spotify</a>
                    </>
                  )}
                </Row>
              ) : null}

              <Row label="Alerts" value={devices ? `On, ${devices} ${devices === 1 ? "device" : "devices"}` : "Off"} open={!!alert}>
                <p className="fine">I buzz your phone only when something can&apos;t wait.</p>
                {devices === null ? <p className="fine">One database update is still needed before alerts can be saved.</p> : null}
                <Alerts vapidKey={vapidKey} />
                {devices ? (
                  <form action={testAlert}>
                    <button type="submit">{alert === "sent" ? "Sent. Check your phone" : alert === "failed" ? "Didn't go through. Try again" : "Send a test alert"}</button>
                  </form>
                ) : null}
                <form action={saveProfile} className="sched">
                  <div className="row"><label><input type="checkbox" name="shadow_mode" defaultChecked={profile.shadow_mode} /> Shadow mode: log what I would have sent, but don&apos;t buzz</label></div>
                  <div className="row"><label>At most one alert every <input type="number" name="cooldown_minutes" defaultValue={profile.cooldown_minutes} min={5} style={{ width: 72 }} /> minutes</label></div>
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              <CalendarsRow cals={cals.cals} needsList={cals.needsList} targets={cals.targets} open={!!sp.cal} />

              <PlacesRow places={places} open={!!sp.claude} />

              <Row label="Sorting" value={sorting === "code" ? "In code, Claude judges what's new" : sorting === "shadow" ? "Testing the code path" : "Claude check-in"} id="sorting">
                <form action={savePipeline} className="sched">
                  <label className="opt"><input type="radio" name="pipeline" value="agent" defaultChecked={sorting === "agent"} /><span><b>Claude check-in</b><small>A full Claude session reads and judges everything a few times a day and when new mail needs it. The most expensive way.</small></span></label>
                  <label className="opt"><input type="radio" name="pipeline" value="shadow" defaultChecked={sorting === "shadow"} /><span><b>Test the code path</b><small>Same as above, and the code path judges the same items next to it without changing anything, so the two can be compared.</small></span></label>
                  <label className="opt"><input type="radio" name="pipeline" value="code" defaultChecked={sorting === "code"} /><span><b>In code</b><small>Mail and calendar are sorted in code and by small models, Sonnet judges what matters every few minutes, and the Claude check-in only reads your other apps a few times a day.</small></span></label>
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              <Row label="Meeting prep" value={prepLead == null ? "Off" : `Switch ${prepLead} min before`} id="prep">
                <p className="fine">Before each meeting with other people, I put together a prep from your mail, chat, docs and past meeting notes. In Focus, I can switch you to it before the call.</p>
                <form action={savePrepLead} className="sched">
                  <div className="row"><label><input type="checkbox" name="prep_on" defaultChecked={prepLead != null} /> Switch Focus to prep <input type="number" name="prep_lead" defaultValue={prepLead ?? 10} min={2} max={30} style={{ width: 64 }} /> minutes before a call with prep</label></div>
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              <Row label="Inbox cleanup" value={cleanLabel} warn={cleanMode !== "off" && needsArchive.length > 0} id="inbox">
                <form action={saveCleanupMode} className="sched">
                  <label className="opt"><input type="radio" name="mode" value="earn" defaultChecked={cleanMode === "earn"} /><span><b>Clean up by type</b><small>I archive the kinds of bulk mail you turn on (newsletters, notices, receipts, promos), except senders you always keep. Set both at the end of your brief.</small></span></label>
                  <label className="opt"><input type="radio" name="mode" value="suggest" defaultChecked={cleanMode === "suggest"} /><span><b>Only list</b><small>I show what I&apos;d clear, and never move anything.</small></span></label>
                  <label className="opt"><input type="radio" name="mode" value="off" defaultChecked={cleanMode === "off"} /><span><b>Off</b><small>Leave my inbox as it is.</small></span></label>
                  <p className="fine">Archiving only takes mail out of the inbox and labels it Brief Me/Cleared. Nothing is deleted or marked read, and every move has an Undo in your brief.{gmail ? <> <a href={clearedSearchUrl(null)} target="_blank" rel="noreferrer">See everything I cleared</a>.</> : null}</p>
                  {needsArchive.length ? (
                    <div className="needs"><i className="dot warn" /><span>To archive in {names(needsArchive)}, reconnect it once. Google will ask to manage (not delete) mail, and to read (not change) your calendar.</span>{reconnect}</div>
                  ) : null}
                  <button className="primary" type="submit">Save</button>
                </form>
              </Row>

              <Row label="Connected" value={connValue} warn={connWarn} open={!!live} id="connected">
                <ul className="conns">
                  {conns.map((c) => (
                    <li key={c.name}>
                      <i className={`dot ${c.state}`} aria-label={c.state === "ok" ? "Working" : c.state === "warn" ? "Needs you" : "Not set up"} />
                      <div className="conn-m">
                        <b>{c.name}</b>
                        <span>{c.line}</span>
                        {c.more ? <details className="conn-more"><summary>Details</summary><div className="fine">{c.more}</div></details> : null}
                      </div>
                      {c.action ?? null}
                    </li>
                  ))}
                </ul>
              </Row>

              <Row label="Use in Claude" value="Connector link">
                <p className="fine">In Claude, open Settings, Connectors, Add custom connector, and paste this URL. Then say &ldquo;triage&rdquo; or &ldquo;what needs me?&rdquo; in any chat.</p>
                <code className="copy">{connectorUrl}</code>
              </Row>
            </div>
          </div>

          <form action="/api/auth/signout" method="post" className="acct">
            <span className="fine">Signed in as {me ?? "you"}</span>
            <button type="submit" className="link">Sign out</button>
          </form>
        </aside>
      </div>
    </main>
  );
}
