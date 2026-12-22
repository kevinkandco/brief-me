"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { EmailFrame, ItemPanel, PanelSection } from "../itempanel";
import { fyiArchive, fyiContext, fyiLike, fyiMail, fyiNextTime, fyiReview, fyiToBrief } from "../actions";
import type { Fyi, KeptMail, NextTime, SenderGroup } from "@/lib/fyi";
import type { Original } from "@/lib/original";
import { readLater, readNow } from "../readlater";
import "./fyi.css";

/**
 * Behind the scenes (Paper "Behind the scenes FYI (Dec 10)", Pa12). The last thing on /brief: one quiet FYI
 * line with a score strip (each kept-out email a tick, the 60 line is where mail reaches the brief). "Show"
 * opens the list in place: close calls first, then kept out by sender, then what wrapped up without Kevin.
 * Tapping an email opens it in the right panel, rendered as sent, with why it scored what it did and what
 * should happen next time that sender writes.
 */

export const BRIEF_LINE = 60;
const CHOICES: { key: NextTime; label: string }[] = [
  { key: "always", label: "Tell me" },
  { key: "judgment", label: "Use your judgment" },
  { key: "keep_out", label: "Keep out" },
  { key: "archive", label: "Keep out and archive" },
];
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  return d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }) === today ? time(iso)
    : d.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Los_Angeles" }) + " " + time(iso);
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const domainOf = (s: string) => (s.includes("@") ? s.split("@")[1] : s);
const short = (name: string) => name.replace(/\s*<.*$/, "").replace(/^"|"$/g, "");

export type Wrapped = { title: string; how: string };

/** The score strip: where each kept-out email landed between 0 and 100. */
function Strip({ scores, close }: { scores: number[]; close: number }) {
  return (
    <div className="fyi-strip">
      <div className="fyi-cap">How close each one came to needing you</div>
      <div className="fyi-track" role="img" aria-label={`${scores.length} emails scored; ${close} between 40 and 59; 60 and up reaches your brief`}>
        <div className="fyi-zone" style={{ left: `${BRIEF_LINE}%` }}><span>Reaches your brief (60+)</span></div>
        {scores.map((s, i) => (
          <i key={i} className={s >= 40 ? "hot" : undefined} style={{ left: `${Math.max(0.5, Math.min(99.5, s))}%` }} />
        ))}
      </div>
      <div className="fyi-legend"><span>Kept out{close ? ` · the ${close} brightest ${close === 1 ? "was a close call" : "were close calls"}` : ""}</span><span>0 · 60 · 100</span></div>
    </div>
  );
}

function Bar({ score }: { score: number }) {
  return <span className="fyi-bar" aria-hidden><i style={{ width: `${score}%` }} /><b /></span>;
}

/** The email itself, loaded on open. */
function useMail(id: string | null) {
  const [state, setState] = useState<{ id: string; mail: Original | null; next: NextTime; error?: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    setState(null);
    fyiMail(id).then((r) => { if (live) setState(r.ok ? { id, mail: r.mail, next: r.next } : { id, mail: null, next: "judgment", error: r.error }); });
    return () => { live = false; };
  }, [id]);
  return state && state.id === id ? state : null;
}

function MailBox({ m, mail, loading }: { m: KeptMail; mail: Original | null; loading: boolean }) {
  return (
    <div className="ip-mail">
      {mail?.earlier ? <div className="ip-mail-earlier"><span>{mail.earlier.count} earlier · {mail.earlier.from}: {mail.earlier.snippet}</span></div> : null}
      <div className="ip-mail-in">
        <div className="ip-mail-h"><span><b>{short(mail?.from ?? m.senderName)}</b> {m.sender ? `<${m.sender}>` : ""}</span><span>{when(m.at)}</span></div>
        {loading ? <div className="ip-mail-t fyi-wait">Opening the email…</div> : <EmailFrame html={mail?.html} text={mail?.text ?? m.snippet} />}
      </div>
    </div>
  );
}

