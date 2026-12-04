import Link from "next/link";
import { caughtUp, setMode } from "./actions";

/** Where the flow goes after a brief or triage: focus, offline, or back to calm. */
export function NextSteps({ briefId, lead, calmLink }: { briefId?: string; lead?: React.ReactNode; calmLink?: boolean }) {
  return (
    <div className="nextsteps">
      {lead}
      <form action={setMode}><input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value="60" /><button type="submit">Focus for an hour</button></form>
      <form action={setMode}><input type="hidden" name="mode" value="offline" /><button type="submit">Go offline</button></form>
      {briefId ? (
        <form action={caughtUp}><input type="hidden" name="brief" value={briefId} /><button type="submit" className="ghost">✓ I&apos;m caught up</button></form>
      ) : calmLink ? <Link className="btn ghost" href="/">Back to calm</Link> : null}
    </div>
  );
}
