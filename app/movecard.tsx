"use client";

import { useState, useTransition } from "react";
import { PopMenu } from "./popmenu";
import { useRouter } from "next/navigation";
import { dropMeetingMove, moveMeetingNow, undoMeetingMove } from "./actions";
import "./movecard.css";

/**
 * "Move Friday's coffee to Tuesday?" (Paper Pa1R A + C). Shown in the item panel when a conversation settled a
 * new day for a meeting Kevin organizes. Nothing on the calendar changes until he taps Move it; then only that
 * occurrence moves, Google tells the guests, and every line after says who did what. Undo puts it back.
 */
export type MoveCtx = {
  title: string; location: string | null; link: string | null; recurring: boolean; with: string; noun: string;
  from: { start: string; end: string }; to: { start: string; end: string };
  kept_time: boolean; free: boolean; clash: string | null; options: { start: string; end: string }[];
  reply: string | null;
  done?: { at: string; to: { start: string; end: string }; posted: boolean; post_error?: string | null } | null;
  dismissed?: boolean;
};

const TZ = "America/Los_Angeles";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
const tm = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const range = (s: { start: string; end: string }) => `${day(s.start)} · ${tm(s.start).replace(/ ?[AP]M$/, "")} – ${tm(s.end)}`;
const weekday = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
const usual = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
/** Pacific wall time from a datetime-local value. */
function fromLocal(v: string) {
  const [d, t] = v.split("T");
  if (!d || !t) return null;
  const off = new Date(`${d}T12:00:00Z`).toLocaleString("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-08:00";
  const x = new Date(`${d}T${t}:00${off}`);
  return Number.isNaN(x.getTime()) ? null : x.toISOString();
}
function replyFor(noun: string, start: string) {
  const t = tm(start).replace(/ ?[AP]M$/, "").replace(":00", "");
  const soon = new Date(start).getTime() - Date.now() < 8 * 86_400_000;
  return `Perfect, moved our ${noun} to ${soon ? weekday(start) : day(start)} ${t}.`;
}

export function MoveCard({ loopId, move, slack, onAsk }: { loopId: string; move: MoveCtx; slack: boolean; onAsk?: (text: string) => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [pick, setPick] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [custom, setCustom] = useState(false);
  const [post, setPost] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  if (move.dismissed || gone) return null;

  const at = pick ?? move.to.start;
  const mins = (new Date(move.from.end).getTime() - new Date(move.from.start).getTime()) / 60_000;
  const to = { start: at, end: new Date(new Date(at).getTime() + mins * 60_000).toISOString() };
  const free: boolean | null = pick ? (move.options.some((o) => o.start === pick) ? true : null) : move.free;
  const reply = slack ? replyFor(move.noun, at) : null;
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    setErr(null);
    const r = await fn();
    if (!r.ok) setErr(r.error ?? "Didn't work. Try again.");
    router.refresh();
  });

  if (move.done) {
    const d = move.done;
    return (
      <section className="mv done" aria-label="Meeting moved">
        <ul className="mv-did">
          <li className="ok">Moved on your OK. {move.title} is now <b>{day(d.to.start)}, {tm(d.to.start)} – {tm(d.to.end)}</b>.</li>
          <li className="ok">Google sent {move.with} the updated invite.</li>
          {d.posted ? <li className="ok">Your reply is in Slack.</li> : null}
          {d.post_error ? <li className="warn">Your Slack reply didn&apos;t go out: {d.post_error}</li> : null}
          <li className="dim">{weekday(move.from.start)} {tm(move.from.start)} is open again.{move.recurring ? " The rest of the series is untouched." : ""}</li>
        </ul>
        <div className="mv-links">
          <button type="button" className="link" disabled={busy} onClick={() => run(() => undoMeetingMove(loopId))}>{busy ? "Putting it back…" : "Undo move"}</button>
          {move.link ? <a href={move.link} target="_blank" rel="noreferrer">Open in Calendar ↗</a> : null}
        </div>
        {err ? <p className="mv-err" role="alert">{err}</p> : null}
      </section>
    );
  }

  return (
    <section className="mv" aria-label={`Move ${move.noun}`}>
      <h3 className="mv-h">
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden><rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M3 10h18M8 3v4M16 3v4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        Move {weekday(move.from.start)}&apos;s {move.noun} to {weekday(at)}?
      </h3>
      <dl className="mv-ft">
        <div><dt>from</dt><dd className="was">{range(move.from)}</dd></div>
        <div><dt>to</dt><dd><b>{range(to)}</b> {free === true ? <span className="free">you&apos;re free</span> : free === false ? <span className="clash">clashes with {move.clash ?? "something"}</span> : null}</dd></div>
      </dl>
      <p className="mv-what">{move.title}{move.location ? ` · ${move.location}` : ""}. {move.recurring ? "Just this one; the rest of the series stays. " : ""}{move.with} gets the change from Google Calendar.</p>
      {slack && reply ? (
        <label className="mv-post"><input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} /> Also post to {move.with}: &ldquo;{reply}&rdquo;</label>
      ) : null}
      <div className="mv-act">
        <button type="button" className="primary" disabled={busy} onClick={() => run(() => moveMeetingNow(loopId, pick, post ? reply : null))}>{busy ? "Moving…" : "Move it"}</button>
        <span className="ip-pop">
          <button type="button" className={`ghost${menu ? " on" : ""}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => { setMenu(!menu); setCustom(false); }}>Other time <span aria-hidden>▾</span></button>
          {menu ? (
            <PopMenu className="mv-pop" label="Other time" onClose={() => setMenu(false)}>
              <p className="mv-pop-h">{weekday(move.to.start)}, when you&apos;re free</p>
              {[{ start: move.to.start, end: move.to.end, tag: move.free ? (move.kept_time ? "your usual" : "they said") : null }, ...move.options.map((o) => ({ ...o, tag: null as string | null }))]
                .filter((o, i) => i > 0 || move.free)
                .map((o) => (
                  <button key={o.start} role="menuitem" aria-checked={at === o.start} onClick={() => { setPick(o.start === move.to.start ? null : o.start); setMenu(false); }}>
                    <span>{weekday(o.start).slice(0, 3)} {tm(o.start)}</span>{o.tag ? <small>{o.tag}</small> : null}
                  </button>
                ))}
              <span className="mv-sep" />
              {custom ? (
                <form className="mv-custom" onSubmit={(e) => { e.preventDefault(); const v = fromLocal((e.currentTarget.elements.namedItem("when") as HTMLInputElement).value); if (v) { setPick(v); setMenu(false); } }}>
                  <input name="when" type="datetime-local" defaultValue={`${new Date(at).toLocaleDateString("en-CA", { timeZone: TZ })}T${usual(at)}`} step={900} autoFocus />
                  <button type="submit">Use</button>
                </form>
              ) : <button role="menuitem" onClick={() => setCustom(true)}><span>Pick a day and time…</span></button>}
              {onAsk ? <button role="menuitem" onClick={() => { setMenu(false); onAsk(`What time works ${weekday(move.to.start)}?`); }}><span>Ask {move.with} what time works</span></button> : null}
            </PopMenu>
          ) : null}
        </span>
        <button type="button" className="ghost quiet" disabled={busy} onClick={() => { setGone(true); start(async () => { await dropMeetingMove(loopId); router.refresh(); }); }}>Not this</button>
      </div>
      {move.kept_time && !pick ? <p className="mv-note">{move.with} didn&apos;t name a time, so I kept your usual {tm(move.from.start)}.</p> : null}
      {err ? <p className="mv-err" role="alert">{err}</p> : null}
    </section>
  );
}
