"use client";

import { useState, useTransition } from "react";
import { cleanupAct } from "../actions";

export type InboxRow = { id: string; sender: string; who: string; subject: string; kind: string; reason: string | null; url: string | null; when: string; by?: "kevin" | "brief_me" | null };

type Group = { key: string; who: string; rows: InboxRow[] };
const bySender = (rows: InboxRow[]): Group[] => {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const g = m.get(r.sender) ?? { key: r.sender, who: r.who, rows: [] };
    g.rows.push(r);
    m.set(r.sender, g);
  }
  return [...m.values()].sort((a, b) => b.rows.length - a.rows.length);
};

/**
 * Inbox cleanup at the end of the brief. Starts collapsed, with one line on what it's doing now and what,
 * if anything, Kevin needs to do. Open, it says how it works in three steps, then lists suggestions by
 * sender with Archive / Keep. Every tap is a lesson about that sender. Copy always says who moved what,
 * and that nothing is deleted.
 */
export function Inbox({ mode, suggested, archived, canArchive, reconnect, findUrls, trustAfter, trusted }: {
  mode: "off" | "suggest" | "earn"; suggested: InboxRow[]; archived: InboxRow[]; canArchive: boolean; reconnect: string[];
  findUrls: { email: string | null; url: string }[]; trustAfter: number; trusted: number;
}) {
  const [done, setDone] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const approved = canArchive ? "You archived it" : "Approved · archives after you reconnect";
  const act = (ids: string[], a: "archive" | "keep" | "undo", label: string) => start(async () => {
    setErr(null);
    const r = await cleanupAct(ids, a);
    if (r.error) setErr(r.error);
    if (r.done) setDone((g) => ({ ...g, ...Object.fromEntries(ids.map((i) => [i, label])) }));
  });
  const label = (r: InboxRow) => done[r.id] ?? (r.by === "kevin" ? approved : null);
  const waiting = suggested.filter((s) => !label(s));
  const groups = bySender(suggested);
  const nA = archived.length;
  const mineN = archived.filter((a) => a.by === "kevin").length;
  const autoN = nA - mineN;
  const blocked = !canArchive && reconnect.length > 0;

  const title = waiting.length
    ? `${waiting.length} bulk ${waiting.length === 1 ? "email" : "emails"} I'd archive`
    : nA ? `${[autoN && `Brief Me archived ${autoN}`, mineN && `you archived ${mineN}`].filter(Boolean).join(", ").replace(/^y/, "Y")}` : "All sorted";
  const state = blocked
    ? <><em className="tag warn">Suggesting only</em>Nothing moves until you reconnect Gmail.</>
    : mode === "suggest"
      ? <><em className="tag">Suggesting only</em>You chose to archive everything yourself.</>
      : trusted
        ? <><em className="tag on">On</em>I archive on my own for {trusted} {trusted === 1 ? "sender" : "senders"} you approved.</>
        : <><em className="tag on">Learning</em>Archive {trustAfter} from a sender and I&apos;ll handle theirs from then on.</>;

  return (
    <section className="ib">
      <details>
        <summary>
          <span className="ib-head"><span className="t">Inbox cleanup · {title}</span><span className="chev" aria-hidden>›</span></span>
          <span className="ib-state">{state}</span>
        </summary>

        <ol className="ib-how">
          <li className={blocked || waiting.length ? "now" : ""}><b>I spot bulk mail</b> that doesn&apos;t need you (newsletters, receipts, notices). It stays in your inbox for now.{waiting.length ? <span className="here"> You are here.</span> : null}</li>
          <li><b>You say Archive or Keep.</b> Each tap teaches me about that sender.</li>
          {mode === "earn" ? <li><b>After {trustAfter} archives</b> from a sender (and no keeps), I archive theirs on my own. Always undoable, filed under Brief Me/Cleared, never deleted.</li> : null}
          {blocked ? (
            <li className="todo">To let me archive, reconnect {reconnect.join(", ")} in <a href="/settings?live=1">Settings →</a> Gmail asks once more because archiving needs one extra permission. Until then, what you approve here is saved and archived as soon as you reconnect.</li>
          ) : null}
        </ol>

        {groups.length ? (
          <ul className="ib-groups">
            {groups.map((g) => {
              const open = g.rows.filter((r) => !label(r));
              const latest = g.rows[0];
              const allLabel = open.length ? null : label(latest);
              return (
                <li key={g.key}>
                  <details>
                    <summary>
                      <span className="who"><b>{g.who}</b>{g.rows.length > 1 ? <i> · {g.rows.length}</i> : null}</span>
                      <small>{latest.kind} · {latest.subject || "(no subject)"}</small>
                    </summary>
                    <ul className="ib-msgs">
                      {g.rows.map((r) => (
                        <li key={r.id} className={label(r) ? "gone" : ""}>
                          <a href={r.url ?? "#"} target="_blank" rel="noreferrer">{r.subject || "(no subject)"}</a>
                          <small>{r.reason ? `${r.reason.replace(/\.$/, "")} · ` : ""}{r.when}{label(r) ? ` · ${label(r)}` : ""}</small>
                        </li>
                      ))}
                    </ul>
                  </details>
                  <span className="ib-acts">
                    {allLabel ? <em>{allLabel}</em> : (
                      <>
                        <button disabled={pending} onClick={() => act(open.map((r) => r.id), "archive", approved)}>Archive{open.length > 1 ? ` ${open.length}` : ""}</button>
                        <button className="ghost" disabled={pending} onClick={() => act(open.map((r) => r.id), "keep", "Kept in inbox")}>Keep</button>
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {nA ? (
          <details className="ib-done">
            <summary>{[autoN && `Brief Me archived ${autoN}`, mineN && `you archived ${mineN}`].filter(Boolean).join(", ").replace(/^y/, "Y")} in the last 3 days</summary>
            <p className="hint">
              Out of your inbox, not deleted. Find it all under the Brief Me/Cleared label{findUrls.length > 1 ? ": " : " "}
              {findUrls.map((f, i) => <span key={i}>{i ? ", " : ""}<a href={f.url} target="_blank" rel="noreferrer">{findUrls.length > 1 ? f.email ?? "Gmail" : "in Gmail"}</a></span>)}.
              {" "}Undo puts it back in your inbox{autoN ? " and stops me archiving that sender on my own" : ""}.
            </p>
            <ul className="ib-msgs">
              {archived.map((a) => (
                <li key={a.id} className={done[a.id] ? "gone" : ""}>
                  <a href={a.url ?? "#"} target="_blank" rel="noreferrer"><b>{a.who}</b> · {a.subject || "(no subject)"}</a>
                  <small>{a.when} · {done[a.id] ?? (a.by === "kevin" ? "you archived it" : "Brief Me archived it")}</small>
                  {done[a.id] ? null : <button className="ghost" disabled={pending} onClick={() => act([a.id], "undo", "Back in your inbox")}>Undo</button>}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {err ? <p className="hint warn">{err}</p> : null}
      </details>
    </section>
  );
}
