"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PrepListen, PrepPanel, clock, listenMin } from "./prep";
import { endFocusForPrep } from "./actions";
import type { Prep } from "@/lib/prep";

/**
 * The Focus/Away calendar peek (Paper Pa13 B + C, from Lovable's CalendarPeek): a thin strip on the right edge;
 * hovering slides in the next meetings with their prep. Listen plays the prep right in the card. Nothing here
 * counts what's waiting, so peeking never feels like being back.
 */
export type PeekMeeting = { start: number; end: number | null; title: string; people: string[]; prep: Prep | null };

const until = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m <= 0) return "now";
  return m < 60 ? `in ${m}m` : `in ${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
};

export function CalendarPeek({ meetings }: { meetings: PeekMeeting[] }) {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState<Prep | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const now = Date.now();
  const shown = meetings.filter((m) => m.start > now - 30 * 60_000).slice(0, 3);
  if (!shown.length) return null;
  const enter = () => { if (hide.current) clearTimeout(hide.current); setOn(true); };
  const leave = () => { if (playing) return; hide.current = setTimeout(() => setOn(false), 250); };
  return (
    <>
      <div className={`cpk${on ? " on" : ""}`} onMouseEnter={enter} onMouseLeave={leave}>
        <div className="cpk-cards">
          {shown.map((m) => {
            const p = m.prep;
            const soon = m.start - now <= 15 * 60_000;
            const dur = m.end ? Math.round((m.end - m.start) / 60_000) : null;
            const key = `${m.start}-${m.title}`;
            return (
              <div className="cpk-card" key={key}>
                <div className="cpk-top"><span>{clock(new Date(m.start).toISOString())}{dur ? ` · ${dur} min` : ""}</span><b>{until(m.start - now)}</b></div>
                <p className="cpk-ttl">{m.title}</p>
                {m.people.length ? <p className="cpk-ppl">with {m.people.slice(0, 3).join(", ")}{m.people.length > 3 ? ` +${m.people.length - 3}` : ""}</p> : null}
                {p && !p.nothing_new ? (
                  <p className="cpk-prep"><em>Prep ready</em>{(p.brief.about ?? "").split(/(?<=[.!?])\s/)[0]}</p>
                ) : p?.nothing_new ? (
                  <p className="cpk-prep quiet"><em>Nothing new to prep</em>{p.checked ? `I checked ${p.checked}.` : "Nothing new with these people since last time."}</p>
                ) : null}
                <div className="cpk-acts">
                  {p && !p.nothing_new ? <PrepListen id={p.id} minutes={listenMin(p)} small onLine={(x) => setPlaying((cur) => (x ? key : cur === key ? null : cur))} /> : null}
                  {p && playing !== key ? <button type="button" className="cpk-btn" onClick={() => setOpen(p)}>View prep</button> : null}
                  {p?.join_url && soon && playing !== key ? <a className="cpk-btn join" href={p.join_url} target="_blank" rel="noreferrer">Join</a> : null}
                </div>
              </div>
            );
          })}
        </div>
        <div className="cpk-trig" aria-label="Coming up">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
      </div>
      {open ? <PrepPanel prep={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/**
 * Focus, a call coming (J): `lead` minutes before a call with prep, a pill counts down 30 seconds and then
 * switches to the prep view. Switch now, or Stay in focus (remembered for that call).
 */
export function PrepSwitch({ prep, lead, onSwitchAt }: { prep: Prep; lead: number; onSwitchAt?: (go: boolean) => void }) {
  const router = useRouter();
  const [now, setNow] = useState(Date.now());
  const key = `bm-stay-${prep.id}`;
  const [stay, setStay] = useState(false);
  const went = useRef(false);
  useEffect(() => { setStay(localStorage.getItem(key) === "1"); }, [key]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const at = new Date(prep.start_at).getTime() - lead * 60_000;
  const left = at - now;
  const go = () => {
    if (went.current) return;
    went.current = true;
    void endFocusForPrep().finally(() => router.push(`/prep/${prep.id}?focus=1`));
  };
  const active = !stay && left <= 30_000 && new Date(prep.start_at).getTime() > now;
  useEffect(() => { onSwitchAt?.(!stay); }, [stay, onSwitchAt]);
  useEffect(() => { if (active && left <= 0) go(); });
  if (!active) return null;
  return (
    <div className="g-switch" role="status">
      <span>{prep.title} at {clock(prep.start_at)}. Switching to prep in <b>{Math.max(0, Math.ceil(left / 1000))} sec</b>.</span>
      <button type="button" className="go" onClick={go}>Switch now</button>
      <button type="button" onClick={() => { localStorage.setItem(key, "1"); setStay(true); }}>Stay in focus</button>
    </div>
  );
}
