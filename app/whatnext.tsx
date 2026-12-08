import Link from "next/link";
import { setMode } from "./actions";
import { focusPicks, smartDefault } from "@/lib/modes";

/**
 * End of triage: what next. Reads the clock and the calendar like the mode picker, and leads with one
 * suggestion (usually focus on the top pick until your next call), with stepping away and the brief as the
 * alternatives. Nothing here starts new work for an agent.
 */
export async function WhatNext({ rest = 0, prep = null }: { rest?: number; prep?: { id: string; title: string } | null } = {}) {
  const d = await smartDefault();
  const minutes = Math.round((d.focus.until.getTime() - Date.now()) / 60000);
  const [pick] = d.mode === "focus" ? await focusPicks(minutes) : [];
  const focusLead = d.mode === "focus";
  return (
    <div className="wn">
      <div className="wn-label">What next</div>
      {focusLead ? (
        <form action={setMode} className="wn-card">
          <input type="hidden" name="mode" value="focus" />
          <input type="hidden" name="until_iso" value={d.focus.until.toISOString()} />
          {pick ? <>
            <input type="hidden" name="work_title" value={pick.title} />
            <input type="hidden" name="work_key" value={pick.key} />
            <input type="hidden" name="work_source" value={pick.source ?? ""} />
            <input type="hidden" name="work_url" value={pick.url ?? ""} />
          </> : null}
          <div className="wn-when">Focus {d.focus.label.toLowerCase()}</div>
          <div className="wn-title">{pick ? pick.title : "Pick one thing and go"}</div>
          <p className="wn-why">{[pick?.rank ? `#${pick.rank} in Where to focus.` : null, `${minutes} quiet minutes${d.focus.reason.startsWith("A solid") ? "" : `, then ${d.focus.reason}`}.`].filter(Boolean).join(" ")}</p>
          <button type="submit" className="primary">Start focus</button>
        </form>
      ) : (
        <form action={setMode} className="wn-card">
          <input type="hidden" name="mode" value="away" />
          {d.away.until ? <input type="hidden" name="until_iso" value={d.away.until.toISOString()} /> : null}
          <div className="wn-when">Away {d.away.label.toLowerCase()}</div>
          <div className="wn-title">Step away</div>
          <p className="wn-why">{d.away.reason}</p>
          <button type="submit" className="primary">Step away</button>
        </form>
      )}
      <div className="wn-alts">
        {prep ? <Link href={`/triage?item=${prep.id}`} className="wn-alt"><span aria-hidden>◷</span>Get ready: {prep.title.replace(/^(prep|prepare)( for)?:?\s*/i, "")}<small>next meeting</small></Link> : null}
        {rest > 0 ? <Link href="/triage?one" className="wn-alt"><span aria-hidden>›</span>Keep going with the other {rest}<small>triage</small></Link> : null}
        {focusLead ? (
          <form action={setMode}>
            <input type="hidden" name="mode" value="away" />
            {d.away.until ? <input type="hidden" name="until_iso" value={d.away.until.toISOString()} /> : null}
            <button type="submit" className="wn-alt"><span aria-hidden>☾</span>Step away<small>{d.away.label.toLowerCase()}</small></button>
          </form>
        ) : (
          <Link href="/away" className="wn-alt"><span aria-hidden>◉</span>Focus instead<small>choose</small></Link>
        )}
        <Link href="/brief" className="wn-alt"><span aria-hidden>‹</span>Back to the brief</Link>
      </div>
    </div>
  );
}
