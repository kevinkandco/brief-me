import { addKnown, confirmAllKnown, decideKnown, findSuggestions, forgetKnownAction, importAnswer, saveAbout, saveKnown } from "../actions";
import { chatgptUrl, claudeUrl, getAbout, IMPORT_PROMPT, knowledgeReady, listKnowledge, SOURCE_LABEL, type Known } from "@/lib/knowledge";
import { CopyText } from "./copy";
import { GoalsSection } from "../goals";

const PT = "America/Los_Angeles";
const day = (d: Date | string) => new Date(d).toLocaleDateString("en-US", { timeZone: PT, month: "short", day: "numeric" });
const initials = (n: string) => n.replace(/[<"].*$/, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
const PRI: Record<string, string> = { always: "Always", normal: "Normal", keep_out: "Keep out" };

function Check() {
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
function Cross() {
  return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}
function ProjIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">{[[2, 2], [9, 2], [2, 9], [9, 9]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={y} width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" fill="none" />)}</svg>;
}

/** Priority picker as a segmented control (radio buttons, no client code). */
function Seg({ name, value }: { name: string; value: string }) {
  return (
    <div className="seg" role="radiogroup">
      {(["always", "normal", "keep_out"] as const).map((p) => (
        <label key={p} className={`seg-o ${p}`}><input type="radio" name={name} value={p} defaultChecked={value === p} /><span>{p === "always" ? "Always tell me" : p === "normal" ? "Use judgment" : "Keep out"}</span></label>
      ))}
    </div>
  );
}

function Entry({ k }: { k: Known }) {
  return (
    <details className="kn">
      <summary>
        <span className="kn-m"><b>{k.kind === "channel" ? "#" : ""}{k.name}</b>{k.note || k.evidence || k.aliases[0] ? <small>{k.note || k.evidence || k.aliases[0]}</small> : null}</span>
        <em className={`pri ${k.priority}`}>{PRI[k.priority]}</em>
      </summary>
      <form action={saveKnown} className="kn-edit">
        <input type="hidden" name="id" value={k.id} />
        <label className="kn-l">{k.kind === "person" ? `Who is ${k.name.split(" ")[0]} to you?` : "What is it?"}</label>
        <input type="text" name="note" defaultValue={k.note ?? ""} placeholder={k.kind === "person" ? "My cofounder, my accountant, a client…" : "What it is, in a few words"} autoComplete="off" />
        <label className="kn-l">{k.kind === "person" ? `When ${k.name.split(" ")[0]} writes` : "When it comes up"}</label>
        <Seg name="priority" value={k.priority} />
        <div className="kn-acts">
          <span className="fine">{k.aliases.length ? `${k.aliases.slice(0, 2).join(", ")} · ` : ""}From {SOURCE_LABEL[k.source] ?? k.source} · {day(k.updated_at)}</span>
          <button className="primary sm" type="submit">Save</button>
        </div>
      </form>
      <form action={forgetKnownAction} className="kn-forget"><input type="hidden" name="id" value={k.id} /><button type="submit" className="link">Forget</button></form>
    </details>
  );
}