function Why({ m }: { m: KeptMail }) {
  return (
    <PanelSection label={`Why it scored ${m.score}`} aside={<span>{BRIEF_LINE} reaches your brief</span>}>
      <div className="fyi-why-bar"><Bar score={m.score} /></div>
      {m.reasons.length ? (
        <ul className="fyi-reasons">{m.reasons.map((r, i) => <li key={i}><span className="p">{r.pts >= 0 ? "+" : ""}{r.pts}</span>{r.text}</li>)}</ul>
      ) : <p className="ip-note">{m.why ?? "Low-signal mail."}</p>}
    </PanelSection>
  );
}

/** One kept-out email in the right panel. */
function MailPanel({ m, nav, onClose, onDone }: {
  m: KeptMail; nav?: { pos: number; total: number; prev?: () => void; next?: () => void; label?: string }; onClose: () => void; onDone: (note: string) => void;
}) {
  const loaded = useMail(m.id);
  const [choice, setChoice] = useState<NextTime | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => { setChoice(null); setNote(""); setErr(null); }, [m.id]);
  const current = loaded?.next ?? "judgment";
  const picked = choice ?? current;
  const dirty = picked !== current || note.trim().length > 0;
  const who = short(m.senderName);
  const router = useRouter();
  const news = m.provider === "gmail" && !!m.thread && (/newsletter/i.test(m.kind ?? "") || /@([\w-]+\.)*(substack|beehiiv)\.com$/i.test(m.sender));

  const save = () => start(async () => {
    if (picked !== current) { const r = await fyiNextTime(m.id, picked); if (!r.ok) return setErr(r.error); }
    if (note.trim()) { const r = await fyiContext(m.id, note); if (!r.ok) return setErr(r.error); }
    onDone(picked !== current ? `Saved. Next time ${who} emails: ${CHOICES.find((c) => c.key === picked)!.label.toLowerCase()}.` : "Saved your note.");
  });
  const toBrief = () => start(async () => { const r = await fyiToBrief(m.id); if (!r.ok) return setErr(r.error); onDone("It's in your brief now."); });
  const archive = () => start(async () => { const r = await fyiArchive(m.id); if (!r.ok) return setErr(r.error ?? "Couldn't archive it"); onDone("Archived. It's under Brief Me/Cleared for 7 days."); });

  return (
    <ItemPanel
      onClose={onClose}
      nav={nav}
      eyebrow={m.score >= 40 ? `Close call · scored ${m.score}` : `Kept out · scored ${m.score}`}
      title={m.subject || `Email from ${who}`}
      lede={`From ${who} at ${when(m.at)}. ${m.state === "archived" ? "I archived it." : "Still in your inbox."}`}
      label={m.subject ?? "Kept-out email"}
      footer={<>
        {/* A newsletter is for reading, so that leads; Save shows up once you change something. */}
        {news && !dirty ? <>
          <button type="button" className="btn primary" onClick={() => { readLater({ mail: m.id }); onClose(); }}>Read later</button>
          <button type="button" className="btn" onClick={() => start(async () => { const r = await readNow({ mail: m.id }); if (!r.ok) return setErr(r.error); router.push(`/read/${r.thread}`); })} disabled={pending}>Read now</button>
        </> : <button type="button" className="btn primary" onClick={save} disabled={pending || !dirty}>Save</button>}
        <button type="button" className={`btn${news ? " ghost" : ""}`} onClick={toBrief} disabled={pending}>Put it in my brief</button>
        {m.state !== "archived" && m.provider === "gmail" ? <button type="button" className="btn ghost" onClick={archive} disabled={pending}>Archive</button> : null}
        {err ? <span className="hint">{err}</span> : null}
      </>}
    >
      <MailBox m={m} mail={loaded?.mail ?? null} loading={!loaded} />
      <Why m={m} />
      <PanelSection label={`Next time ${who} emails`} rule>
        <div className="fyi-chips" role="radiogroup">
          {CHOICES.map((c) => (
            <button key={c.key} type="button" role="radio" aria-checked={picked === c.key} className={picked === c.key ? "on" : undefined} onClick={() => setChoice(c.key)}>
              {c.label}{c.key === current ? <span className="now"> · now</span> : null}
            </button>
          ))}
        </div>
        <p className="ip-note">Applies to all mail from {domainOf(m.sender)}. Change it any time.</p>
      </PanelSection>
      <PanelSection label="Tell me more · optional">
        <textarea className="fyi-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`e.g. "Only alerts about the thermostat matter, not promos."`} />
      </PanelSection>
    </ItemPanel>
  );
}

