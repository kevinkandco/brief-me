import "./goals.css";
import { addGoalAction, decideGoalAction, letGoGoalAction, saveGoalAction } from "./actions";
import { activeGoals, goalsReady, listGoals, type Goal } from "@/lib/goals";

/**
 * Goals (Paper "Goals you work toward (Dec 10)", Pa16).
 * A: the brief proposes goals it pieced together from the user's tools; Yes, Edit or ✕ on each.
 * B: What I know > What I'm working toward: by when, how hard to push, what moving means, what's tied to it.
 */

const STATE: Record<string, string> = { ahead: "Ahead", on_track: "On track", behind: "Behind", quiet: "Gone quiet" };
const PUSH: Record<string, string> = { push: "Push", guard: "Guard", light: "Keep light" };
export const goalTone = (g: Pick<Goal, "state" | "push">) => (g.state === "behind" ? "behind" : g.state === "ahead" ? "ahead" : g.push === "light" ? "light" : "even");

function Check() {
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
function Cross() {
  return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}

function AddGoal() {
  return (
    <form action={addGoalAction} className="gl-add">
      <span aria-hidden="true">+</span>
      <input type="text" name="text" placeholder={"Missing one? Say it like you would to a friend. “Run a half marathon in April”"} autoComplete="off" aria-label="Add a goal" />
      <button type="submit" className="link">Add</button>
    </form>
  );
}

/** A, at the top of the brief while any proposal waits for a tap. Nothing shows once they're all answered. */
export async function GoalsProposal() {
  if (!(await goalsReady())) return null;
  const goals = await listGoals().catch(() => [] as Goal[]);
  const waiting = goals.filter((g) => g.status === "suggested");
  if (!waiting.length) return null;
  const decided = activeGoals(goals);
  const first = !decided.length;
  return (
    <section className="gl-prop" aria-label="Goals">
      <div className="b-label">{first ? "Before anything else" : "A goal I picked up"}</div>
      <h2 className="gl-h">{first ? "Here’s what I think you’re working toward." : waiting.length === 1 ? "Is this something you’re working toward?" : "Are these things you’re working toward?"}</h2>
      {first ? <p className="gl-sub">I pieced these together from your meetings, what you plan in your task tool, and where your hours and Claude sessions go. Say yes to the ones that are right. After that I&apos;ll tie your days to them myself.</p> : null}
      <div className="gl-list">
        {waiting.slice(0, 5).map((g) => (
          <form key={g.id} action={decideGoalAction} className="gl-row">
            <input type="hidden" name="id" value={g.id} />
            <i className="gl-sw open" aria-hidden="true" />
            <details className="gl-m">
              <summary><b>{g.name}</b>{g.by ? <code>by {g.by}</code> : null}<small>{g.evidence ?? ""}</small></summary>
              <span className="gl-edit">
                <input type="text" name="name" defaultValue={g.name} aria-label="Goal" />
                <input type="text" name="by" defaultValue={g.by ?? ""} placeholder="By when? (optional)" aria-label="By when" />
              </span>
            </details>
            <span className="gl-acts">
              <button type="submit" name="d" value="confirm" className="primary sm">Yes</button>
              <button type="submit" name="d" value="dismiss" className="sg-b no" aria-label={`${g.name} isn't a goal`}><Cross /></button>
            </span>
          </form>
        ))}
      </div>
      {first ? <AddGoal /> : null}
      <p className="gl-foot">{first ? "These live in What I know under “What I’m working toward.” You can also tell Claude “my goal is…” from anywhere. I won’t ask again unless one goes quiet or something new comes up." : "I only ask when I hear a new goal in your meetings or tools."}</p>
    </section>
  );
}

function GoalOpen({ g }: { g: Goal }) {
  return (
    <details className="gl-g" open={g.state === "behind" || undefined}>
      <summary>
        <i className={`gl-sw ${goalTone(g)}`} aria-hidden="true" />
        <b>{g.name}</b>
        <code>{g.by ?? "ongoing"}</code>
        <span className="gl-push">{PUSH[g.push]}</span>
        <em className={`gl-state ${goalTone(g)}`}>{g.state ? `${STATE[g.state]}${g.stateLine ? ` · ${g.stateLine}` : ""}` : ""}</em>
      </summary>
      <form action={saveGoalAction} className="gl-f">
        <input type="hidden" name="id" value={g.id} />
        <label>Goal</label><input type="text" name="name" defaultValue={g.name} />
        <label>By when</label><input type="text" name="by" defaultValue={g.by ?? ""} placeholder="Feb 28, end of Q1, ongoing" />
        <label>How hard to push</label>
        <span className="gl-seg" role="radiogroup">
          {(["push", "guard", "light"] as const).map((p) => <label key={p}><input type="radio" name="push" value={p} defaultChecked={g.push === p} /><span>{PUSH[p]}</span></label>)}
        </span>
        <span />
        <small className="gl-help">Push gets your best open windows. Guard keeps it from slipping but won&apos;t grow it. Keep light only shows what&apos;s due.</small>
        <label>Moving means</label><input type="text" name="moving" defaultValue={g.moving ?? ""} placeholder="What would tell you it moved? I'll guess if you leave it." />
        {g.ties.length ? <><label>What I tie to it</label><p>{g.ties.join(", ")}</p></> : null}
        {g.learned.length ? <><label>Learned from you</label><p>{g.learned.join(". ")}.</p></> : null}
        <span />
        <span className="gl-fa">
          <span className="fine">{g.evidence ?? ""}</span>
          <button type="submit" className="primary sm">Save</button>
        </span>
      </form>
      <form action={letGoGoalAction} className="gl-letgo"><input type="hidden" name="id" value={g.id} /><button type="submit" className="link">Let it go</button></form>
    </details>
  );
}

/** B: What I know > What I'm working toward. */
export async function GoalsSection() {
  if (!(await goalsReady())) {
    return (
      <div className="rgroup gl-sec">
        <div className="rgroup-h"><span className="eyebrow">What I&apos;m working toward</span></div>
        <p className="fine">One database update is needed before I can keep goals: run supabase/migrations/0021_goals.sql.</p>
      </div>
    );
  }
  const goals = await listGoals().catch(() => [] as Goal[]);
  const live = activeGoals(goals);
  const waiting = goals.filter((g) => g.status === "suggested");
  const gone = goals.filter((g) => g.status === "confirmed" && g.letGoAt);
  return (
    <div className="rgroup gl-sec">
      <div className="rgroup-h"><span className="eyebrow">What I&apos;m working toward</span><span className="n">{live.length}</span></div>
      {waiting.length ? (
        <div className="gl-list">
          {waiting.map((g) => (
            <form key={g.id} action={decideGoalAction} className="sg">
              <input type="hidden" name="id" value={g.id} />
              <i className="gl-sw open" aria-hidden="true" />
              <span className="sg-m"><b>{g.name}{g.by ? ` · by ${g.by}` : ""}</b><small>{g.evidence ?? ""}</small></span>
              <button type="submit" name="d" value="dismiss" className="sg-b no" aria-label={`${g.name} isn't a goal`}><Cross /></button>
              <button type="submit" name="d" value="confirm" className="sg-b yes" aria-label={`Yes, ${g.name}`}><Check /></button>
            </form>
          ))}
        </div>
      ) : null}
      {live.length ? live.map((g) => <GoalOpen key={g.id} g={g} />) : <p className="sg-help">No goals yet. I&apos;ll propose some from your meetings and task tool, or add one below.</p>}
      <AddGoal />
      {gone.map((g) => (
        <form key={g.id} action={letGoGoalAction} className="gl-gone">
          <input type="hidden" name="id" value={g.id} /><input type="hidden" name="undo" value="1" />
          <span>Let go: {g.name}. Its tasks stay where they are, I stopped counting them.</span>
          <button type="submit" className="link">Bring it back</button>
        </form>
      ))}
    </div>
  );
}
