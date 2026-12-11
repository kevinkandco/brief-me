import { BackButton } from "../back";
import { Nav } from "../nav";
import { reportMissed, setMode } from "../actions";
import { activeMode, getProfile } from "@/lib/db";
import { learningStats } from "@/lib/triage";
import { stepAwaySheet } from "../actions";
import { ModePicker } from "./picker";

export const dynamic = "force-dynamic";

const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);

export default async function Away({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const want = (await searchParams).mode;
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
        <ModePicker {...sheet!} initial={want === "focus" || want === "away" ? want : sheet!.initial} />
      )}

      {/* Trust stats stay quiet: one muted line, never a row of big cards. */}
      <p className="aw-know">
        How well I know you: <b>{pct(s.interrupt_accuracy)}</b> of interrupts you agreed with · <b>{pct(s.surfaced_agreement)}</b> of what I surfaced mattered · <b>{s.lessons}</b> {s.lessons === 1 ? "thing" : "things"} learned
      </p>

      <div className="label">Did I miss something?</div>
      <form action={reportMissed} style={{ display: "flex", gap: 8 }}>
        <input type="text" name="summary" placeholder="e.g. Sam's contract email should have reached me" style={{ flex: 1 }} aria-label="What I missed" />
        <button type="submit">Tell me</button>
      </form>
    </main>
  );
}
