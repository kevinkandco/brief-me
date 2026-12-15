"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ItemPanel, PanelSection } from "./itempanel";
import { DelegatePanel } from "./delegate";
import { addToPrepAction, askPrepAction } from "./actions";
import type { Prep } from "@/lib/prep";
import "./prep.css";

/**
 * Meeting prep (Paper "Meeting prep (Dec 10)", Pa13). The prep the check-in built from the user's own sources,
 * shown in the shared right panel (A, E), with Listen (voiced on first play), Ask Claude about this call (G),
 * and Can't make it (H: hand the prep to a teammate, or a note asking to move it that you send yourself).
 */

const TZ = "America/Los_Angeles";
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
/** "4:05 PM" today, "yesterday 4:05 PM", or "Mon 4:05 PM", so an old prep never reads as fresh. */
export function builtWhen(iso: string, now = Date.now()) {
  const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
  const t = new Date(iso).getTime();
  if (day(t) === day(now)) return clock(iso);
  if (day(t) === day(now - 86_400_000)) return `yesterday ${clock(iso)}`;
  return `${new Date(t).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })} ${clock(iso)}`;
}
const mins = (p: Prep) => (p.end_at ? Math.round((new Date(p.end_at).getTime() - new Date(p.start_at).getTime()) / 60_000) : null);
const first = (n: string) => n.trim().split(/\s+/)[0];
const initials = (n: string) => n.trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const SRC: Record<string, string> = { gmail: "Gmail", email: "Gmail", slack: "Slack", notion: "Notion", granola: "Granola", calendar: "Calendar", sunsama: "Sunsama", drive: "Drive", docs: "Docs" };
const src = (s?: string | null) => (s ? SRC[s.toLowerCase()] ?? s : null);

/** Rough listening time: the audio script runs about 150 words a minute. */
export function listenMin(p: Prep) {
  const b = p.brief;
  const words = JSON.stringify([b.about, b.sections, b.people, b.bring_up, b.heads_up, b.last_notes?.summary, b.mine, b.open_with, b.bring]).split(/\s+/).length * 0.55;
  return Math.max(1, Math.round(words / 150));
}

export function prepState(p: Prep, now = Date.now()): "ready" | "nothing" | "started" {
  if (new Date(p.start_at).getTime() <= now) return "started";
  return p.nothing_new ? "nothing" : "ready";
}

function Chip({ s, url }: { s?: string | null; url?: string | null }) {
  const name = src(s);
  if (!name) return null;
  return url ? <a className="pp-chip" href={url} target="_blank" rel="noreferrer">{name}</a> : <span className="pp-chip">{name}</span>;
}

/** Play the prep. The first press voices it (a few seconds), so the button says so. */
export function PrepListen({ id, minutes, small = false, onLine, src, label = "Listen" }: { id: string; minutes: number; small?: boolean; onLine?: (playing: boolean) => void; src?: string; label?: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "paused" | "error">("idle");
  const [t, setT] = useState(0);
  const [d, setD] = useState(0);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  useEffect(() => { onLine?.(state === "playing" || state === "paused" || state === "loading"); }, [state, onLine]);
  const play = () => {
    const a = ref.current;
    if (!a) return;
    if (state === "playing") { a.pause(); return; }
    if (state === "idle" || state === "error") setState("loading");
    a.play().catch(() => setState("error"));
  };
  return (
    <span className={`pp-listen${small ? " small" : ""}${state !== "idle" ? " on" : ""}`}>
      <audio ref={ref} src={src ?? `/audio/prep/${id}`} preload="none"
        onPlaying={() => setState("playing")} onPause={() => setState((s) => (s === "loading" ? s : "paused"))}
        onEnded={() => { setState("idle"); setT(0); }} onError={() => setState("error")}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setD(e.currentTarget.duration)} />
      {state === "idle" ? (
        <button type="button" className="pp-pill" onClick={play}><Play /> {label} · {minutes} min</button>
      ) : (
        <span className="pp-player">
          <button type="button" className="pp-pp" aria-label={state === "playing" ? "Pause" : "Play"} onClick={play}>{state === "playing" ? <Pause /> : <Play />}</button>
          <span className="pp-bar" onClick={(e) => { const a = ref.current; if (!a || !d) return; const r = e.currentTarget.getBoundingClientRect(); a.currentTime = ((e.clientX - r.left) / r.width) * d; }}>
            <i style={{ width: d ? `${(t / d) * 100}%` : "0%" }} />
          </span>
          <span className="pp-t">{state === "loading" ? "Voicing…" : state === "error" ? "Couldn't play" : `${fmt(t)} / ${fmt(d || minutes * 60)}`}</span>
          <button type="button" className="pp-x" aria-label="Stop" onClick={() => { ref.current?.pause(); if (ref.current) ref.current.currentTime = 0; setState("idle"); }}>✕</button>
        </span>
      )}
    </span>
  );
}
const Play = () => <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>;
const Pause = () => <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" /></svg>;

