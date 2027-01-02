"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ItemPanel, PanelFacts, PanelSection } from "./itempanel";
import {
  anotherWeekAction, searchSourcesAction, closeDelegateAction, draftNudgeForAction, dropDelegateAction, editDelegateAction, followUpAction,
  openDelegateAction, sendDelegateAction, takeBackAction, waitLongerAction,
} from "./actions";
import type { PanelData, Person, Channel } from "@/lib/delegate";
import "./delegate.css";

/**
 * Hand an item to a person who never opens Brief Me (Paper Pa10, A + E).
 * Draft: who (suggested, with the reason), Kevin's note in his words, how it reaches them, when to check back. Send is the only way out.
 * After: what came back, sorted (looks done / asked you / quiet / moving), and the one or two taps that fit.
 */

const firstName = (n?: string | null) => (n ?? "").trim().split(/\s+/)[0] || "them";
const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
const full = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const CH: Record<Channel, string> = { email: "Email, from you", missive: "Missive, assigned to them" };

function at9(d: Date) { const x = new Date(d); x.setHours(9, 0, 0, 0); return x; }
function workdays(n: number) {
  const d = new Date(); let left = n;
  while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) left--; }
  return at9(d);
}
function friday() {
  const d = new Date(); const add = ((5 - d.getDay() + 7) % 7) || 7; d.setDate(d.getDate() + add); return at9(d);
}
const sameDay = (a: Date, b?: string | null) => !!b && new Date(b).toDateString() === a.toDateString();

