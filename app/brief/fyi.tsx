"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { EmailFrame, ItemPanel, PanelSection } from "../itempanel";
import { CallLine } from "../askcard";
import { fyiArchive, fyiMail } from "../actions";
import { reasonLine } from "@/lib/callline";
import { WrongCall } from "./wrongcall";
import type { Fyi, KeptMail, SenderGroup } from "@/lib/fyi";
import type { Original } from "@/lib/original";
import { readLater, readNow } from "../readlater";
import "./fyi.css";

/**
 * Behind the scenes (Paper Pa12, reworked in Pa1Z). The last thing on /brief: one quiet FYI line with a strip of
 * ticks showing how close each kept-out email came. "Show" opens the list in place, each with the reason in plain
 * words. Tapping one opens it in the right panel, rendered as sent, with one way to correct it: Wrong call.
 */

export const BRIEF_LINE = 60;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  return d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }) === today ? time(iso)
    : d.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Los_Angeles" }) + " " + time(iso);
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const short = (name: string) => name.replace(/\s*<.*$/, "").replace(/^"|"$/g, "");

export type Wrapped = { title: string; how: string };

/** The score strip: where each kept-out email landed between 0 and 100. */
function Strip({ scores }: { scores: number[] }) {
  return (
    <div className="fyi-strip">
      <div className="fyi-cap">How close each one came to needing you</div>
      <div className="fyi-track" role="img" aria-label={`${plural(scores.length, "email")} kept out, by how close each came to needing you`}>
        <div className="fyi-zone" style={{ left: `${BRIEF_LINE}%` }} />
        {scores.map((s, i) => (
          <i key={i} className={s >= 40 ? "hot" : undefined} style={{ left: `${Math.max(0.5, Math.min(99.5, s))}%` }} />
        ))}
      </div>
      <div className="fyi-legend"><span>Kept out</span><span style={{ left: `${BRIEF_LINE}%` }}>Reaches your brief</span></div>
    </div>
  );
}

/** The email itself, loaded on open. */
function useMail(id: string | null) {
  const [state, setState] = useState<{ id: string; mail: Original | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    setState(null);
    fyiMail(id).then((r) => { if (live) setState({ id, mail: r.ok ? r.mail : null }); });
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

/** One kept-out email in the right panel. */
function MailPanel({ m, nav, onClose, onDone }: {
  m: KeptMail; nav?: { pos: number; total: number; prev?: () => void; next?: () => void; label?: string }; onClose: () => void; onDone: (note: string) => void;
}) {
  const loaded = useMail(m.id);
  const [err, setErr] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const [pending, start] = useTransition();
  const who = short(m.senderName);
  const router = useRouter();
  const news = m.provider === "gmail" && !!m.thread && (/newsletter/i.test(m.kind ?? "") || /@([\w-]+\.)*(substack|beehiiv)\.com$/i.test(m.sender));

  const archive = () => start(async () => { const r = await fyiArchive(m.id); if (!r.ok) return setErr(r.error ?? "Couldn't archive it"); onDone("Archived. It's under Brief Me/Cleared for 7 days."); });

  return (
    <ItemPanel
      onClose={onClose}
      nav={nav}
      eyebrow={[who, when(m.at), m.state === "archived" ? "archived" : m.provider === "gmail" ? "in your inbox" : null].filter(Boolean).join(" · ")}
      title={m.subject || `Email from ${who}`}
      label={m.subject ?? "Kept-out email"}
      footer={wrong ? null : <>
        {/* A newsletter is for reading, so that leads. */}
        {news ? <>
          <button type="button" className="btn primary" onClick={() => { readLater({ mail: m.id }); onClose(); }}>Read later</button>
          <button type="button" className="btn" onClick={() => start(async () => { const r = await readNow({ mail: m.id }); if (!r.ok) return setErr(r.error); router.push(`/read/${r.thread}`); })} disabled={pending}>Read now</button>
        </> : null}
        <button type="button" className={`btn${news ? " ghost" : ""}`} onClick={() => setWrong(true)} disabled={pending}>Wrong call</button>
        {m.state !== "archived" && m.provider === "gmail" ? <button type="button" className="btn ghost" onClick={archive} disabled={pending}>Archive</button> : null}
        {err ? <span className="hint">{err}</span> : null}
      </>}
    >
      {wrong ? <WrongCall m={m} news={news} onUndone={() => setWrong(false)} /> : <CallLine label="Kept out" reason={reasonLine(m.why)} />}
      <MailBox m={m} mail={loaded?.mail ?? null} loading={!loaded} />
    </ItemPanel>
  );
}

/** End of /brief: the FYI line, the strip, and the list that opens in place. */
export function BehindTheScenes({ data, wrapped, sentence, rules, tasks }: { data: Fyi; wrapped: Wrapped[]; sentence: string; rules?: ReactNode; /** Scheduled tasks that ran and had nothing to say. */ tasks?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [sel, setSel] = useState<{ ids: string[]; i: number; label: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const router = useRouter();
  // After a Wrong call the email leaves this list, but its panel stays until you close it.
  const held = useRef<KeptMail | null>(null);
  const close = useCallback(() => { setSel(null); if (held.current) router.refresh(); held.current = null; }, [router]);
  const openList = (ids: string[], i: number, label: string) => { setOpen(true); setSel({ ids, i, label }); };
  const m = sel ? data.mails[sel.ids[sel.i]] ?? (held.current?.id === sel.ids[sel.i] ? held.current : null) : null;
  if (m) held.current = m;
  const nav = sel && sel.ids.length > 1 ? {
    pos: sel.i + 1, total: sel.ids.length, label: sel.label,
    prev: sel.i > 0 ? () => setSel({ ...sel, i: sel.i - 1 }) : undefined,
    next: sel.i < sel.ids.length - 1 ? () => setSel({ ...sel, i: sel.i + 1 }) : undefined,
  } : undefined;
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);
  const senders = all ? data.senders : data.senders.slice(0, 5);

  return (
    <section className="fyi" id="behind-the-scenes">
      <div className="fyi-head">
        <span className="fyi-eye">FYI · Behind the scenes</span>
        {data.senders.length || data.legacy.length || wrapped.length || rules ? <button type="button" className="fyi-tog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Hide ▴" : "Show ▾"}</button> : null}
      </div>
      {sentence ? <p className="fyi-line">{sentence}</p> : null}
      {tasks}
      {data.scores.length ? <Strip scores={data.scores} /> : null}

      {open ? (
        <div className="fyi-list">
          {data.senders.length ? (
            <div className="fyi-kept">
              {senders.map((g: SenderGroup) => {
                const one = data.mails[g.ids[0]];
                return (
                  <button key={g.sender} type="button" className={`fyi-k${sel && g.ids.includes(sel.ids[sel.i]) ? " on" : ""}`} onClick={() => openList(g.ids, 0, short(g.name))}>
                    <span className="t"><b>{short(g.name)}</b> {one?.subject ?? ""}{g.n > 1 ? <span className="c"> and {g.n - 1} more</span> : null}</span>
                    <span className="w">{one?.why}</span>
                  </button>
                );
              })}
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