/** The sections, in the order of the Paper panel. */
export function PrepBody({ p }: { p: Prep }) {
  const b = p.brief;
  const [open, setOpen] = useState<number | null>((b.people ?? []).findIndex((x) => x.mind || x.heads_up));
  const [srcOpen, setSrcOpen] = useState(false);
  const st = prepState(p);
  if (p.nothing_new) {
    return (
      <PanelSection label="Nothing new to prep">
        <p className="pp-p">{p.checked ? `I checked ${p.checked} and found nothing new with these people.` : "Nothing new came up with these people since last time."}</p>
        {b.last_notes?.url ? <p className="pp-p mute">Last time&apos;s notes: <a href={b.last_notes.url} target="_blank" rel="noreferrer">{b.last_notes.when ?? "open"}{b.last_notes.source ? ` · ${src(b.last_notes.source)}` : ""} ↗</a></p> : null}
      </PanelSection>
    );
  }
  const counts = Object.entries((b.sources ?? []).reduce<Record<string, number>>((m, s) => { const k = src(s.source) ?? "Other"; m[k] = (m[k] ?? 0) + 1; return m; }, {}));
  const bring = [...(b.sections?.length ? [] : b.bring_up ?? []), ...(b.mine ?? []).map((text) => ({ text, source: b.sections?.length ? null : "You added", url: null }))];
  const heads = [...(b.heads_up ?? []), ...(b.people ?? []).filter((x) => x.heads_up).map((x) => ({ text: `${first(x.name)}: ${x.heads_up}`, source: null, url: null }))];
  return (
    <>
      {st === "started" ? (
        <p className="pp-started">Started {clock(p.start_at)}. {b.notes_by ? `${b.notes_by} is taking notes. When it's done I'll pull them into your next brief, with anything you agreed to.` : "Notes and anything you agreed to will land in your next brief."}</p>
      ) : null}
      {b.about ? <p className="pp-lede">{b.about}</p> : null}
      {b.last_notes?.summary && !b.sections?.length ? (
        <p className="pp-p mute">Last time{b.last_notes.when ? ` (${b.last_notes.when})` : ""}: {b.last_notes.summary} <Chip s={b.last_notes.source} url={b.last_notes.url} /></p>
      ) : null}
      {(b.sections ?? []).map((sec, i) => (
        <PanelSection key={i} label={sec.title} rule>
          <ul className="pp-items">{sec.items.map((x, j) => (
            <li key={j}>{x.label ? <b>{x.label.replace(/:$/, "")}:</b> : null} {x.text} <Chip s={x.source} url={x.url} /></li>
          ))}</ul>
        </PanelSection>
      ))}
      {b.open_with || b.bring ? (
        <div className="pp-howto">
          {b.open_with ? <p><span>Open with</span>{b.open_with}</p> : null}
          {b.bring ? <p><span>Bring</span>{b.bring.replace(/^bring:?\s*/i, "")}</p> : null}
        </div>
      ) : null}
      {b.people?.length ? (
        <PanelSection label={`Who's coming · ${b.people.length}`} rule>
          <ul className="pp-people">
            {b.people.map((x, i) => (
              <li key={i} className={open === i ? "open" : ""}>
                <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
                  <span className="pp-av">{initials(x.name)}</span>
                  <span className="pp-pn"><b>{x.name}</b><span>{[x.who, x.link, x.last ? `last talked ${x.last}` : null].filter(Boolean).join(" · ")}</span></span>
                  {x.mind || x.heads_up ? <span className="pp-car" aria-hidden>{open === i ? "−" : "+"}</span> : null}
                </button>
                {open === i && (x.mind || x.heads_up) ? (
                  <dl className="pp-more">
                    {x.mind ? <div><dt>On their mind</dt><dd>{x.mind}</dd></div> : null}
                    {x.heads_up ? <div><dt className="warn">Heads up</dt><dd>{x.heads_up}</dd></div> : null}
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
        </PanelSection>
      ) : null}
      {b.unknown?.length ? <p className="pp-p mute pp-unknown">{b.unknown.join(" ")}</p> : null}
      {bring.length && (!b.sections?.length || b.mine?.length) ? (
        <PanelSection label={b.sections?.length ? "You added" : "Worth bringing up"} rule>
          <ul className="pp-lines">{bring.map((x, i) => <li key={i}><span className="pp-ar" aria-hidden>→</span><span>{x.text} <Chip s={x.source} url={x.url} /></span></li>)}</ul>
        </PanelSection>
      ) : null}
      {heads.length && !b.sections?.length ? (
        <PanelSection label="Heads up" rule>
          <ul className="pp-lines warn">{heads.map((x, i) => <li key={i}><span className="pp-ar" aria-hidden>!</span><span>{x.text} <Chip s={x.source} url={x.url} /></span></li>)}</ul>
        </PanelSection>
      ) : null}
      {b.open?.length ? (
        <PanelSection label="Open with them" rule>
          <ul className="pp-open">{b.open.map((o, i) => (
            <li key={i}><span className={`pp-owe ${o.owes}`}>{o.owes === "you" ? "You owe" : "They owe"}</span><span>{o.text}</span>{o.url ? <a className="pp-chip" href={o.url} target="_blank" rel="noreferrer">Open</a> : null}</li>
          ))}</ul>
        </PanelSection>
      ) : null}
      {b.previous?.url ? (
        <p className="pp-prev"><a href={b.previous.url} target="_blank" rel="noreferrer">View previous meeting{b.previous.title ? `: ${b.previous.title}` : ""}{b.previous.when ? ` (${b.previous.when})` : ""} ↗</a></p>
      ) : null}
      {b.sources?.length ? (
        <PanelSection label="From your sources" rule aside={<button type="button" onClick={() => setSrcOpen(!srcOpen)}>{srcOpen ? "Hide" : "Show"}</button>}>
          <p className="pp-p mute">{counts.map(([k, n]) => `${n} ${k}`).join(" · ")}</p>
          {srcOpen ? <ul className="pp-srcs">{b.sources.map((s, i) => <li key={i}><Chip s={s.source} /> {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title ?? "Open"} ↗</a> : <span>{s.title}</span>}</li>)}</ul> : null}
        </PanelSection>
      ) : null}
      <p className="pp-foot">Built from your {counts.length ? counts.map(([k]) => k).join(", ") : "sources"}{p.checked ? ` (checked ${p.checked.replace(/^checked\s+/i, "")})` : ""}. Updated {builtWhen(p.built_at)}.</p>
    </>
  );
}

/** Ask Claude about this call (G). Answers come from this prep and open items with these people. */
export function AskPrep({ id, onPrep }: { id: string; onPrep?: (p: Prep) => void }) {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<{ q: string; a?: string; err?: string; added?: boolean }[]>([]);
  const [busy, start] = useTransition();
  const ask = (question: string, replace?: number) => start(async () => {
    const r = await askPrepAction(id, question);
    setTurns((t) => {
      const next = [...t];
      const turn = { q: question, a: r.answer, err: r.ok ? undefined : r.error };
      if (replace !== undefined) next[replace] = turn; else next.push(turn);
      return next;
    });
  });
  return (
    <div className="pp-ask">
      {turns.map((t, i) => (
        <div key={i} className="pp-turn">
          <p className="pp-q">{t.q}</p>
          {t.a ? <p className="pp-a">{t.a}</p> : t.err ? <p className="pp-a err">{t.err}</p> : null}
          {t.a ? (
            <div className="pp-tacts">
              <button type="button" disabled={t.added || busy} onClick={() => start(async () => { const p = await addToPrepAction(id, t.a!); if (p) onPrep?.(p); setTurns((x) => x.map((y, j) => (j === i ? { ...y, added: true } : y))); })}>{t.added ? "Added to prep" : "Add to prep"}</button>
              <button type="button" disabled={busy} onClick={() => ask(t.q, i)}>Try again</button>
            </div>
          ) : null}
        </div>
      ))}
      <form className="pp-askf" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (!v) return; setQ(""); ask(v); }}>
        <span aria-hidden>✦</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={busy ? "Thinking…" : "Ask Claude about this call"} disabled={busy} />
        {!turns.length ? <button type="button" className="pp-sugg" onClick={() => ask("Draft how I open the call")} disabled={busy}>Draft my opener</button> : null}
      </form>
    </div>
  );
}

/** Can't make it (H): hand the prep to a teammate, or a note asking to move it that you send from your own mail. */
function StandIn({ p, onTeammate }: { p: Prep; onTeammate: () => void }) {
  const org = p.brief.organizer?.name ?? p.brief.people?.[0]?.name;
  const to = p.brief.organizer?.email ?? p.brief.people?.find((x) => x.email)?.email ?? "";
  const subject = `Moving ${p.title}?`;
  const day = new Date(p.start_at).toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
  const body = `Hi ${org ? first(org) : "there"},\n\nSomething came up and I can't make ${day} at ${clock(p.start_at)}. Could we move it? Later this week works on my side, or send a time that suits you.\n\nSorry for the shuffle.\n\nKevin`;
  const href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <PanelSection label="Can't make it?" rule>
      <div className="pp-stand">
        {p.loop_id ? (
          <button type="button" className="pp-opt" onClick={onTeammate}>
            <b>Send someone from your team</b><span>They get this prep with your note. Nothing goes out until you press send.</span>
          </button>
        ) : null}
        <a className="pp-opt" href={href} target="_blank" rel="noreferrer">
          <b>Ask {org ? first(org) : "them"} to move it</b><span>Opens a short note in your mail. You send it.</span>
        </a>
      </div>
    </PanelSection>
  );
}

/** The prep in the shared right panel (desktop) or tall sheet (phone). */
export function PrepPanel({ prep: initial, onClose }: { prep: Prep; onClose: () => void }) {
  const [p, setP] = useState(initial);
  const [stand, setStand] = useState(false);
  const [hand, setHand] = useState(false);
  useEffect(() => setP(initial), [initial]);
  const st = prepState(p);
  const m = mins(p);
  const now = Date.now();
  const inMin = Math.round((new Date(p.start_at).getTime() - now) / 60_000);
  if (hand && p.loop_id) return <DelegatePanel loopId={p.loop_id} onClose={() => setHand(false)} />;
  const people = p.brief.people?.length ?? 0;
  return (
    <ItemPanel
      onClose={onClose}
      label={`Prep for ${p.title}`}
      eyebrow={<>Meeting prep · {st === "started" ? `Started ${clock(p.start_at)}` : st === "nothing" ? "Nothing new" : <><i className="pp-dot" aria-hidden /> Ready {builtWhen(p.built_at)}</>}</>}
      tone={st === "ready" ? "green" : undefined}
      title={p.title}
      lede={[`${clock(p.start_at)}${m ? ` · ${m} min` : ""}`, people ? `${people + 1} people` : null, p.brief.notes_by ? `${p.brief.notes_by} takes notes` : null, st !== "started" && inMin < 120 ? `in ${inMin} min` : null].filter(Boolean).join(" · ")}
      openHref={p.event_url}
      openLabel="Calendar"
      footer={
        <div className="pp-footbar">
          {!p.nothing_new ? <PrepListen id={p.id} minutes={listenMin(p)} /> : null}
          {p.join_url && st !== "started" ? <a className={`pp-join${inMin <= 15 ? " now" : ""}`} href={p.join_url} target="_blank" rel="noreferrer">Join</a> : null}
          {st !== "started" ? <button type="button" className="pp-cant" onClick={() => setStand(!stand)}>{stand ? "Never mind" : "Can't make it?"}</button> : null}
        </div>
      }
    >
      {stand ? <StandIn p={p} onTeammate={() => setHand(true)} /> : null}
      <PrepBody p={p} />
      {!p.nothing_new ? <AskPrep id={p.id} onPrep={setP} /> : null}
    </ItemPanel>
  );
}

/** Opens the panel from ?prep=<id> on any page (home row, Calendar row, Focus peek), and closes back to the page. */
export function PrepFromQuery({ preps }: { preps: Prep[] }) {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const id = sp.get("prep");
  const p = id ? preps.find((x) => x.id === id) : null;
  if (!p) return null;
  return <PrepPanel prep={p} onClose={() => router.replace(path, { scroll: false })} />;
}
