import { redirect } from "next/navigation";
import { setMode } from "../actions";
import { Scene } from "../scene";
import { focusDone } from "@/lib/goalweek";
import { ordinal, verbOf } from "@/lib/goalline";
import { Finished } from "./finished";
import "./done.css";

export const dynamic = "force-dynamic";

/** Focus done, when it went to a goal (goals design, screen 6): what you did, what's next, and one way on. No score, no streak. */
export default async function FocusDone({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const { s } = await searchParams;
  const d = s ? await focusDone(s) : null;
  if (!d) redirect("/brief?back");
  const v = verbOf(d.goal.name);
  const on = d.now && !d.now.done ? d.now : d.next ?? d.now;
  const times = d.sat > 1 ? `, and the ${ordinal(d.sat)} time you\u2019ve ${v ? `sat down to ${v.now}` : "sat down to this"}` : "";
  return (
    <main className="guard m-focus fdn">
      <Scene mode="focus" />
      <div className="g-veil" />
      <div className="g-in">
        <p className="ft-label">Focus done</p>
        <h1 className="fdn-h">{v ? `You ${v.past} today` : `You worked on ${d.goal.name}`}</h1>
        <p className="fdn-s">{d.min} minutes{times}</p>
        <ul className="fdn-l">
          {d.now ? <Finished now={d.now} /> : null}
          {d.next ? <li><i className="fdn-c" aria-hidden /><span className="t">Next: {d.next.title.charAt(0).toLowerCase() + d.next.title.slice(1)}</span><span className="m">I&apos;ll bring it back tomorrow</span></li> : null}
        </ul>
        <div className="fdn-b">
          <a href="/brief?back" className="fdn-go">Done</a>
          {on ? (
            <form action={setMode}>
              <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value={d.keep} />
              <input type="hidden" name="work_title" value={on.title} /><input type="hidden" name="work_key" value={on.key ?? ""} />
              <button type="submit">Keep going</button>
            </form>
          ) : null}
        </div>
      </div>
    </main>
  );
}
