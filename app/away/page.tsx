import { BackButton } from "../back";
import { Nav } from "../nav";
import { reportMissed, setMode } from "../actions";
import { activeMode, getProfile } from "@/lib/db";
import { learningStats } from "@/lib/triage";
import { slackStatusReady } from "@/lib/slackstatus";
import { smallThings, smartDefault, suggestSmallOn } from "@/lib/modes";
import { ModePicker } from "./picker";

export const dynamic = "force-dynamic";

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
  const [d, small, things] = mode ? [null, true, []] : await Promise.all([smartDefault(), suggestSmallOn(), smallThings()]);
  const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Los_Angeles" }));
  const stamp = new Date().toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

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
        <ModePicker
          stamp={stamp}
          initial={d!.mode}
          focus={{ until: d!.focus.until.toISOString(), label: d!.focus.label, reason: d!.focus.reason }}
          away={{ until: d!.away.until ? d!.away.until.toISOString() : "", label: d!.away.label, reason: d!.away.reason }}
          tomorrow={tomorrow} nextMonday={nextMonday} suggestSmall={small} slackReady={slackReady}
          evening={hour >= 17 || hour < 6} smallN={things.length} smallEx={things[0]?.title ?? null}
        />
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
