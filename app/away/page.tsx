import { BackButton } from "../back";
import { Nav } from "../nav";
import { reportMissed, setMode } from "../actions";
import { activeMode, getProfile } from "@/lib/db";
import { learningStats } from "@/lib/triage";
import { slackStatusReady } from "@/lib/slackstatus";

export const dynamic = "force-dynamic";

const MODES = [
  { mode: "focus", label: "Focus", icon: "◎" },
  { mode: "away", label: "Away", icon: "☾" },
  { mode: "offline", label: "Offline", icon: "◌" },
  { mode: "vacation", label: "Vacation", icon: "✈" },
];
const DURATIONS: [number, string][] = [[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 hour"], [90, "1.5 hours"], [120, "2 hours"], [0, "Until I stop"]];
const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);

export default async function Away() {
  const profile = await getProfile();
  const mode = activeMode(profile);
  const slackReady = slackStatusReady();
  const s = await learningStats();
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const tomorrow = day(1);
  const dow = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" })).getDay();
  const nextMonday = day(((8 - dow) % 7) || 7);

  return (
    <main className="shell">
      <Nav on="away" profile={profile} />
      <div className="eyebrow">{mode ? "Keeping watch" : "Go offline"}</div>
      <h1>{mode ? "You're covered. Go." : "Step away. I'll keep watch."}</h1>
      <p className="sub">I&apos;ll only buzz your phone for what can&apos;t wait, and brief you on the rest when you&apos;re back.</p>

      {mode ? (
        <form action={setMode} className="modes"><input type="hidden" name="mode" value="" /><BackButton /></form>
      ) : (
        <form action={setMode} className="fm">
          <div className="fm-modes" role="radiogroup" aria-label="Mode">
            {MODES.map((m, i) => (
              <label key={m.mode}><input type="radio" name="mode" value={m.mode} defaultChecked={i === 0} /><span aria-hidden>{m.icon}</span>{m.label}</label>
            ))}
          </div>
          <div className="only-timed">
            <p className="fm-h">How long</p>
            <div className="fm-pills">
              {DURATIONS.map(([v, l]) => <label key={v}><input type="radio" name="minutes" value={v} defaultChecked={v === 60} /><span>{l}</span></label>)}
            </div>
          </div>
          <div className="only-off fm-when"><span>Back online at</span><input type="time" name="until_time" defaultValue="08:00" /></div>
          <div className="only-vac fm-when"><span>Back on</span><input type="date" name="until_date" min={tomorrow} defaultValue={nextMonday} /></div>
          <button type="submit" className="primary">Start</button>
          <p className="fm-note">I&apos;ll hold everything that can wait and brief you when you&apos;re back.{slackReady ? " Your Slack status and Do Not Disturb follow along." : ""}</p>
        </form>
      )}

      <div className="label">How well I know you</div>
      <div className="stats">
        <div className="stat"><b>{pct(s.interrupt_accuracy)}</b><span>interrupts you agreed with</span></div>
        <div className="stat"><b>{pct(s.surfaced_agreement)}</b><span>of what I surfaced mattered</span></div>
        <div className="stat"><b>{s.lessons}</b><span>things I&apos;ve learned</span></div>
      </div>

      <div className="label">Did I miss something?</div>
      <form action={reportMissed} style={{ display: "flex", gap: 8 }}>
        <input type="text" name="summary" placeholder="e.g. Sam's contract email should have reached me" style={{ flex: 1 }} aria-label="What I missed" />
        <button type="submit">Tell me</button>
      </form>
    </main>
  );
}
