import type { Resume } from "@/lib/leave";
import { pickUpHere, skipResume } from "./actions/leave";
import "./endfocus.css";

const t = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

/** Back after leaving mid-Focus (Paper Pa1E F): where you were, what Claude did meanwhile, your next step. */
export function ResumeCard({ r }: { r: Resume }) {
  const p = r.place;
  const c = p.claude;
  return (
    <section className="rs" aria-label="Where you were">
      <div>
        <div className="rs-eye">Focus · paused at {t(p.at)} · {r.left} min left</div>
        <h1>{p.title}</h1>
      </div>
      <div className="rs-were">
        <div className="rs-eye">Where you were</div>
        <p>{p.were ?? (c ? `You were working on this with ${c.where === "mac" ? "Claude Code on your Mac" : "Claude"}${c.label ? ` (${c.label})` : ""}.` : "You were in the middle of this when you left.")}</p>
        {r.claudeDone ? <p>Claude moved on it while you were out: {r.claudeDone.title}.{r.claudeUrl ? <> <a href={r.claudeUrl} target="_blank" rel="noreferrer">Open it ›</a></> : null}</p> : null}
      </div>
      {p.next ? <div className="rs-next"><span>Next for you</span><b>{p.next}</b></div> : null}
      <div className="rs-acts">
        <form action={pickUpHere}><input type="hidden" name="session" value={r.sessionId} /><button type="submit" className="rs-go">Pick up here</button></form>
        {r.claudeUrl ? <a className="rs-alt" href={r.claudeUrl} target="_blank" rel="noreferrer">Open the Claude {c?.where === "mac" ? "session" : "thread"}</a> : null}
        <form action={skipResume}><input type="hidden" name="session" value={r.sessionId} /><button type="submit" className="rs-skip">Brief</button></form>
      </div>
      <p className="rs-foot">{r.waiting ? `While you were out: ${r.waiting} ${r.waiting === 1 ? "thing waits" : "things wait"} in your brief.` : "While you were out: nothing new needs you."}</p>
    </section>
  );
}
