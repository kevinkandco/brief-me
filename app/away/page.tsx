import { Nav } from "../nav";
import { reportMissed, setMode } from "../actions";
import { activeMode, getProfile } from "@/lib/db";
import { learningStats } from "@/lib/triage";

export const dynamic = "force-dynamic";

const MODES = [
  { mode: "focus", label: "Focus", hint: "Heads down, 90 min", minutes: 90 },
  { mode: "away", label: "Away", hint: "Stepping out, 3 hours", minutes: 180 },
  { mode: "offline", label: "Offline", hint: "Done for the day", minutes: 0 },
  { mode: "vacation", label: "Vacation", hint: "Until I'm back", minutes: 0 },
];
const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);

export default async function Away() {
  const profile = await getProfile();
  const mode = activeMode(profile);
  const s = await learningStats();

  return (
    <main className="shell">
      <Nav on="away" profile={profile} />
      <div className="eyebrow">{mode ? "Keeping watch" : "Go offline"}</div>
      <h1>{mode ? "You're covered. Go." : "Step away. I'll keep watch."}</h1>
      <p className="sub">I&apos;ll only buzz your phone for what can&apos;t wait, and brief you on the rest when you&apos;re back.</p>

      <div className="modes">
        {mode ? (
          <form action={setMode}>
            <input type="hidden" name="mode" value="" />
            <button className="primary" type="submit">I&apos;m back<small style={{ color: "inherit", opacity: 0.75 }}>End {mode} and brief me</small></button>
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
