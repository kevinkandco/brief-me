"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { PopMenu } from "./popmenu";
import { createPortal } from "react-dom";
import { personAction, personThread, setPersonPriority } from "./actions";
import { EmailFrame, ItemPanel, PanelSection } from "./itempanel";
import { MailComposer } from "./mailcomposer";
import type { PersonInfo } from "@/lib/people";
import type { Original } from "@/lib/original";
import "./person.css";

/**
 * Look up people (Paper "Look up people (Dec 13)", Pa1H). No contacts page and no contact list: tap any name
 * and the person opens in the right panel, read live from Gmail, the calendar and What I know. Over an email
 * it sits on top, with "‹ Back to email". Email them, copy the address, or ask Claude for more.
 */

export type PersonRef = { name?: string | null; email: string; back?: string };
const EVT = "bm:person";

export function openPerson(p: PersonRef) {
  if (typeof window === "undefined" || !p.email) return;
  window.dispatchEvent(new CustomEvent<PersonRef>(EVT, { detail: p }));
}

/** A name you can tap. Falls back to plain text when there's no address. */
export function PersonName({ name, email, back, className, children }: { name?: string | null; email?: string | null; back?: string; className?: string; children?: ReactNode }) {
  const label = children ?? name ?? email ?? "";
  if (!email || !/@/.test(email)) return <>{label}</>;
  return (
    // A span, so a name can sit inside a row that is itself a button.
    <span role="button" tabIndex={0} className={`pn${className ? ` ${className}` : ""}`} title={email}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); openPerson({ name, email, back }); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); openPerson({ name, email, back }); } }}>{label}</span>
  );
}

/** Mounted once (layout): shows whoever was tapped last. */
export function PersonHost() {
  const [p, setP] = useState<(PersonRef & { k: number; over: boolean }) | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<PersonRef>).detail;
      if (!d?.email) return;
      // Over another panel (an email, an event): it stacks, and Back returns to it.
      const over = !!document.querySelector(".ip-root:not(.ip-top)");
      setP({ ...d, k: Date.now(), over });
    };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  if (!p) return null;
  return createPortal(<PersonPanel key={p.k} who={p} over={p.over} onClose={() => setP(null)} />, document.body);
}

const LEVELS: { v: "always" | "normal" | "keep_out"; label: string; hint: string }[] = [
  { v: "always", label: "Always tell me", hint: "Their emails always make the next brief" },
  { v: "normal", label: "Use judgment", hint: "Brief Me decides each time" },
  { v: "keep_out", label: "Keep out", hint: "Stays out unless money, legal or security" },
];

