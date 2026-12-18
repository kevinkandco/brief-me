import Link from "next/link";
import { setMode } from "./actions";
import { GoButton } from "./gobutton";
import { focusPicks, smartDefault } from "@/lib/modes";
import { cookies } from "next/headers";
import { cache } from "react";
import { closeCallsToReview } from "@/lib/fyi";
import { CloseCallOffer } from "./brief/fyi";

/**
 * End of triage: what next. Reads the clock and the calendar like the mode picker, and leads with one
 * suggestion (usually focus on the top pick until your next call), with stepping away and the brief as the
 * alternatives. Nothing here starts new work for an agent.
 */
// Triage shows What next twice (after the last card and at the foot): read the calendar, picks and close calls once per request.
const defaultOnce = cache(() => smartDefault());
const picksOnce = cache((minutes: number) => focusPicks(minutes));
const marksOnce = cache(() => import("@/lib/nextfocus").then((n) => n.marked()).catch(() => []));
const closeOnce = cache(() => closeCallsToReview(null).catch(() => []));

const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export async function WhatNext({ rest = 0, prep = null }: { rest?: number; prep?: { id: string; title: string } | null } = {}) {
  const d = await defaultOnce();
  const minutes = Math.round((d.focus.until.getTime() - Date.now()) / 60000);
  // Marked for the next focus in triage (Paper Pb1U): that's what this focus starts on.
  const marks = d.mode === "focus" ? await marksOnce() : [];
  const mark = marks[0];
  const [top] = d.mode === "focus" && !mark ? await picksOnce(minutes) : [];
  const pick = mark ? { title: mark.title, key: `loop:${mark.id}`, source: mark.source, url: mark.url, rank: null as number | null } : top;
  const focusLead = d.mode === "focus";
  const skip = (await cookies()).get("bm_cc_skip");
  const close = skip ? [] : await closeOnce();
  return (
    <div className="wn">
      <CloseCallOffer n={close.length} />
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
          <div className="wn-when">Focus · {lc(d.focus.label)}</div>
          <div className="wn-title">{pick ? pick.title : "Pick one thing and go"}</div>
          <p className="wn-why">{[mark ? (marks.length > 1 ? `You marked it in triage, with ${marks.length - 1} more after it` : "You marked it in triage") : pick?.rank ? `#${pick.rank} in Where to focus` : null, `${minutes} quiet minutes${d.focus.reason.startsWith("A solid") ? "" : `, then ${d.focus.reason}`}`].filter(Boolean).join(" · ")}</p>
          <GoButton className="wn-go">Start focus</GoButton>
        </form>
      ) : (
        <form action={setMode} className="wn-card">
          <input type="hidden" name="mode" value="away" />
          {d.away.until ? <input type="hidden" name="until_iso" value={d.away.until.toISOString()} /> : null}
          <div className="wn-when">Away · {lc(d.away.label)}</div>
          <div className="wn-title">Step away</div>
          <p className="wn-why">{d.away.reason}</p>
          <GoButton className="wn-go">Step away</GoButton>
        </form>
      )}
      <div className="wn-alts">
        {prep ? <Link href={`/triage?item=${prep.id}`} className="wn-alt">Get ready: {prep.title.replace(/^(prep|prepare)( for)?:?\s*/i, "")}</Link> : null}
        {rest > 0 ? <Link href="/triage?one" className="wn-alt">Keep going with the other {rest}</Link> : null}
        {focusLead ? (
          <form action={setMode}>
            <input type="hidden" name="mode" value="away" />
            {d.away.until ? <input type="hidden" name="until_iso" value={d.away.until.toISOString()} /> : null}
            <button type="submit" className="wn-alt">Step away {lc(d.away.label)}</button>
          </form>
        ) : (
          <Link href="/away" className="wn-alt">Focus instead</Link>
        )}
        <Link href="/brief" className="wn-alt">Back to the brief</Link>
      </div>
    </div>
  );
}
