import { BackButton } from "../back";
import { Nav } from "../nav";
import { reportMissed, setMode } from "../actions";
import { activeMode, getProfile } from "@/lib/db";
import { learningStats } from "@/lib/triage";
import { stepAwaySheet } from "../actions";
import { ModePicker } from "./picker";

export const dynamic = "force-dynamic";

const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);

export default async function Away() {
  const profile = await getProfile();
  const mode = activeMode(profile);
  const s = await learningStats();
  const sheet = mode ? null : await stepAwaySheet();

  return (
    <main className="shell">
      <Nav on="away" profile={profile} />
      {mode ? (
        <>
          <div className="eyebrow">Keeping watch</div>
          <h1>You&apos;re covered. Go.</h1>
          <p className="sub">Only what can&apos;t wait reaches you. Everything else waits for your brief.</p>
          <form action={setMode} className="modes"><input type="hidden" name="mode" value="" /><BackButton /></form>
        </>
      ) : (
        <ModePicker {...sheet!} />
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
