"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { alwaysAction, readStateAction, startReadingAction } from "../actions/reading";
import { BlockMenu, type ListTask } from "../blockmenu";
import { MarkRead, useMarkRead } from "../markread";
import { readLater } from "../readlater";
import type { Always, ReadItem, Suggested } from "@/lib/reading";
import "../reading.css";

const taskOf = (i: ReadItem): ListTask => ({ key: `read:${i.thread}`, title: i.title, minutes: i.minutes, url: `/read/${i.thread}`, source: i.from });

export function ReadingList({ next, might, rest, always, minutes, slot, booked, canWrite }: {
  next: ReadItem[]; might: Suggested[]; rest: Suggested[]; always: Always[]; minutes: number;
  slot: { start: number; end: number } | null; booked: { id: string; at: string } | null; canWrite: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"rest" | "always" | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const [gone, setGone] = useState<{ thread: string; title: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const mark = useMarkRead();
  useEffect(() => { if (!gone) return; const t = setTimeout(() => setGone(null), 6000); return () => clearTimeout(t); }, [gone]);
  // Whatever the server now says wins over what was hidden here while it caught up.
  useEffect(() => setOff([]), [next, might, rest]);

  const remove = (i: ReadItem, to: "new" | "hidden") => { mark.clear(); setOff((o) => [...o, i.thread]); setGone(to === "new" ? i : null); start(async () => { const r = await readStateAction(i.thread, to); if (!r.ok) setErr(r.error); router.refresh(); }); };
  const add = (i: ReadItem) => { setOff((o) => [...o, i.thread]); readLater({ thread: i.thread }, () => router.refresh()); };
  const undo = () => { const g = gone; setGone(null); if (g) start(async () => { await readStateAction(g.thread, "next"); router.refresh(); }); };
  const go = () => start(async () => { setErr(null); const r = await startReadingAction(picks.map((i) => i.thread)); if (r.ok) router.push(`/read/${r.thread}`); else setErr(r.error); });

  const show = <T extends ReadItem>(l: T[]) => l.filter((i) => !off.includes(i.thread));
  const listed = show(next), sugg = show(might), others = show(rest);
  // Just marked read: the row stays a moment with its circle filled, but it no longer counts.
  const picks = listed.filter((i) => !mark.read.has(i.thread));
  const isAlways = (i: ReadItem) => always.some((a) => a.sender === i.sender);
  const row = (i: ReadItem, sub: string, act: "remove" | "add") => (
    <li key={i.thread} className={`rp-r${mark.read.has(i.thread) ? " read" : ""}`}>
      <MarkRead item={i} mark={mark} />
      <Link className="rp-t" href={`/read/${i.thread}`}><b>{i.title}</b><span>{i.from} · {sub}</span></Link>
      {act === "remove"
        ? <button type="button" className="rp-x" aria-label={`Take ${i.title} off`} title="Take it off" onClick={() => remove(i, "new")}>×</button>
        : <button type="button" className="rp-add" aria-label={`Add ${i.title}`} onClick={() => add(i)}>+<span> Add</span></button>}
      <span className="rp-n">{i.minutes ? `${i.minutes}m` : ""}</span>
    </li>
  );

  return (
    <div className="rp">
      <header className="rp-head">
        <div>
          <h1>Reading</h1>
          <p>{picks.length ? <>{picks.length} picked{minutes ? `, about ${picks.reduce((n, i) => n + (i.minutes ?? 0), 0)} min` : ""}. <span>Nothing here needs an answer.</span></> : <>Nothing picked. <span>Nothing here needs an answer.</span></>}</p>
        </div>
        {picks.length ? (
          <div className="rp-acts">
            {booked ? <Link className="rp-at" href={`/calendar?blk=${booked.id}`}>On your calendar at {booked.at}</Link> : slot ? <BlockMenu slot={{ ...slot, mode: "focus" }} tasks={picks.map(taskOf)} canWrite={canWrite} label="Block it" initial={picks.slice(0, 12).map((i) => `read:${i.thread}`)} /> : null}
            <button type="button" className="btn primary rp-go" disabled={pending} onClick={go}>Start reading</button>
          </div>
        ) : null}
      </header>
      {err ? <p className="bm-err">{err}</p> : null}

      {listed.length ? <><h2 className="rp-l">Up next</h2><ul>{listed.map((i) => row(i, i.progress && i.progress > 0.05 ? "you started it" : i.by === "always" || isAlways(i) ? "every issue comes here" : "you added it", "remove"))}</ul></> : null}
      {sugg.length ? <><h2 className="rp-l">You might like</h2><ul>{sugg.map((i) => row(i, i.why, "add"))}</ul></> : null}
      {!listed.length && !sugg.length && !others.length ? <p className="rp-none">No newsletters this week yet. When one comes in, it shows up here. You can also tap Read later on any email.</p> : null}

      <div className="rp-more">
        {others.length ? <button type="button" aria-expanded={open === "rest"} onClick={() => setOpen(open === "rest" ? null : "rest")}>Everything else this week {open === "rest" ? "▴" : "›"}</button> : null}
        {always.length ? <button type="button" aria-expanded={open === "always"} onClick={() => setOpen(open === "always" ? null : "always")}>Newsletters that always come here · {always.length} {open === "always" ? "▴" : "›"}</button> : null}
      </div>
      {open === "rest" ? <><ul>{others.map((i) => row(i, i.why, "add"))}</ul><p className="rp-foot">What you don&apos;t pick drops off after 7 days.</p></> : null}
      {open === "always" ? (
        <><ul>{always.map((a) => (
          <li key={a.sender} className="rp-r"><span className="rp-t"><b>{a.name}</b><span>{a.sender}</span></span>
            <button type="button" className="rp-add" disabled={pending} onClick={() => start(async () => { const r = await alwaysAction(a.sender, a.name, a.account, false); if (!r.ok) setErr(r.error); router.refresh(); })}>Stop</button></li>
        ))}</ul><p className="rp-foot">Every new issue comes here and never to Needs you.</p></>
      ) : null}
      {mark.toast}
      {gone && !mark.toast ? <div className="toast" role="status">Taken off<button type="button" className="toast-a rp-undo" onClick={undo}>Undo</button></div> : null}
    </div>
  );
}
