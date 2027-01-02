"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BackButton, CATCH_UP } from "./back";
import { awayFoot, awayLine } from "@/lib/catchup";
import { autoRefresh, extendMode, keepFocus, setMode } from "./actions";
import { HoldButton, PeekView, useHoldToPeek, type PeekData } from "./peek";
import { useNow } from "./live";
import { FocusTask, SmallThing, type CheckedT, type FocusGoals, type PickT, type RestT, type WorkingT } from "./focuspick";
import { Scene } from "./scene";
import { MusicLine } from "./music";
import type { Now } from "@/lib/spotify";
import { CalendarPeek, PrepSwitch, type PeekMeeting } from "./calpeek";
import type { Prep } from "@/lib/prep";
import { ClaudeInPlace } from "./claudenow";
import { claudeSentence, type ClaudeNow } from "@/lib/claudeline";
import { EndFocusSplit, type KeepOffer } from "./endfocus";
import { GRACE_CAP_MIN, graceMinutes, TimesUp } from "./timesup";
import { NoteLine, useNotedCount } from "./noteline";
import { AwayBar } from "./awaybar";
import { ReadLine, ReadPeek, useReadKey } from "./readpeek";
import type { ModeReading } from "@/lib/reading";

const TITLE: Record<string, string> = { focus: "You're in focus", away: "You're away", offline: "You're away", vacation: "Enjoy the time off" };

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
};
const span = (ms: number) => {
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
};