/** Who and what matters: about you, one-tap suggestions, people, projects, and bringing in what your AI knows. */
export async function WhoMatters() {
  if (!(await knowledgeReady())) {
    return (
      <div className="kn-setup">
        <div className="eyebrow">Who and what matters</div>
        <p className="fine">One database update is needed before I can remember people and projects: run supabase/migrations/0012_knowledge.sql in the Supabase SQL editor.</p>
      </div>
    );
  }
  const [about, all] = await Promise.all([getAbout(), listKnowledge()]);
  const sugg = all.filter((k) => k.status === "suggested");
  const aboutSugg = sugg.find((k) => k.kind === "about");
  const rows = sugg.filter((k) => k.kind !== "about");
  const shown = rows.slice(0, 4), more = rows.slice(4, 12);
  const people = all.filter((k) => k.status === "confirmed" && k.kind === "person");
  const projects = all.filter((k) => k.status === "confirmed" && k.kind !== "person");
  const first = (list: Known[], n: number) => [list.slice(0, n), list.slice(n)] as const;
  const [p1, p2] = first(people, 4);

  const SuggRow = ({ k }: { k: Known }) => (
    <form action={decideKnown} className="sg">
      <input type="hidden" name="id" value={k.id} />
      <i className={`sg-av${k.kind === "person" ? "" : " sq"}`}>{k.kind === "person" ? initials(k.name) : k.kind === "channel" ? "#" : <ProjIcon />}</i>
      <span className="sg-m"><b>{k.name}</b><small>{k.kind === "project" && !k.evidence?.startsWith("Project") ? "Project · " : ""}{k.evidence ?? k.note ?? ""}{k.priority === "keep_out" ? " · keep out" : ""}</small></span>
      <button type="submit" name="d" value="dismiss" className="sg-b no" aria-label={`Not ${k.name}`}><Cross /></button>
      <button type="submit" name="d" value="confirm" className="sg-b yes" aria-label={`Yes, ${k.name}`}><Check /></button>
    </form>
  );

  return (
    <div className="who">
      <details className="about" open={!about.text && !aboutSugg}>
        <summary>
          <span className="eyebrow">About you</span>
          <span className="about-e">{about.text ? "Edit" : "Add"}</span>
        </summary>
        <form action={saveAbout} className="about-f">
          <textarea name="about" defaultValue={about.text ?? ""} rows={4} placeholder="What you do, what you're responsible for, and what matters most right now. I judge everything that comes in against this." aria-label="About you" />
          <button className="primary sm" type="submit">Save</button>
        </form>
      </details>
      {about.text ? <div className="about-t">{about.text}<span className="fine">{about.source && about.source !== "user" ? `From ${SOURCE_LABEL[about.source] ?? about.source}` : "From you"}{about.at ? ` · ${day(about.at)}` : ""}</span></div> : null}
      {aboutSugg ? (
        <form action={decideKnown} className="about-s">
          <input type="hidden" name="id" value={aboutSugg.id} />
          <span className="fine">{aboutSugg.evidence ?? `From ${SOURCE_LABEL[aboutSugg.source] ?? aboutSugg.source}`}{about.text ? ", to replace what's above" : ""}:</span>
          <p>{aboutSugg.note}</p>
          <span className="about-s-b">
            <button type="submit" name="d" value="dismiss" className="sg-b no" aria-label="Don't use this"><Cross /></button>
            <button type="submit" name="d" value="confirm" className="sg-b yes" aria-label="Use this"><Check /></button>
          </span>
        </form>
      ) : null}

      <GoalsSection />

      {rows.length ? (
        <div className="rgroup">
          <div className="rgroup-h"><span className="eyebrow hi">I think these matter</span><span className="n">{rows.length}</span></div>
          <p className="sg-help">✓ and I&apos;ll always tell you about it. ✕ if it doesn&apos;t matter. Either way I learn.</p>
          {shown.map((k) => <SuggRow key={k.id} k={k} />)}
          {more.length ? <details className="sg-more"><summary>Show {more.length} more</summary>{more.map((k) => <SuggRow key={k.id} k={k} />)}</details> : null}
          <form action={confirmAllKnown} className="sg-all">
            {shown.map((k) => <input key={k.id} type="hidden" name="id" value={k.id} />)}
            <button type="submit" className="link">Confirm {shown.length === 1 ? "it" : `these ${shown.length}`}</button>
          </form>
        </div>
      ) : null}

      <div className="rgroup">
        <div className="rgroup-h"><span className="eyebrow">People</span><span className="n">{people.length}</span></div>
        {people.length ? <>
          {p1.map((k) => <Entry key={k.id} k={k} />)}
          {p2.length ? <details className="sg-more"><summary>Show all {people.length}</summary>{p2.map((k) => <Entry key={k.id} k={k} />)}</details> : null}
        </> : <p className="sg-help">Nobody yet. Confirm a suggestion, tap a name on any item, or add someone below.</p>}
        <form action={addKnown} className="kn-add"><input type="hidden" name="kind" value="person" /><input type="text" name="text" placeholder="Add someone: Sarah Chen, my cofounder" autoComplete="off" aria-label="Add a person" /><button type="submit">Add</button></form>
      </div>

      <div className="rgroup">
        <div className="rgroup-h"><span className="eyebrow">Projects</span><span className="n">{projects.length}</span></div>
        {projects.length ? <div className="pchips">{projects.map((k) => (
          <details className="pchip" key={k.id}>
            <summary>{k.priority === "always" ? <i className="pdot" /> : null}{k.kind === "channel" ? "#" : ""}{k.name}{k.priority === "keep_out" ? <small> · keep out</small> : null}</summary>
            <div className="pchip-b"><Entry k={k} /></div>
          </details>
        ))}</div> : <p className="sg-help">None yet. I suggest projects that keep coming up across your apps.</p>}
        <form action={addKnown} className="kn-add"><input type="hidden" name="kind" value="project" /><input type="text" name="text" placeholder="Add a project: Q1 raise, closing the seed round" autoComplete="off" aria-label="Add a project" /><button type="submit">Add</button></form>
      </div>

      <details className="bring">
        <summary>
          <span className="bring-m"><b>Bring in what Claude or ChatGPT knows</b><small>Your memory and past chats become suggestions above.</small></span>
          <a className="bring-b go" href={claudeUrl()} target="_blank" rel="noreferrer" title="Opens Claude with the request ready. Needs the Brief Me connector in Claude.">Ask Claude</a>
          <span className="bring-more">More</span>
        </summary>
        <div className="bring-body">
          <div className="bring-c">
            <b>In Claude</b>
            <p>Tap Ask Claude: it opens Claude with the request ready, and you press send. Needs the Brief Me connector in Claude (Use in Claude, below). Or say this in any chat:</p>
            <a className="btn sm primary" href={claudeUrl()} target="_blank" rel="noreferrer">Ask Claude</a>
            <CopyText text="Tell Brief Me about me" />
            <p className="fine">Claude uses its memory and your past chats to send your role, people and projects here. The same works in ChatGPT if you add Brief Me as a connector there.</p>
          </div>
          <div className="bring-c">
            <b>Paste from ChatGPT</b>
            <p>Tap Ask ChatGPT to open it with the question ready, then paste its answer here.</p>
            <span className="bring-row"><a className="btn sm" href={chatgptUrl()} target="_blank" rel="noreferrer">Ask ChatGPT</a><CopyText text={IMPORT_PROMPT} label="Copy the prompt" /></span>
            <form action={importAnswer} className="bring-f">
              <input type="hidden" name="source" value="chatgpt" />
              <textarea name="text" rows={4} placeholder="Paste ChatGPT's answer…" aria-label="ChatGPT's answer" />
              <button className="primary sm" type="submit">Make suggestions</button>
            </form>
          </div>
          <div className="bring-c">
            <b>From your mail and calendar</b>
            <p>I look at who you write to and meet with most, and projects that keep coming up. I do this every day on my own.</p>
            <form action={findSuggestions}><button type="submit" className="sm">Look now</button></form>
          </div>
        </div>
      </details>
    </div>
  );
}