/** End of /brief: the FYI line, the strip, and the list that opens in place. */
export function BehindTheScenes({ data, wrapped, sentence, rules }: { data: Fyi; wrapped: Wrapped[]; sentence: string; rules?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [sel, setSel] = useState<{ ids: string[]; i: number; label: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const close = useCallback(() => setSel(null), []);
  const openList = (ids: string[], i: number, label: string) => { setOpen(true); setSel({ ids, i, label }); };
  const closeIds = useMemo(() => data.close.map((m) => m.id), [data.close]);
  const m = sel ? data.mails[sel.ids[sel.i]] : null;
  const nav = sel && sel.ids.length > 1 ? {
    pos: sel.i + 1, total: sel.ids.length, label: sel.label,
    prev: sel.i > 0 ? () => setSel({ ...sel, i: sel.i - 1 }) : undefined,
    next: sel.i < sel.ids.length - 1 ? () => setSel({ ...sel, i: sel.i + 1 }) : undefined,
  } : undefined;
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);
  const senders = all ? data.senders : data.senders.slice(0, 5);
  const archivedIn = data.senders.reduce((n, g) => n + g.archived, 0);
  const inInbox = data.senders.reduce((n, g) => n + g.n, 0) - archivedIn;

  return (
    <section className="fyi" id="behind-the-scenes">
      <div className="fyi-head">
        <span className="fyi-eye">FYI · Behind the scenes</span>
        <button type="button" className="fyi-tog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Hide ▴" : "Show ▾"}</button>
      </div>
      <p className="fyi-line">{sentence}</p>
      {data.scores.length ? <Strip scores={data.scores} close={data.close.length} /> : null}

      {open ? (
        <div className="fyi-list">
          {data.close.length ? (
            <div className="fyi-grp">
              <div className="fyi-gh"><span>Close calls · {data.close.length}</span><span className="m">scored 40 to 59</span></div>
              {data.close.map((c, i) => (
                <button key={c.id} type="button" className={`fyi-row${m?.id === c.id ? " on" : ""}`} onClick={() => openList(closeIds, i, "Close call")}>
                  <span className="t"><b>{short(c.senderName)}</b> {c.subject ?? ""}</span>
                  <span className="s"><Bar score={c.score} /><span className="n">{c.score}</span></span>
                </button>
              ))}
            </div>
          ) : null}

          {data.senders.length ? (
            <div className="fyi-grp">
              <div className="fyi-gh"><span>Kept out · {data.senders.reduce((n, g) => n + g.n, 0)}</span><span className="m">by sender · {archivedIn} archived, {inInbox} in inbox</span></div>
              {senders.map((g: SenderGroup) => (
                <button key={g.sender} type="button" className={`fyi-row${sel && g.ids.includes(sel.ids[sel.i]) ? " on" : ""}`} onClick={() => openList(g.ids, 0, short(g.name))}>
                  <span className="t"><b>{short(g.name)}</b>{g.n > 1 ? <span className="c"> ×{g.n}</span> : null} <span className="k">{data.mails[g.ids[0]]?.subject ?? g.kind ?? ""}</span></span>
                  <span className="s"><span className="w">{g.archived === g.n ? "archived" : g.archived ? `${g.archived} archived` : "in inbox"}</span><span className="n">{g.score}</span></span>
                </button>
              ))}
              {data.senders.length > 5 && !all ? <button type="button" className="fyi-more" onClick={() => setAll(true)}>{plural(data.senders.length - 5, "more sender")} ›</button> : null}
            </div>
          ) : null}

          {data.legacy.length ? (
            <div className="fyi-grp">
              <div className="fyi-gh"><span>Kept out</span><span className="m">before scores, one line per check-in</span></div>
              {data.legacy.map((l, i) => <div key={i} className="fyi-row flat"><span className="t">{l.summary.replace(/\.$/, "")}</span><span className="s"><span className="w">{time(l.at)}</span></span></div>)}
            </div>
          ) : null}

          {wrapped.length ? (
            <div className="fyi-grp">
              <div className="fyi-gh"><span>Wrapped up without you · {wrapped.length}</span></div>
              {wrapped.map((w, i) => <div key={i} className="fyi-row flat"><span className="t">{w.title}</span><span className="s"><span className="w">{w.how}</span></span></div>)}
            </div>
          ) : null}

          <p className="fyi-foot">
            Archived mail is under Brief Me/Cleared. Undo any of it for 7 days.{data.waiting ? ` ${plural(data.waiting, "email")} waiting for your OK.` : ""}
            {rules ? <> · <button type="button" onClick={() => setShowRules((s) => !s)}>{showRules ? "Hide rules" : "Change rules ›"}</button></> : null}
          </p>
          {showRules ? <div className="fyi-rules">{rules}</div> : null}
        </div>
      ) : null}

      {m && sel ? <MailPanel key={m.id} m={m} nav={nav} onClose={close} onDone={(t) => { setToast(t); setSel(null); }} /> : null}
      {toast ? <div className="fyi-toast" role="status">{toast}</div> : null}
    </section>
  );
}