/** Focus, away, offline and vacation, Lovable-style: a calm full-screen guard with a live timer and one way out. */
export function Guard({ mode, startedAt, until, untilLabel, watched, held, peek, picks = [], working = null, small = [], quick = [], evening = false, claudeOn = 0, claudeDone = 0, claudeStuck = 0, prep = null, music = null, rest = { rest: [], more: 0, source: null }, owns = [], checked = null, meetings = [], prepNext = null, hands = {}, cnow = null, block = null, keep = null, place = null, reading = null, worth = false, goals = null, evenings = null }: { goals?: FocusGoals | null; /** "Four evenings free this week.", when free evenings are a goal. */ evenings?: string | null; /** Something came in that a catch-up would tell you. */ worth?: boolean; reading?: ModeReading | null; mode: string; startedAt: string; until: string | null; untilLabel: string | null; watched: number; interrupts: number; held: number; peek: PeekData; picks?: PickT[]; working?: WorkingT; small?: PickT[]; /** Away's Tasks sheet: short ones, even when suggestions on the screen are off. */ quick?: PickT[]; evening?: boolean; claudeOn?: number; claudeDone?: number; claudeStuck?: number; prep?: number | null; music?: Now | null; rest?: RestT; hands?: Record<string, import("@/lib/taskhand").TaskHand>; owns?: string[]; checked?: CheckedT | null; meetings?: PeekMeeting[]; prepNext?: { prep: Prep; lead: number } | null; cnow?: ClaudeNow | null; block?: import("./focusblock").BlockT | null; keep?: KeepOffer; place?: string | null }) {
  const now = useNow();
  const { stage, start, stop } = useHoldToPeek();
  const [ext, setExt] = useState(false);
  // Reading without leaving the mode (Dec 22): Away names the next one; Focus only has a link that opens the list.
  const [readAsk, setReadAsk] = useState(0);
  const [readOpen, setReadOpen] = useState(false);
  const toRead = reading?.first ?? null;
  // Ending the mode: everything but the button settles back while the brief loads, so the tap reads as taken.
  const [leaving, setLeaving] = useState<false | "end" | "away">(false);
  // Stepping away takes about a second. Still here after 8 means the screen is stuck, not the step: load it fresh.
  useEffect(() => { if (!leaving) return; const t = setTimeout(() => { if (leaving === "away") window.location.reload(); else setLeaving(false); }, 8000); return () => clearTimeout(t); }, [leaving]);
  // Focus to Away is the same screen with a new session, so it has to come back into view.
  useEffect(() => { setLeaving(false); }, [startedAt]);
  const focus = mode === "focus";
  // Away: one calm column, and one row at the bottom for tasks, Claude and reading (Paper Pa2G).
  const calm = mode === "away" || mode === "offline";
  const [bar, setBar] = useState<"" | "sheet" | "typing">("");
  const left = until ? new Date(until).getTime() - now : null;
  // When the time runs out with the app open, come back online: close out the mode, refresh the brief and open it.
  const router = useRouter();
  const ended = useRef(false);
  // A call with prep is coming and Focus will switch to the prep view: let that switch end focus instead.
  const [switching, setSwitching] = useState(false);
  const prepAt = prepNext ? new Date(prepNext.prep.start_at).getTime() - prepNext.lead * 60_000 : null;
  const prepFirst = focus && switching && prepAt !== null && until !== null && prepAt <= new Date(until).getTime() + 60_000;
  // A scheduled Focus never kicks you out (Kevin, Dec 11, Paper Pa1F): when its time is up the screen stays and asks.
  // Until he answers, Focus holds on 15 min at a time (never into the next call's buffer) for up to 2 hours.
  const askKey = `bm-timesup-${startedAt}`;
  const [askedAt, setAskedAt] = useState<number | null>(null);
  useEffect(() => { if (!focus) return; const v = Number(sessionStorage.getItem(askKey) ?? 0); if (v) setAskedAt(v); }, [askKey, focus]);
  const lastUntil = useRef(until);
  useEffect(() => {
    if (lastUntil.current === until) return;
    lastUntil.current = until;
    ended.current = false;
  }, [until]);
  const capped = askedAt != null && now - askedAt > GRACE_CAP_MIN * 60_000;
  useEffect(() => {
    if (left == null || left > 0 || ended.current || prepFirst) return;
    ended.current = true;
    if (!focus) { void autoRefresh("expired").catch(() => null).then(() => router.push("/brief?back")); return; }
    const at = askedAt ?? new Date(until!).getTime();
    if (askedAt == null) { sessionStorage.setItem(askKey, String(at)); setAskedAt(at); }
    const grace = Date.now() - at > GRACE_CAP_MIN * 60_000 ? null : graceMinutes(meetings, Date.now());
    if (grace) { const f = new FormData(); f.set("minutes", String(grace)); void keepFocus(f).catch(() => null).then(() => router.refresh()); }
  }, [left, router, prepFirst, focus, askedAt, askKey, until, meetings]);
  // Answered with Keep going: the timer runs again to the new end, and the question comes back then.
  const asking = focus && askedAt != null;
  const kept = () => { sessionStorage.removeItem(askKey); setAskedAt(null); };
  useReadKey(toRead ? () => { if (focus) { if (!asking) setReadAsk((n) => n + 1); } else router.push(`/read/${toRead.thread}`); } : null);
  const timed = (mode === "offline" || mode === "away") && !!untilLabel;
  const MODE = ({ focus: "Focus", away: "Away", offline: "Away", vacation: "Vacation" } as Record<string, string>)[mode] ?? "Away";
  const since = new Date(startedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
  const timerLabel = !focus ? `${MODE} · ${untilLabel ? `until ${untilLabel}` : `since ${since}`}` : focus ? `Focus${until && untilLabel ? ` · until ${untilLabel}` : ""}${prep != null && untilLabel ? ` · then ${prep} min before your call` : ""}` : timed ? "Back" : "Time away";
  const timer = !focus ? (left != null && left < 24 * 3600e3 ? fmt(left) : span(left != null ? left : now - new Date(startedAt).getTime())) : focus && left != null ? fmt(left) : focus ? span(now - new Date(startedAt).getTime()) : timed ? `Until ${untilLabel}` : span(now - new Date(startedAt).getTime());
  const label = mode === "focus" && left != null ? `Focus · ${fmt(left)} left` : timed ? `Away · back at ${untilLabel}` : mode === "vacation" && untilLabel ? `Vacation · until ${untilLabel}` : `${({ focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" } as Record<string, string>)[mode] ?? "Away"} · ${span(now - new Date(startedAt).getTime())}`;
  const night = (mode === "away" || mode === "offline") && evening;
  const [noted, bumpNoted] = useNotedCount(startedAt);
  const andNoted = noted ? ` and you noted ${noted}` : "";
  const waitFor = mode === "focus" ? (until ? untilLabel! : "focus ends") : (mode === "offline" || mode === "away") && untilLabel ? untilLabel : "you're back";
  return (
    <div className={`guard m-${mode}${stage !== "idle" ? " peeking" : ""}${leaving ? " leaving" : ""}${calm ? " calm" : ""}${bar ? ` ab-${bar}` : ""}`}>
      <Scene mode={mode} />
      <div className="g-veil" />
      <div className="g-in">
        {asking
          ? <div className={`g-timer g-tf t-${mode} tu-over`}><span>Focus · block ended {new Date(askedAt!).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })}</span><b>0:00</b></div>
          : <div className={`g-timer g-tf t-${mode}`}><span>{timerLabel}</span><b>{timer}</b></div>}
        {focus ? <FocusTask picks={picks} rest={rest} working={working} owns={owns} checked={checked} hands={hands} block={block} cnow={cnow} until={until} reading={reading} readAsk={readAsk} goals={goals} />
          : <h1 className="g-ttl">{(mode === "away" || mode === "offline") && evening ? "No work tonight." : TITLE[mode] ?? "You're away"}</h1>}
        {focus ? null : <p className="g-sub">{night && evenings ? evenings : night ? `Work waits for your ${untilLabel ? `${untilLabel} ` : "next "}brief.${peek.needs.length ? "" : " Nobody is waiting on you."}` : waitFor === "you're back" ? "Only what can't wait reaches you." : `Only what can't wait until ${waitFor} reaches you.`}</p>}
        {(mode === "away" || mode === "offline") && (small.length || checked) ? <SmallThing things={small} evening={evening} checked={checked} /> : null}
        {!focus && !calm && toRead ? <ReadLine item={toRead} onMore={() => setReadOpen(true)} /> : null}
        {calm || (focus && block) ? null /* the block lists Claude's part itself, plus one line for the rest */
          : focus && cnow && cnow.needs.length + cnow.moving.length > 0 ? <ClaudeInPlace now={cnow} where="focus" />
          : !focus && cnow && cnow.needs.length + cnow.moving.length > 0 ? (() => {
            const q = cnow.needs.filter((x) => x.kind === "question").length;
            const stuck = cnow.needs.filter((x) => x.kind === "failed").length;
            const all = cnow.needs.length + cnow.moving.length;
            return (
              <>
                <p className="g-claude"><span aria-hidden>✦</span> Claude is on {all === 1 ? "1 thing" : `${all} things`} for you{cnow.done ? ` · ${cnow.done} done` : ""} · {q || stuck ? "nothing urgent" : "nothing needs you"}.</p>
                {q ? <p className="g-claude2">{q === 1 ? "One left a question that can wait." : `${q} left questions that can wait.`} You&apos;ll see {q === 1 ? "it" : "them"} first in your brief.</p>
                  : stuck ? <p className="g-claude2">{stuck === 1 ? "One couldn't finish." : `${stuck} couldn't finish.`} It&apos;s in your brief.</p> : null}
              </>
            );
          })()
          : claudeOn > 0 || claudeDone > 0 ? (
          <p className="g-claude"><span aria-hidden>✦</span> {claudeOn > 0 ? `Claude is on ${claudeOn === 1 ? "1 thing" : `${claudeOn} things`} for you` : "Claude finished what you handed off"}{claudeOn > 0 && claudeDone > 0 ? ` · ${claudeDone} done` : ""} · {claudeStuck > 0 ? `${claudeStuck} couldn't finish, it's in your brief` : "nothing needs you"}. Results wait until {focus ? "focus ends" : "you're back"}.</p>
        ) : null}
        {music ? <MusicLine mode={mode} now={music} /> : null}
        {asking ? <TimesUp meetings={meetings} now={now} untilLabel={left != null && left > 0 ? untilLabel : null} holding={left != null && left > 0} capped={capped} prepLead={prepNext?.lead ?? null} onKept={kept} /> : null}
        {focus && prepNext ? <PrepSwitch prep={prepNext.prep} lead={prepNext.lead} onSwitchAt={setSwitching} /> : null}
        {asking ? null : <div className="g-acts">
          <div className="g-pair">
            {calm ? null : <HoldButton mode={mode} start={start} stop={stop} />}
            {focus ? <EndFocusSplit keep={keep} place={place} onPick={setLeaving} />
              : <form action={setMode} onSubmit={() => setLeaving("end")}><input type="hidden" name="mode" value="" />{worth ? <input type="hidden" name="then" value="brief" /> : null}<BackButton label={worth ? CATCH_UP : "I'm back"} /></form>}
          </div>
          {/* Extend only makes sense for a timed mode; "until I return" has no end time to push. */}
          {focus && (until || toRead) ? (
            <div className="g-more">
            {until ? <div className="g-extw">
              <button type="button" className="g-extt" aria-expanded={ext} onClick={() => setExt(!ext)}>
                Extend<svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d={ext ? "M18 15l-6-6-6 6" : "M6 9l6 6 6-6"} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              {ext ? (
                <>
                  <div className="g-ext">
                    {[15, 30, 60].map((m) => (
                      <form action={extendMode} key={m} onSubmit={() => setExt(false)}><input type="hidden" name="minutes" value={m} /><button type="submit" className={prep != null && m > prep ? "late" : ""}>+{m === 60 ? "1 hour" : `${m} min`}</button></form>
                    ))}
                  </div>
                  {prep != null && [15, 30, 60].some((m) => m > prep) ? <p className="g-extn">+{[15, 30, 60].find((m) => m > prep) === 60 ? "1 hour" : `${[15, 30, 60].find((m) => m > prep)} min`} runs into your call</p> : null}
                </>
              ) : null}
            </div> : null}
            {toRead && !ext ? <button type="button" className="g-extt g-read" onClick={() => setReadAsk((n) => n + 1)}>Read something<kbd>R</kbd></button> : null}
            </div>
          ) : null}
        </div>}
        {asking ? null : focus
          ? <p className="g-foot">Since {new Date(startedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }).replace(/ [AP]M$/, "")} I&apos;ve held {held} {held === 1 ? "thing" : "things"}{andNoted}. Only what can&apos;t wait{until ? ` until ${untilLabel}` : ""} gets through.</p>
          : calm ? (
            <>
              <p className="g-foot">{awayLine({ held, worth, came: watched > 0 || peek.keptN > 0 })}</p>
              <div className="g-peek"><HoldButton mode={mode} start={start} stop={stop} /></div>
            </>
          )
          : <p className="g-foot">{awayFoot({ mode, startedAt, held, worth, came: watched > 0 || peek.keptN > 0, noted, now })}</p>}
      </div>
      {calm ? <AwayBar mode={mode} until={until} evening={evening} meetings={meetings} quick={quick} rest={rest.rest} cnow={cnow} checked={checked} onRead={reading && toRead ? () => setReadOpen(!readOpen) : null} onState={setBar} session={startedAt} />
        : focus && !asking ? <NoteLine mode={mode} until={until} evening={evening} meetings={meetings} onCount={bumpNoted} /> : null}
      {!focus && reading && toRead && stage === "idle" ? <ReadPeek reading={reading} mode={mode} open={readOpen} setOpen={setReadOpen} /> : null}
      {stage === "idle" && !bar ? <CalendarPeek meetings={meetings} /> : null}
      <PeekView mode={mode} stage={stage} data={peek} label={label} waitFor={waitFor} small={(mode === "away" || mode === "offline") && small.length ? small[0].title : null} claude={cnow ? claudeSentence(cnow) : null} />
    </div>
  );
}