export function DelegatePanel({ loopId, onClose, onSent, person, from, backLabel }: {
  loopId: string; onClose: () => void; onSent?: (to: string) => void;
  /** Start with this person (triage's suggestion) instead of letting the planner pick. */
  person?: Person | null;
  /** Eyebrow when opened over another view, e.g. "From triage · 3 of 8". */
  from?: string;
  /** Label for the quiet way out, e.g. "Back to triage". Defaults to "Not now". */
  backLabel?: string;
}) {
  const router = useRouter();
  const [d, setD] = useState<PanelData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();
  const [sent, setSent] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [oName, setOName] = useState("");
  const [oEmail, setOEmail] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [replyKind, setReplyKind] = useState<"email" | "text">("email");
  const [copied, setCopied] = useState(false);
  const [swap, setSwap] = useState(false);
  const [paste, setPaste] = useState("");
  const [results, setResults] = useState<{ source: string; label: string; items: { title: string; url: string; source: "notion" | "gmail" | "link"; detail: string | null }[] }[] | null>(null);
  const [searching, startSearch] = useTransition();

  useEffect(() => {
    let live = true;
    openDelegateAction(loopId, person ?? null).then((r) => {
      if (!live) return;
      if (r.ok) {
        setD(r.data); setNote(r.data.note);
        // Typed "have Kelsey…" but Kelsey isn't someone I know yet: ask for her email once, it's remembered after.
        const named = r.data.typed && !r.data.person ? r.data.title.match(/^Ask (\S+)/)?.[1] : null;
        if (named) { setOther(true); setOName(named); }
      } else setErr(r.error);
    });
    return () => { live = false; };
  }, [loopId]);

  const apply = (r: { ok: boolean; data?: PanelData; error?: string }) => {
    if (r.ok && r.data) { setD(r.data); setNote(r.data.note); setErr(null); } else if (!r.ok) setErr(r.error ?? "That didn't work");
  };
  const edit = (e: Parameters<typeof editDelegateAction>[1]) => d && start(async () => apply(await editDelegateAction(d.id, e)));
  const after = (fn: () => Promise<{ ok: boolean; error?: string }>, close = true) => start(async () => {
    const r = await fn();
    if (!r.ok) { setErr(r.error ?? "That didn't work"); return; }
    router.refresh();
    if (close) onClose();
  });

  if (!d) {
    return (
      <ItemPanel onClose={onClose} eyebrow={from ?? "Hand to a person"} title={err ? "Couldn't get this ready" : "Getting it ready…"} label="Hand to a person">
        <p className="ip-note">{err ?? "Finding what to send with it and writing a note in your words. Nothing goes out until you tap Send."}</p>
      </ItemPanel>
    );
  }

  // ---------- just sent ----------
  if (sent) {
    return (
      <ItemPanel onClose={onClose} eyebrow="Handed off" tone="green" title={`Sent to ${sent}`}
        lede={`It's in Waiting on others now. I'll read what ${sent} sends back and only bring it to you when it looks done, they ask you something, or it goes quiet.`}
        footer={<button type="button" className="primary" onClick={onClose}>Done</button>} />
    );
  }

  // ---------- draft (Paper A) ----------
  if (d.state === "draft") {
    const who = d.person;
    const picks = [...(who ? [who] : []), ...d.candidates.filter((c) => c.name !== who?.name)].slice(0, 5);
    const quiet = d.quiet_at ? new Date(d.quiet_at) : null;
    const opts: [string, Date][] = [["Tomorrow", workdays(1)], ["In 2 days", workdays(2)], ["Friday", friday()]];
    const saveNote = () => { if (note !== d.note) edit({ note }); };
    const pick = (p: Person) => { setOther(false); if (p.name !== who?.name) edit({ person: p }); };
    return (
      <ItemPanel
        onClose={onClose}
        label="Hand to a person"
        eyebrow={from ?? "Hand to a person"}
        title={d.title}
        lede={d.why_them}
        footer={
          <>
            <button type="button" className="primary" disabled={busy || !who || !note.trim()}
              onClick={() => start(async () => {
                if (note !== d.note) { const r = await editDelegateAction(d.id, { note }); if (!r.ok) { setErr(r.error); return; } }
                const r = await sendDelegateAction(d.id);
                if (!r.ok) { setErr(r.error); return; }
                setSent(r.to); onSent?.(r.to); router.refresh();
              })}>
              {busy ? "Working…" : who ? `Send to ${firstName(who.name)}` : "Pick who"}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => after(() => dropDelegateAction(d.id))}>{backLabel ?? "Not now"}</button>
            <span className="sp" />
            <span className="hint">Nothing goes out until you tap Send</span>
          </>
        }
      >
        <PanelSection label="Who">
          <div className="dg-who">
            {picks.map((p) => (
              <button key={p.name} type="button" className={`dg-chip${p.name === who?.name ? " on" : ""}`} aria-pressed={p.name === who?.name} disabled={busy} onClick={() => pick(p)}>
                {p.name}
              </button>
            ))}
            <button type="button" className={`dg-chip${other ? " on" : ""}`} onClick={() => setOther((o) => !o)}>Someone else</button>
          </div>
          {other ? (
            <div className="dg-other">
              <input placeholder="Name" value={oName} onChange={(e) => setOName(e.target.value)} />
              <input placeholder="Email" type="email" value={oEmail} onChange={(e) => setOEmail(e.target.value)} />
              <button type="button" className="ghost" disabled={busy || !oName.trim() || !/\S+@\S+\.\S+/.test(oEmail)}
                onClick={() => pick({ name: oName.trim(), email: oEmail.trim().toLowerCase(), missive_id: null, note: null })}>Use</button>
            </div>
          ) : null}
          {who?.note ? <p className="ip-note">{who.note}</p> : null}
        </PanelSection>

        {d.state === "draft" ? (
          <PanelSection label={d.found?.chosen ? `I found this to send ${who ? firstName(who.name) : "them"}` : "What goes with it"}
            aside={d.found?.chosen ? <button type="button" onClick={() => setSwap((x) => !x)}>{swap ? "Keep this one" : "Not this one"}</button> : null}>
            {d.found?.chosen ? (
              <a className="dg-found" href={d.found.chosen.url} target="_blank" rel="noreferrer">
                <span className={`dg-src ${d.found.chosen.source}`} aria-hidden>{d.found.chosen.source === "notion" ? "N" : d.found.chosen.source === "gmail" ? "M" : "↗"}</span>
                <span className="dg-ft"><b>{d.found.chosen.title}</b><span>{[d.found.chosen.detail, d.found.why].filter(Boolean).join(" · ")}</span></span>
              </a>
            ) : (
              <p className="ip-note">{d.typed ? "I didn't find a page or email for this. Search below, paste a link, or send it as is." : "Nothing extra goes with it. Search if a page or email should."}</p>
            )}
            {!d.found?.chosen || swap ? (
              <div className="dg-swap">
                {(d.found?.others ?? []).map((o) => (
                  <button key={o.url} type="button" className="dg-alt" disabled={busy} onClick={() => { setSwap(false); edit({ link: o.url }); }}>
                    <b>{o.title}</b><span>{[o.detail, o.skipped].filter(Boolean).join(" · ")}</span>
                  </button>
                ))}
                <form className="dg-other" onSubmit={(e) => {
                  e.preventDefault();
                  const q = paste.trim();
                  if (!q) return;
                  if (/^https?:\/\//.test(q)) { setSwap(false); setPaste(""); setResults(null); edit({ link: q }); return; }
                  startSearch(async () => { const r = await searchSourcesAction(q); if (r.ok) setResults(r.groups); else setErr(r.error); });
                }}>
                  <input placeholder="Search Notion and Gmail, or paste a link" value={paste} onChange={(e) => setPaste(e.target.value)} />
                  <button type="submit" className="ghost" disabled={busy || searching || !paste.trim()}>{searching ? "Searching…" : /^https?:\/\//.test(paste.trim()) ? "Use" : "Search"}</button>
                  {d.found?.chosen ? <button type="button" className="ghost" disabled={busy} onClick={() => { setSwap(false); edit({ link: null }); }}>No link</button> : null}
                </form>
                {results ? results.map((g) => (
                  <div key={g.source} className="dg-group">
                    <span className="dg-gh">{g.label}{g.items.length ? ` · ${g.items.length}` : ""}</span>
                    {g.items.length ? g.items.map((o) => (
                      <button key={o.url} type="button" className="dg-alt" disabled={busy} onClick={() => { setSwap(false); setResults(null); setPaste(""); edit({ link: o.url, pick: o }); }}>
                        <b>{o.title}</b>{o.detail ? <span>{o.detail}</span> : null}
                      </button>
                    )) : <span className="dg-none">{g.source === "notion" ? "Nothing Brief Me can see in Notion" : "No matches"}</span>}
                  </div>
                )) : null}
              </div>
            ) : d.found.others.length ? (
              <p className="ip-note">Also looked at {d.found.others.slice(0, 2).map((o) => `${o.title}${o.skipped ? ` (${o.skipped})` : ""}`).join(" and ")}.</p>
            ) : null}
            {d.found?.chosen?.source === "notion" ? (
              <p className="dg-warn">Notion pages only open for people you&apos;ve shared them with. If {who ? firstName(who.name) : "they"} can&apos;t open it yet, <a href={d.found.chosen.url} target="_blank" rel="noreferrer">share it in Notion ↗</a> before you send.</p>
            ) : null}
          </PanelSection>
        ) : null}

        <PanelSection label="Your note" aside="in your words, from you">
          <textarea className="dg-note" rows={5} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} />
          <p className="ip-note">{d.goes_with ? `${d.goes_with}. ` : ""}Your own notes and anything private stay out. No mention of Brief Me.</p>
        </PanelSection>

        <PanelSection label="Reaches them in">
          {d.channels.length > 1 ? (
            <div className="ip-seg">
              {d.channels.map((c) => (
                <button key={c} type="button" aria-pressed={d.channel === c} disabled={busy} onClick={() => edit({ channel: c })}>{CH[c]}</button>
              ))}
            </div>
          ) : (
            <p className="dg-line">{d.channels[0] ? CH[d.channels[0]] : who ? `I don't have an email for ${firstName(who.name)}` : "Pick who first"}</p>
          )}
          {!d.missive_ready && who ? <p className="ip-note">Missive (assign + note) turns on once a Missive API token is added. Email works now.</p> : null}
        </PanelSection>

        <PanelSection label="Then">
          <PanelFacts rows={[
            ["Done when", d.done_when ?? "They say it's done", true],
            ["If quiet", (
              <span className="ip-seg dg-quiet" key="q">
                {opts.map(([l, t]) => (
                  <button key={l} type="button" aria-pressed={sameDay(t, d.quiet_at)} disabled={busy} onClick={() => edit({ quiet_at: t.toISOString() })}>{l}</button>
                ))}
              </span>
            )],
            ["Then", (
              <span className="ip-seg dg-quiet" key="n">
                <button type="button" aria-pressed={d.nudge_auto > 0} disabled={busy} onClick={() => edit({ nudge_auto: 2 })}>I nudge, up to twice</button>
                <button type="button" aria-pressed={d.nudge_auto === 0} disabled={busy} onClick={() => edit({ nudge_auto: 0 })}>Ask me first</button>
              </span>
            )],
            ["", quiet ? (d.nudge_auto > 0
              ? `If nothing comes back by ${when(d.quiet_at)}, I nudge ${who ? firstName(who.name) : "them"} in your words, the same way it went. Still quiet after two, it comes back to you.`
              : `I'll draft a nudge for you ${when(d.quiet_at)} if nothing comes back.`) : null],
          ]} />
        </PanelSection>
        {err ? <p className="dg-err">{err}</p> : null}
      </ItemPanel>
    );
  }

  // ---------- after it's out (Paper E) ----------
  const name = firstName(d.person?.name);
  const tone = d.state === "looks_done" ? "green" : d.state === "asked" || d.state === "quiet" ? "now" : undefined;
  const status: Record<string, string> = {
    sent: d.nudges_sent ? `Nudged ${d.nudges_sent === 1 ? "once" : "twice"}${d.nudge_auto > d.nudges_sent ? `, ${d.nudge_auto - d.nudges_sent} more if quiet` : ""}` : `Sent ${when(d.sent_at)} · nothing back yet`,
    moving: `${name} is on it`,
    looks_done: "Looks done · you close it",
    asked: `${name} asked you something`,
    quiet: "Gone quiet",
    closed: "Closed",
    taken_back: "You took it back",
  };
  const send = (text: string) => after(() => followUpAction(d.id, text), false);
  const nudge = (style: "nudge" | "firmer" | "text") => start(async () => {
    const r = await draftNudgeForAction(d.id, style);
    if (r.ok) { setReplyKind(style === "text" ? "text" : "email"); setCopied(false); setReply(r.text); } else setErr(r.error ?? "Couldn't draft it");
  });
  const live = !["closed", "taken_back", "cancelled"].includes(d.state);

  const footer = !live ? (
    <button type="button" className="ghost" onClick={onClose}>Close</button>
  ) : d.state === "looks_done" ? (
    <>
      <button type="button" className="primary" disabled={busy} onClick={() => after(() => closeDelegateAction(d.id))}>Close it</button>
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => waitLongerAction(d.id))}>Not yet</button>
      <span className="sp" />
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => takeBackAction(d.id))}>Take it back</button>
    </>
  ) : d.state === "quiet" ? (
    <>
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => takeBackAction(d.id))}>Take it back</button>
    </>
  ) : (
    <>
      <button type="button" className="ghost" disabled={busy} onClick={() => nudge("nudge")}>Nudge now</button>
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => closeDelegateAction(d.id))}>Close it</button>
      <span className="sp" />
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => takeBackAction(d.id))}>Take it back</button>
    </>
  );

  return (
    <ItemPanel onClose={onClose} label="Handed off" eyebrow={`Waiting on ${name} · ${status[d.state] ?? d.state}`} tone={tone}
      title={d.waiting_title ?? d.title} lede={d.state === "sent" ? null : d.signal} footer={footer}>
      {d.state === "asked" && d.question ? (
        <PanelSection label={`${name} asked`}>
          <p className="dg-q">{d.question}</p>
          {d.answers?.length ? (
            <div className="dg-who">
              {d.answers.map((a) => <button key={a} type="button" className="dg-chip" disabled={busy} onClick={() => send(a)}>{a}</button>)}
              <button type="button" className="dg-chip" onClick={() => setReply("")}>Write back</button>
            </div>
          ) : null}
          <p className="ip-note">Your answer goes back to {name} the same way the ask went, from you.</p>
        </PanelSection>
      ) : null}

      {d.state === "quiet" && reply === null ? (
        <PanelSection label="What now">
          <div className="dg-opts">
            <button type="button" className="dg-opt top" disabled={busy} onClick={() => nudge("text")}>
              <b>Text {name} instead <em>Suggested</em></b>
              <span>{d.nudges_sent ? `${d.nudges_sent === 1 ? "An email nudge" : "Two email nudges"} didn't land, so a text may.` : "Email didn't land, so a text may."} I write it, you copy it to your phone.</span>
            </button>
            <button type="button" className="dg-opt" disabled={busy} onClick={() => nudge("firmer")}>
              <b>One more email nudge, a bit firmer</b><span>You read it first</span>
            </button>
            <button type="button" className="dg-opt" disabled={busy} onClick={() => after(() => anotherWeekAction(d.id))}>
              <b>Give {name} another week</b><span>{d.nudge_auto ? "New date, and my nudges start again" : "New date to check back"}</span>
            </button>
          </div>
        </PanelSection>
      ) : null}

      {reply !== null ? (
        <PanelSection label={d.state === "asked" ? "Your answer" : replyKind === "text" ? "Your text" : "Your nudge"} aside={<button type="button" onClick={() => setReply(null)}>Cancel</button>}>
          <textarea className="dg-note" rows={4} value={reply} onChange={(e) => { setReply(e.target.value); setCopied(false); }} />
          <div className="btns">
            {replyKind === "text" ? (
              <button type="button" className="primary" disabled={!reply.trim()} onClick={() => { void navigator.clipboard?.writeText(reply).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy text"}</button>
            ) : (
              <button type="button" className="primary" disabled={busy || !reply.trim()} onClick={() => send(reply)}>Send to {name}</button>
            )}
          </div>
          {replyKind === "text" ? <p className="ip-note">I can&apos;t send texts yet. Paste it into Messages. It stays in Waiting on others until you close it.</p> : null}
        </PanelSection>
      ) : null}

      <PanelSection label="What happened">
        <ol className="dg-tl">
          <li>
            <i className="dot" />
            <div>
              <b>You handed it to {name}</b>
              <blockquote className="dg-sent">{d.note}</blockquote>
              <span className="dg-meta">{[when(d.sent_at), CH[d.channel], d.goes_with?.replace("goes with it", "went with it")].filter(Boolean).join(" · ")}</span>
              {d.found?.chosen ? <span className="dg-meta">Sent with it: <a href={d.found.chosen.url} target="_blank" rel="noreferrer">{d.found.chosen.title}</a></span> : null}
            </div>
          </li>
          {(d.found?.nudges ?? []).map((n, i) => (
            <li key={n.at} className="nudge">
              <i className="dot" />
              <div>
                <b>{(n.by ?? "me") === "me" ? `No reply, so I nudged ${name} for you` : `You nudged ${name}`}{d.nudge_auto > d.nudges_sent && (n.by ?? "me") === "me" ? ` (${(d.found?.nudges ?? []).slice(0, i + 1).filter((x) => (x.by ?? "me") === "me").length} of ${d.nudge_auto})` : ""}</b>
                <blockquote className="dg-sent">{n.text}</blockquote>
                <dl className="dg-what">
                  <dt>Sent</dt><dd>{full(n.at)}</dd>
                  <dt>To</dt><dd>{d.person?.name}{d.channel === "email" && d.person?.email ? ` · ${d.person.email}` : ""}</dd>
                  <dt>How</dt><dd>{d.channel === "email" ? "Email, as you, a reply on your thread" : "Missive, a note on the conversation"}</dd>
                </dl>
                {d.sent_url ? <a className="dg-see" href={d.sent_url} target="_blank" rel="noreferrer">See it in Gmail ↗</a> : null}
              </div>
            </li>
          ))}
          {d.signal_at && d.signal ? (
            <li className="heard">
              <i className="dot" />
              <div><b>{d.signal}</b><span className="dg-meta">{when(d.signal_at)}</span></div>
            </li>
          ) : live ? (
            <li className="wait">
              <i className="dot" />
              <div><span className="dg-none-yet">Nothing back from {name} yet</span>{d.checked_at ? <span className="dg-meta">Checked {when(d.checked_at)}</span> : null}</div>
            </li>
          ) : null}
        </ol>
      </PanelSection>

      {live && reply === null && d.quiet_at && ["sent", "moving"].includes(d.state) ? (
        <div className="dg-next">
          <b>{d.nudge_auto > d.nudges_sent ? `Next: ${d.nudges_sent ? "one more nudge" : "I nudge"} ${when(d.quiet_at)}` : `Next: I check back ${when(d.quiet_at)}`}</b>
          <p>{d.nudge_auto > d.nudges_sent
            ? `${d.nudges_sent + 1 >= 2 ? "A little firmer, same thread" : "Short and friendly, same thread"}, only if ${name} is still quiet. ${d.nudges_sent + 1 >= d.nudge_auto ? "If nothing after that, it comes back to you in your brief, not as a ping." : ""}`
            : `If ${name} is still quiet then, it comes back to you in your brief with what you can do. Nothing goes out on its own.`}</p>
          {d.nudge_auto > d.nudges_sent ? (
            <div className="dg-who">
              <button type="button" className="dg-chip" disabled={busy} title="Hold my nudges and write the next one for you to read" onClick={() => { edit({ nudge_auto: d.nudges_sent }); nudge(d.nudges_sent + 1 >= 2 ? "firmer" : "nudge"); }}>See it first</button>
              <button type="button" className="dg-chip" disabled={busy} title={`I won't nudge ${name} on my own`} onClick={() => edit({ nudge_auto: d.nudges_sent })}>Hold nudges</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {d.done_when || d.source_url ? (
        <PanelSection label="Where it stands" rule>
          <PanelFacts rows={[
            ["Done when", d.done_when, true],
            ["Came from", d.source_url ? <a key="s" href={d.source_url} target="_blank" rel="noreferrer">{d.source_name ? `The email from ${d.source_name}` : "The original"} ↗</a> : null],
          ]} />
        </PanelSection>
      ) : null}
      {d.error ? <p className="dg-err">{d.error}</p> : null}
      {err ? <p className="dg-err">{err}</p> : null}
    </ItemPanel>
  );
}