const dayWord = (iso: string) => {
  const d = new Date(iso);
  const days = (Date.now() - d.getTime()) / 864e5;
  if (days < 1 && d.toDateString() === new Date().toDateString()) return "Today";
  if (days < 2 && new Date(Date.now() - 864e5).toDateString() === d.toDateString()) return "Yesterday";
  if (days < 6) return d.toLocaleDateString("en-US", { weekday: "long" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(days > 300 ? { year: "numeric" } : {}) });
};
const shortDay = (iso: string) => {
  const d = new Date(iso);
  const days = (Date.now() - d.getTime()) / 864e5;
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (days < 6) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(days > 300 ? { year: "2-digit" } : {}) });
};
const when = (iso: string) => {
  const d = new Date(iso);
  const days = Math.abs(Date.now() - d.getTime()) / 864e5;
  const day = days < 6 ? d.toLocaleDateString("en-US", { weekday: "short" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${day} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
};

function CopyIcon() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5A1.5 1.5 0 009 1.5H3A1.5 1.5 0 001.5 3v6A1.5 1.5 0 003 10.5h.5" /></svg>;
}

function PersonPanel({ who, over, onClose }: { who: PersonRef; over: boolean; onClose: () => void }) {
  const [info, setInfo] = useState<PersonInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState<"more" | "level" | null>(null);
  const [level, setLevel] = useState<"always" | "normal" | "keep_out" | null>(null);
  const [saving, setSaving] = useState(false);
  const [writing, setWriting] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [thread, setThread] = useState<{ id: string; subject: string; account: string | null } | null>(null);
  const [mail, setMail] = useState<Original | null | undefined>(undefined);
  const copyT = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let on = true;
    personAction(who.email, who.name ?? null).then((r) => { if (on) { setInfo(r as PersonInfo); if (r.ok) setLevel(r.known?.priority ?? null); } })
      .catch(() => { if (on) setInfo({ ok: false, error: "Couldn't look them up right now" }); });
    return () => { on = false; if (copyT.current) clearTimeout(copyT.current); };
  }, [who.email, who.name]);
  useEffect(() => {
    if (!thread) return;
    let on = true;
    setMail(undefined);
    personThread(thread.id, thread.account).then((r) => { if (on) setMail(r); }).catch(() => { if (on) setMail(null); });
    return () => { on = false; };
  }, [thread]);

  const ok = info?.ok ? info : null;
  const name = ok?.name ?? (who.name && !who.name.includes("@") ? who.name : who.email);
  const first = name.split(/[\s@]/)[0];
  const email = ok?.email ?? who.email;

  const copy = () => {
    void navigator.clipboard?.writeText(email).then(() => {
      setCopied(true);
      if (copyT.current) clearTimeout(copyT.current);
      copyT.current = setTimeout(() => setCopied(false), 1400);
    }).catch(() => null);
  };
  const pick = (v: "always" | "normal" | "keep_out") => {
    setMenu(null);
    if (v === level) return;
    const was = level;
    setLevel(v); setSaving(true);
    setPersonPriority(name, email, v).then((r) => { if (!r.ok) setLevel(was); }).catch(() => setLevel(was)).finally(() => setSaving(false));
  };
  const claude = `https://claude.ai/new?q=${encodeURIComponent(`Who is ${name} (${email}) to me? Search my Gmail and calendar: how we know each other, what we've worked on, and anything still open between us.`)}`;
  const levelLabel = LEVELS.find((l) => l.v === (level ?? "normal"))?.label ?? "Use judgment";

  // One of their threads, read right here. Back returns to the person.
  if (thread) {
    const latest = mail ?? null;
    return (
      <ItemPanel top onClose={onClose} eyebrow={`Email with ${first}`} title={thread.subject} label={thread.subject}
        back={{ label: name, onClick: () => { setThread(null); setMail(undefined); } }}
        openHref={ok?.threads.find((t) => t.id === thread.id)?.url ?? null} openLabel="Open in Gmail">
        {mail === undefined ? <p className="ip-note" aria-busy="true">Loading the email…</p>
          : !latest ? <p className="ip-note">I couldn&apos;t open this email here.</p> : (
          <div className="ip-mail">
            {latest.thread?.map((m) => (
              <div key={m.id} className="ip-mail-earlier"><span><b>{m.from}</b>{m.snippet ? ` · ${m.snippet}` : ""}</span><span>{m.date ? shortDay(m.date) : ""}</span></div>
            ))}
            <div className="ip-mail-in">
              <div className="ip-mail-h"><span><b>{latest.mine ? "You" : latest.from}</b></span><span>{latest.date ? when(latest.date) : ""}</span></div>
              <EmailFrame html={latest.html} text={latest.text} />
            </div>
          </div>
        )}
      </ItemPanel>
    );
  }

  const footer = writing ? (
    <MailComposer fresh={{ to: [`${name.includes("@") ? "" : `${name} `}<${email}>`.trim()] }} draft={null} canWrite={false}
      onClose={() => setWriting(false)} onSent={(msg) => { setWriting(false); setSent(msg); }} />
  ) : (
    <div className="pp-foot">
      <div className="pp-acts">
        <button type="button" className="primary" onClick={() => { setSent(null); setWriting(true); }}>Email {first}</button>
        <button type="button" onClick={copy}>{copied ? "Copied" : "Copy email"}</button>
        <span className="ip-pop">
          <button type="button" className={`ghost${menu === "more" ? " on" : ""}`} aria-label="More" aria-haspopup="menu" aria-expanded={menu === "more"} onClick={() => setMenu(menu === "more" ? null : "more")}>···</button>
          {menu === "more" ? (
            <PopMenu onClose={() => setMenu(null)}>
              <button role="menuitem" onClick={() => { setMenu(null); window.open(claude, "_blank", "noopener"); }}><span>Ask Claude about {first}</span><small>↗</small></button>
              <button role="menuitem" onClick={() => { setMenu(null); window.location.href = "/settings"; }}><span>Edit what I know</span><small>Settings</small></button>
            </PopMenu>
          ) : null}
        </span>
      </div>
      <p className="pp-src">{sent ?? "Live from Gmail and your calendar. Brief Me doesn't keep a contact list."}</p>
    </div>
  );

  return (
    <ItemPanel top onClose={onClose} eyebrow="Person" title={name} label={`${name}, person`}
      back={over ? { label: who.back ?? "Back", onClick: onClose } : undefined}
      lede={
        <span className="pp-mail">
          <span>{email}</span>
          <button type="button" className="pp-copy" aria-label="Copy email" title={copied ? "Copied" : "Copy"} onClick={copy}><CopyIcon /></button>
          {copied ? <span className="pp-ok" role="status">Copied</span> : null}
        </span>
      }
      footer={footer}>
      {!info ? <p className="ip-note" aria-busy="true">Looking through your mail…</p> : null}
      {info && !info.ok ? <p className="ip-note">{info.error}</p> : null}

      {ok ? (
        <>
          <PanelSection label="What I know">
            <div className="pp-know">
              <p>{ok.known?.note ?? (ok.known ? "No note yet." : `Nothing yet. Tell me how ${first} matters.`)}</p>
              <span className="pp-lvl">
                <button type="button" className="pp-lvl-b" aria-haspopup="menu" aria-expanded={menu === "level"} disabled={saving} onClick={() => setMenu(menu === "level" ? null : "level")}>
                  {saving ? "Saving…" : levelLabel} <i>▾</i>
                </button>
                {menu === "level" ? (
                  <PopMenu className="right" onClose={() => setMenu(null)}>
                    {LEVELS.map((l) => (
                      <button key={l.v} role="menuitem" onClick={() => pick(l.v)}><span>{l.label}</span><small>{(level ?? "normal") === l.v && ok.known ? "✓" : l.hint}</small></button>
                    ))}
                  </PopMenu>
                ) : null}
              </span>
            </div>
          </PanelSection>

          <PanelSection label="Last talked">
            {ok.last ? (
              <p className="pp-last"><b>{dayWord(ok.last.date)}</b> · {ok.last.by === "you" ? "you wrote" : ok.last.by === "them" ? `${first} wrote` : "last email"} about {ok.last.subject}</p>
            ) : <p className="ip-note">No email with {first} in your connected accounts.</p>}
          </PanelSection>

          {ok.threads.length ? (
            <PanelSection label="Recent threads">
              <ul className="pp-threads">
                {ok.threads.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => setThread({ id: t.id, subject: t.subject, account: t.account })}>
                      <span className="s">{t.subject}</span>
                      <span className="d">{shortDay(t.date)}</span>
                      <span className="w">{t.lastBy === "you" ? "you" : t.lastBy === "them" ? first : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <a className="pp-all" href={ok.allUrl} target="_blank" rel="noreferrer">{ok.total > 5 ? `All ${ok.total}${ok.more ? "+" : ""} threads in Gmail` : "Search Gmail"} ↗</a>
            </PanelSection>
          ) : null}

          {ok.meetings.calendar && (ok.meetings.next || ok.meetings.last) ? (
            <PanelSection label="Meetings">
              <dl className="pp-meet">
                {ok.meetings.next ? <div><dt>Next</dt><dd>{when(ok.meetings.next.start)}, {ok.meetings.next.title}</dd></div> : null}
                {ok.meetings.last ? <div className="past"><dt>Last</dt><dd>{when(ok.meetings.last.start)}, {ok.meetings.last.title}</dd></div> : null}
              </dl>
            </PanelSection>
          ) : null}
        </>
      ) : null}
    </ItemPanel>
  );
}
