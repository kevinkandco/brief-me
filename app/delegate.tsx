"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ItemPanel, PanelFacts, PanelSection } from "./itempanel";
import {
  closeDelegateAction, draftNudgeForAction, dropDelegateAction, editDelegateAction, followUpAction,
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

export function DelegatePanel({ loopId, onClose, onSent }: { loopId: string; onClose: () => void; onSent?: (to: string) => void }) {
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

  useEffect(() => {
    let live = true;
    openDelegateAction(loopId).then((r) => {
      if (!live) return;
      if (r.ok) { setD(r.data); setNote(r.data.note); } else setErr(r.error);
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
      <ItemPanel onClose={onClose} eyebrow="Hand to a person" title={err ? "Couldn't get this ready" : "Getting it ready…"} label="Hand to a person">
        <p className="ip-note">{err ?? "Reading the item and writing a note in your words. Nothing goes out until you tap Send."}</p>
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
        eyebrow="Hand to a person"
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
            <button type="button" className="ghost" disabled={busy} onClick={() => after(() => dropDelegateAction(d.id))}>Not now</button>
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
            ["", quiet ? `I'll draft a nudge for you ${when(d.quiet_at)} if nothing comes back.` : null],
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
    sent: `Sent ${when(d.sent_at)} · nothing back yet`,
    moving: `${name} is on it`,
    looks_done: "Looks done · you close it",
    asked: `${name} asked you something`,
    quiet: "Gone quiet",
    closed: "Closed",
    taken_back: "You took it back",
  };
  const send = (text: string) => after(() => followUpAction(d.id, text), false);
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
      <button type="button" className="primary" disabled={busy}
        onClick={() => start(async () => { const r = await draftNudgeForAction(d.id); if (r.ok) setReply(r.text); else setErr(r.error ?? "Couldn't draft it"); })}>Nudge {name}</button>
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => waitLongerAction(d.id, friday().toISOString()))}>Give it till Fri</button>
      <span className="sp" />
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => takeBackAction(d.id))}>Take it back</button>
    </>
  ) : (
    <>
      <button type="button" className="ghost" disabled={busy}
        onClick={() => start(async () => { const r = await draftNudgeForAction(d.id); if (r.ok) setReply(r.text); else setErr(r.error ?? "Couldn't draft it"); })}>Nudge</button>
      <span className="sp" />
      <button type="button" className="ghost" disabled={busy} onClick={() => after(() => takeBackAction(d.id))}>Take it back</button>
    </>
  );

  return (
    <ItemPanel onClose={onClose} label="Handed off" eyebrow={`Waiting on ${name} · ${status[d.state] ?? d.state}`} tone={tone}
      title={d.waiting_title ?? d.title} lede={d.signal} footer={footer}>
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

      {reply !== null ? (
        <PanelSection label={d.state === "asked" ? "Your answer" : "Your nudge"} aside={<button type="button" onClick={() => setReply(null)}>Cancel</button>}>
          <textarea className="dg-note" rows={4} value={reply} onChange={(e) => setReply(e.target.value)} />
          <div className="btns">
            <button type="button" className="primary" disabled={busy || !reply.trim()} onClick={() => send(reply)}>Send to {name}</button>
          </div>
        </PanelSection>
      ) : null}

      <PanelSection label="Where it stands" rule>
        <PanelFacts rows={[
          ["Sent", d.sent_at ? `${when(d.sent_at)} · ${CH[d.channel]}` : null],
          ["Heard", d.signal_at ? when(d.signal_at) : "Nothing yet"],
          ["Done when", d.done_when, true],
          ["Check back", live && d.quiet_at && d.state !== "looks_done" ? when(d.quiet_at) : null],
        ]} />
      </PanelSection>

      <PanelSection label={`What ${name} got`}>
        <blockquote className="dg-sent">{d.note}</blockquote>
        {d.goes_with ? <p className="ip-note">{d.goes_with.replace("goes with it", "went with it")}.</p> : null}
      </PanelSection>
      {d.error ? <p className="dg-err">{d.error}</p> : null}
      {err ? <p className="dg-err">{err}</p> : null}
    </ItemPanel>
  );
}
