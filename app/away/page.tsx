import { Nav } from "../nav";
import { gradeEvent, reportMissed, setMode } from "../actions";
import { activeMode, getProfile, sql, USER_ID, type EventRow } from "@/lib/db";

export const dynamic = "force-dynamic";

const MODES = [
  { mode: "focus", label: "Focus", hint: "Heads down for 90 min", minutes: 90 },
  { mode: "away", label: "Away", hint: "Stepping out for 3 hours", minutes: 180 },
  { mode: "offline", label: "Offline", hint: "Done for the day", minutes: 0 },
  { mode: "vacation", label: "Vacation", hint: "Until I say I'm back", minutes: 0 },
];
const fmt = (d: Date) =>
  new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

export default async function Away() {
  const db = sql();
  const profile = await getProfile();
  const mode = activeMode(profile);
  const calls = await db<EventRow[]>`
    select * from events where user_id = ${USER_ID} and type in ('would_interrupt','notified','missed')
    order by created_at desc limit 40`;
  const [score] = await db<{ right: number; wrong: number; ungraded: number }[]>`
    select count(*) filter (where grade = 'right')::int as right,
           count(*) filter (where grade = 'wrong')::int as wrong,
           count(*) filter (where grade is null)::int as ungraded
    from events where user_id = ${USER_ID} and type in ('would_interrupt','notified','missed')`;
  const graded = score.right + score.wrong;
  const days = Math.floor((Date.now() - new Date(profile.shadow_started_at).getTime()) / 86_400_000);

  return (
    <main className="shell">
      <Nav on="away" profile={profile} />
      <h1>{mode ? "Brief Me is keeping watch" : "Go offline"}</h1>
      <p className="sub">
        {profile.shadow_mode
          ? `Shadow mode, day ${days + 1} of 14. Brief Me won't interrupt you yet. It shows what it would have interrupted you for, and you tell it whether it was right.`
          : "Brief Me interrupts you only for what can't wait, and briefs you on the rest when you're back."}
      </p>

      <div className="modes">
        {mode ? (
          <form action={setMode}>
            <input type="hidden" name="mode" value="" />
            <button className="primary" type="submit">I&apos;m back<small style={{ color: "inherit", opacity: 0.7 }}>End {mode}</small></button>
          </form>
        ) : (
          MODES.map((m) => (
            <form action={setMode} key={m.mode}>
              <input type="hidden" name="mode" value={m.mode} />
              <input type="hidden" name="minutes" value={m.minutes} />
              <button type="submit">{m.label}<small>{m.hint}</small></button>
            </form>
          ))
        )}
      </div>

      <div className="label">Interrupt calls</div>
      <div className="stats">
        <div><b>{graded ? Math.round((score.right / graded) * 100) + "%" : "–"}</b><span>you agreed</span></div>
        <div><b>{score.right}</b><span>right</span></div>
        <div><b>{score.wrong}</b><span>wrong or missed</span></div>
        <div><b>{score.ungraded}</b><span>to grade</span></div>
      </div>

      <div className="label">{profile.shadow_mode ? "Would have interrupted you" : "Interruptions"}</div>
      {calls.length ? (
        <ul className="rows">
          {calls.map((c) => (
            <li className="row" key={c.id}>
              <div className="main">
                <div className="t">{c.source_url ? <a href={c.source_url} target="_blank" rel="noreferrer">{c.summary}</a> : c.summary}</div>
                <div className="w">{[c.type === "missed" ? "You said it missed this" : c.reason, fmt(c.created_at)].filter(Boolean).join(" · ")}</div>
              </div>
              {c.type === "missed" ? null : c.grade ? (
                <span className="tag">{c.grade === "right" ? "Right call" : "Wrong call"}</span>
              ) : (
                <form action={gradeEvent} className="grade">
                  <input type="hidden" name="id" value={c.id} />
                  <button className="ok" name="grade" value="right" type="submit">Right</button>
                  <button className="no" name="grade" value="wrong" type="submit">Didn&apos;t need me</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No interrupt calls yet. They show up here after Brief Me&apos;s first check-in.</p>
      )}

      <div className="label">Did it miss something?</div>
      <form action={reportMissed} style={{ display: "flex", gap: 8 }}>
        <input type="text" name="summary" placeholder="e.g. Sam's contract email should have reached me" style={{ flex: 1 }} aria-label="What it missed" />
        <button type="submit">Report</button>
      </form>
      <p className="fine">Misses count against it and teach it what matters.</p>
    </main>
  );
}