// ---------- End of triage: close calls, one at a time (Pa12 D + E) ----------

export function CloseCallOffer({ n }: { n: number }) {
  const [hidden, setHidden] = useState(false);
  if (hidden || !n) return null;
  return (
    <div className="fyi-offer">
      <span>Check the {n === 1 ? "close call" : `${n} close calls`} I kept out?</span>
      <a className="wn-alt" href="/triage?close">Look · 1 min</a>
      <button type="button" className="wn-alt" onClick={() => { document.cookie = `bm_cc_skip=1; max-age=${6 * 3600}; path=/`; setHidden(true); }}>Not now</button>
    </div>
  );
}

export function CloseCalls({ mails }: { mails: KeptMail[] }) {
  const [i, setI] = useState(0);
  const [wanted, setWanted] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const m = mails[i];
  const loaded = useMail(m?.id ?? null);
  const next = () => { setWanted(false); setNote(""); setMsg(null); setI((x) => x + 1); };

  if (!m) return (
    <div className="fyi-cc done">
      <p className="fyi-line">That&apos;s all of them. Each call teaches me where your line is.</p>
      <div className="wn-alts"><a className="wn-alt" href="/brief">Back to the brief</a></div>
    </div>
  );
  const right = () => start(async () => { await fyiReview(m.id, "right"); next(); });
  const want = () => start(async () => { const r = await fyiReview(m.id, "wanted"); if (r.ok) setWanted(true); else setMsg(r.error); });
  const scope = (s: "sender" | "kind" | "one") => start(async () => {
    if (s !== "one") await fyiLike(m.id, s);
    if (note.trim()) await fyiContext(m.id, note);
    next();
  });

  return (
    <div className="fyi-cc">
      <div className="fyi-cc-top"><span className="fyi-eye">Close call {i + 1} of {mails.length}</span><a href="/brief" className="fyi-stop">Stop here</a></div>
      <h2 className="fyi-cc-t">{m.subject || `Email from ${short(m.senderName)}`}</h2>
      <div className="fyi-cc-s"><Bar score={m.score} /><span>Scored {m.score} · {m.reasons[0]?.text ?? m.why ?? "low signal"}</span></div>
      <MailBox m={m} mail={loaded?.mail ?? null} loading={!loaded} />
      {!wanted ? (
        <div className="fyi-cc-acts">
          <button type="button" className="btn primary" onClick={right} disabled={pending}>Right to keep out</button>
          <button type="button" className="btn" onClick={want} disabled={pending}>I wanted this</button>
          {msg ? <span className="hint">{msg}</span> : null}
        </div>
      ) : (
        <div className="fyi-cc-want">
          <p>Got it. I put it in your brief. For next time:</p>
          <div className="fyi-chips">
            <button type="button" onClick={() => scope("sender")} disabled={pending}>Everything from {short(m.senderName)}</button>
            <button type="button" onClick={() => scope("kind")} disabled={pending}>Emails like this</button>
            <button type="button" onClick={() => scope("one")} disabled={pending}>Just this one</button>
          </div>
          <textarea className="fyi-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (optional)" />
        </div>
      )}
    </div>
  );
}
