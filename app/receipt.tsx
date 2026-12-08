import Link from "next/link";
import { fmtTime } from "@/lib/away";
import { plural } from "@/lib/today";

type Row = { id: string; title: string };
export type Receipt = {
  session: { started_at: Date | string };
  end?: Date | string;
  watched: number;
  interrupts: number;
  notified: { summary: string }[];
  kept: string[];
  keptN: number;
  needs: Row[];
  fyis: Row[];
  waits: Row[];
  updated: Row[];
};

const tidy = (s: string) => s.replace(/\.$/, "");

/** One line for the headline: what, if anything, the time away left for Kevin. */
export function receiptLead(r: Receipt, stillOpen: number) {
  if (r.needs.length) return `${plural(r.needs.length, "new thing needs", "new things need")} you.`;
  const older = stillOpen ? ` The ${plural(stillOpen, "thing")} from before ${stillOpen === 1 ? "is" : "are"} still on your list.` : "";
  return `Nothing new needs you.${older}`;
}

/**
 * The away receipt: exactly what came in while Kevin was gone, what happened to it, and whether
 * his brief is still current. Shown on the home screen after "I'm back" and at the top of the brief.
 */
export function AwayReceipt({ r, briefAt, newSinceBrief, onBrief = false, agentDone = [] }: { r: Receipt; briefAt: Date | string | null; newSinceBrief: number; onBrief?: boolean; agentDone?: string[] }) {
  const window = `${fmtTime(r.session.started_at)}–${fmtTime(r.end ?? new Date())}`;
  const n = Math.max(r.watched, r.keptN + r.needs.length + r.fyis.length + r.waits.length);
  const added = r.fyis.length + r.waits.length;
  const lines: string[] = [];
  if (!n && !r.updated.length) lines.push("Nothing came in. Your email, Slack, Notion and calendar were quiet.");
  else {
    if (n) lines.push(r.keptN && r.keptN >= n ? `${plural(n, "new message")} came in. ${n === 1 ? "It was" : "All were"} noise, so I kept ${n === 1 ? "it" : "them"} out of your brief.`
      : `${plural(n, "new message")} came in.${r.keptN ? ` I kept ${r.keptN} noise out of your brief.` : ""}`);
    if (r.needs.length) lines.push(`Needs you: ${r.needs.slice(0, 3).map((x) => tidy(x.title)).join("; ")}${r.needs.length > 3 ? `, and ${r.needs.length - 3} more` : ""}.`);
    if (added) lines.push(`Added to your brief to read when you like: ${[r.fyis.length && plural(r.fyis.length, "FYI"), r.waits.length && plural(r.waits.length, "reply you're waiting on", "replies you're waiting on")].filter(Boolean).join(" and ")}.`);
    if (r.updated.length) lines.push(`New activity on ${plural(r.updated.length, "item")} already in your brief.`);
  }
  if (agentDone.length) lines.push(`${agentDone.length === 1 ? "An agent" : "Agents"} finished ${agentDone.length === 1 ? "this" : `${agentDone.length} things`} while you were out: ${agentDone.slice(0, 3).map(tidy).join("; ")}. ${agentDone.length === 1 ? "It waits" : "They wait"} for your review in the brief.`);
  lines.push(r.interrupts ? `I interrupted you ${r.interrupts === 1 ? "once" : `${r.interrupts} times`}: ${r.notified.map((x) => tidy(x.summary)).join("; ")}.` : "I didn't need to interrupt you.");

  const briefLine = !briefAt ? null
    : newSinceBrief ? `Your brief has ${plural(newSinceBrief, "update")} since ${fmtTime(briefAt)}, marked New or Updated.`
    : `Your ${fmtTime(briefAt)} brief is still current. Nothing in it changed while you were away.`;

  return (
    <section className={`receipt${onBrief ? " on-brief" : ""}`}>
      <div className="h">While you were away · {window}</div>
      <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {r.kept.length ? (
        <details className="kept">
          <summary>What I kept out ({r.keptN})</summary>
          <ul>{r.kept.map((k, i) => <li key={i}>{tidy(k)}</li>)}</ul>
        </details>
      ) : null}
      {briefLine ? (
        <p className="bline">
          {briefLine}
          {!onBrief ? <> <Link href="/brief">{newSinceBrief ? "See what changed →" : "Open it anyway →"}</Link></> : null}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The brief's version of the receipt: one quiet block, not a card. It folds in "what changed" (your calendar
 * while you were out, what moved, what wrapped up), so the top of the brief says it once.
 */
export function AwayBlock({ r, agentDone = [], extra = [] }: { r: Receipt; agentDone?: string[]; extra?: string[] }) {
  const window = `${fmtTime(r.session.started_at)}–${fmtTime(r.end ?? new Date())}`;
  const n = Math.max(r.watched, r.keptN + r.needs.length + r.fyis.length + r.waits.length);
  const what = [
    r.needs.length && `${r.needs.length} ${r.needs.length === 1 ? "needs" : "need"} you`,
    r.fyis.length && `${plural(r.fyis.length, "FYI")} added`,
    r.waits.length && `${plural(r.waits.length, "reply", "replies")} you're waiting on`,
    r.keptN && `${r.keptN} kept out`,
  ].filter(Boolean) as string[];
  const s: string[] = [];
  s.push(!n ? "Nothing came in." : `${n} came in${what.length ? `: ${what.join(", ")}` : ""}.`);
  s.push(r.interrupts ? `I interrupted you ${r.interrupts === 1 ? "once" : `${r.interrupts} times`}.` : "No interruptions.");
  if (r.needs.length) s.push(`New for you: ${r.needs.slice(0, 2).map((x) => tidy(x.title)).join("; ")}${r.needs.length > 2 ? `, and ${r.needs.length - 2} more` : ""}.`);
  if (r.updated.length) s.push(`New activity on ${plural(r.updated.length, "item")} already in your brief.`);
  if (agentDone.length) s.push(`${agentDone.length === 1 ? "An agent finished" : `Agents finished ${agentDone.length} things`}: ${agentDone.slice(0, 2).map(tidy).join("; ")}. Review below.`);
  return (
    <section className="b-changed away">
      <div className="h">While you were away · {window}</div>
      <p>{s.join(" ")}</p>
      {extra.map((x) => <p key={x}>{x}</p>)}
      {r.kept.length || r.notified.length ? (
        <details className="kept">
          <summary>{r.notified.length ? `What I pinged you about and what I kept out` : `What I kept out (${r.keptN})`}</summary>
          <ul>
            {r.notified.map((x, i) => <li key={`n${i}`}>Pinged you: {tidy(x.summary)}</li>)}
            {r.kept.map((k, i) => <li key={i}>{tidy(k)}</li>)}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/**
 * Home's version (Paper: "Calm home, simpler (Dec 8)"): one faint line that opens to the full receipt on tap.
 * Home stops showing it once Kevin has opened the brief or triaged since coming back.
 */
/** "17 came in, 14 kept out, no interruptions": the away receipt as one short phrase. */
export function awayBits(r: Receipt) {
  const n = Math.max(r.watched, r.keptN + r.needs.length + r.fyis.length + r.waits.length);
  return [
    !n ? "nothing came in" : `${n} came in`,
    r.keptN ? `${r.keptN} kept out` : null,
    r.interrupts ? `${r.interrupts === 1 ? "1 interruption" : `${r.interrupts} interruptions`}` : "no interruptions",
  ].filter(Boolean) as string[];
}

export function AwayLine({ r, briefAt, newSinceBrief, agentDone = [] }: { r: Receipt; briefAt: Date | string | null; newSinceBrief: number; agentDone?: string[] }) {
  const bits = awayBits(r);
  return (
    <details className="awayline">
      <summary>While you were away: {bits.join(", ")}<span className="more"> · Details</span></summary>
      <AwayReceipt r={r} briefAt={briefAt} newSinceBrief={newSinceBrief} agentDone={agentDone} />
    </details>
  );
}
