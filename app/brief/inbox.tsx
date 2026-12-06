"use client";

import { useState, useTransition } from "react";
import { cleanupAct } from "../actions";

export type InboxRow = { id: string; who: string; subject: string; kind: string; reason: string | null; url: string | null; when: string; by?: "kevin" | "brief_me" | null };

/**
 * Inbox cleanup in the brief. Suggestions first ("I'd archive these"), then what left the inbox, each with
 * Undo. Copy always says who moved it, and that nothing was deleted.
 */
export function Inbox({ mode, suggested, archived, canArchive, reconnect, findUrls, trustAfter, trusted }: {
  mode: "off" | "suggest" | "earn"; suggested: InboxRow[]; archived: InboxRow[]; canArchive: boolean; reconnect: string[];
  findUrls: { email: string | null; url: string }[]; trustAfter: number; trusted: number;
}) {
  const [gone, setGone] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const act = (ids: string[], a: "archive" | "keep" | "undo", label: string) => start(async () => {
    setErr(null);
    const r = await cleanupAct(ids, a);
    if (r.error) setErr(r.error);
    if (r.done) setGone((g) => ({ ...g, ...Object.fromEntries(ids.map((i) => [i, label])) }));
  });
  const openSug = suggested.filter((s) => !gone[s.id]);
  const nA = archived.length;
  const mineN = archived.filter((a) => a.by === "kevin").length;
  const autoN = nA - mineN;

  const row = (r: InboxRow, buttons: React.ReactNode) => (
    <li key={r.id} className={gone[r.id] ? "gone" : ""}>
      <a href={r.url ?? "#"} target="_blank" rel="noreferrer"><b>{r.who}</b> · {r.subject || "(no subject)"}</a>
      <small>{r.kind}{r.reason ? ` · ${r.reason.replace(/\.$/, "")}` : ""} · {r.when}{r.by ? ` · ${r.by === "kevin" ? "you archived it" : "Brief Me archived it"}` : ""}</small>
      <span className="ib-acts">{gone[r.id] ? <em>{gone[r.id]}</em> : buttons}</span>
    </li>
  );

  return (
    <section className="b-sec ib">
      {suggested.length ? (
        <details open={openSug.length > 0}>
          <summary><span>{openSug.length ? `I'd archive ${openSug.length === 1 ? "this" : `these ${openSug.length}`}` : "Suggestions sorted"}</span><span className="n">{openSug.length}</span></summary>
          <p className="hint">
            Bulk mail that doesn&apos;t need you. It&apos;s still in your inbox. Archive moves it out and labels it Brief Me/Cleared, so it&apos;s one search away. Nothing gets deleted.
            {mode === "earn" ? ` After you archive ${trustAfter} from the same sender (and never keep one), I'll archive theirs on my own and list them below.` : ""}
          </p>
          {!canArchive && reconnect.length ? <p className="hint warn">To archive, reconnect {reconnect.join(", ")} in <a href="/settings?live=1">Settings</a> (Gmail asks again because archiving needs one more permission).</p> : null}
          {openSug.length > 1 && canArchive ? (
            <p className="ib-all"><button className="primary" disabled={pending} onClick={() => act(openSug.map((s) => s.id), "archive", "You archived it")}>Archive all {openSug.length}</button></p>
          ) : null}
          <ul>
            {suggested.map((s) => row(s, (
              <>
                {canArchive ? <button disabled={pending} onClick={() => act([s.id], "archive", "You archived it")}>Archive</button> : null}
                <button className="ghost" disabled={pending} onClick={() => act([s.id], "keep", "Kept in inbox")}>Keep in inbox</button>
              </>
            )))}
          </ul>
        </details>
      ) : null}
      {nA ? (
        <details>
          <summary>
            <span>{[autoN && `Brief Me archived ${autoN}`, mineN && `you archived ${mineN}`].filter(Boolean).join(", ").replace(/^y/, "Y")}</span>
            <span className="n">{nA}</span>
          </summary>
          <p className="hint">
            Out of your inbox, not deleted. Find all of it under the Brief Me/Cleared label{findUrls.length > 1 ? ": " : " "}
            {findUrls.map((f, i) => <span key={i}>{i ? ", " : ""}<a href={f.url} target="_blank" rel="noreferrer">{findUrls.length > 1 ? f.email ?? "Gmail" : "in Gmail"}</a></span>)}.
            {" "}Undo puts it back in your inbox{autoN ? " and stops me archiving that sender on my own" : ""}.
            {trusted ? ` I archive on my own for ${trusted} sender${trusted === 1 ? "" : "s"} you approved.` : ""}
          </p>
          <ul>
            {archived.map((a) => row(a, <button className="ghost" disabled={pending} onClick={() => act([a.id], "undo", "Back in your inbox")}>Undo</button>))}
          </ul>
        </details>
      ) : null}
      {err ? <p className="hint warn">{err}</p> : null}
    </section>
  );
}
