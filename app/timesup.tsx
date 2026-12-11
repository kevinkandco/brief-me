"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { endFocusForPrep, keepFocus, setMode } from "./actions";
import { stepAwayNow } from "./actions/leave";
import { BackButton } from "./back";
import type { PeekMeeting } from "./calpeek";
import "./timesup.css";

/**
 * Time's up in a scheduled Focus (Paper "Ask before Focus ends (Dec 11)", Pa1F). Kevin, Dec 11: being sent to the
 * brief the second a block ends is annoying when he's still in it and has the time. So the Focus screen stays put and
 * asks: keep going (never past the next call's prep buffer), back to the brief, or step away. Claude keeps going
 * either way, so there's one Step away (Kevin's note on the mock).
 */

const BUFFER_MIN = 10; // keep this much room before the next call, like the focus smart default
const GRACE_MIN = 15; // no answer: stay in focus this long, then ask again
export const GRACE_CAP_MIN = 120; // stop quietly extending after this long without an answer

const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

/** The next call that hasn't started yet, and how many minutes there are before its buffer. */
export function roomBefore(meetings: PeekMeeting[], now: number): { call: PeekMeeting | null; room: number | null } {
  const call = meetings.filter((m) => m.start > now).sort((a, b) => a.start - b.start)[0] ?? null;
  return { call, room: call ? Math.round((call.start - BUFFER_MIN * 60_000 - now) / 60_000) : null };
}

/** How long to stay in focus when nobody answers: 15 min, less if a call is close, null if there's no room at all. */
export function graceMinutes(meetings: PeekMeeting[], now: number): number | null {
  const { room } = roomBefore(meetings, now);
  if (room == null) return GRACE_MIN;
  return room >= 5 ? Math.min(GRACE_MIN, room) : null;
}

const who = (m: PeekMeeting) => m.people[0]?.split(/\s+/)[0] || m.title;

export function TimesUp({ meetings, now, untilLabel, holding, capped, prepLead, onKept }: { meetings: PeekMeeting[]; now: number; untilLabel: string | null; holding: boolean; capped: boolean; prepLead: number | null; onKept: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const { call, room } = roomBefore(meetings, now);
  const close = room != null && room < GRACE_MIN;
  // Keep-going choices that all fit before the next call's buffer.
  const keep: { label: string; minutes?: number; until?: number }[] = [];
  if (room == null || room >= 60) keep.push({ label: "Keep going 15 min", minutes: 15 }, { label: "30 min", minutes: 30 }, room == null ? { label: "1 hour", minutes: 60 } : { label: `Until ${clock(call!.start - BUFFER_MIN * 60_000)}`, until: call!.start - BUFFER_MIN * 60_000 });
  else if (room >= GRACE_MIN) {
    keep.push({ label: "Keep going 15 min", minutes: 15 });
    if (room > 30) keep.push({ label: "30 min", minutes: 30 });
    if (room > 15) keep.push({ label: `Until ${clock(call!.start - BUFFER_MIN * 60_000)}`, until: call!.start - BUFFER_MIN * 60_000 });
  } else if (room >= 5) keep.push({ label: `Keep going ${room} min`, minutes: room });

  const go = async (k: { minutes?: number; until?: number }) => {
    if (busy) return;
    setBusy(true);
    const f = new FormData();
    if (k.until) f.set("until_iso", new Date(k.until).toISOString());
    else f.set("minutes", String(k.minutes ?? 15));
    f.set("chosen", "1");
    await keepFocus(f).catch(() => null);
    onKept();
    router.refresh();
    setBusy(false);
  };
  const prep = call?.prep ?? null;
  const toPrep = async () => {
    if (busy || !prep) return;
    setBusy(true);
    await endFocusForPrep().catch(() => null);
    router.push(`/prep/${prep.id}?focus=1`);
  };

  const eyebrow = !call ? "Time's up" : close ? `Time's up · ${who(call)} at ${clock(call.start)}` : `Time's up · next is your ${clock(call.start)} call`;
  const line = !call ? "Still in it? Keep going, or wrap up."
    : close ? (room != null && room >= 5 ? `Your call is in ${Math.round((call.start - now) / 60_000)} minutes. There's room for ${room} more${prep ? ", then prep" : ""}.` : `Your call is in ${Math.max(1, Math.round((call.start - now) / 60_000))} minutes.`)
    : `Still in it? You have until ${clock(call.start - BUFFER_MIN * 60_000)} before you need to ${prep ? "prep" : "get ready"}.`;
  const foot = holding && untilLabel && !capped
    ? `I'm still holding things. If you don't pick, I'll keep you in focus until ${untilLabel}${close && prep && prepLead != null ? ", then open your prep" : " and ask again"}.`
    : "Focus is over, so things that matter can reach you again.";

  return (
    <div className="tu" role="status" aria-live="polite">
      <p className="tu-eb">{eyebrow}</p>
      <p className="tu-line">{line}</p>
      {keep.length || prep ? (
        <div className="tu-row">
          {keep.map((k, i) => <button type="button" key={k.label} className={i === 0 ? "tu-p on" : "tu-p"} disabled={busy} onClick={() => void go(k)}>{k.label}</button>)}
          {close && prep ? <button type="button" className={keep.length ? "tu-p" : "tu-p on"} disabled={busy} onClick={() => void toPrep()}>Prep for {who(call!)}</button> : null}
        </div>
      ) : null}
      <div className="tu-row">
        <form action={setMode}><input type="hidden" name="mode" value="" /><BackButton label="Back to my brief" /></form>
        <form action={stepAwayNow}><input type="hidden" name="keep" value="1" /><button type="submit" className="tu-p quiet" disabled={busy}>Step away</button></form>
      </div>
      <p className="tu-foot">{foot}</p>
    </div>
  );
}
