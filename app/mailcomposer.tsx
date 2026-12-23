"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { composeInfo, draftReply, newMailInfo, peopleSearch, sendEmail, sendNewEmail, unschedule } from "./actions";
import { PersonName } from "./person";
import { laterDefaults, laterOptions, whenLabel, type LaterDefaults } from "@/lib/later";
import { AsIsAsk, NoteLine, UsedLine, WRITE_PH, type Written } from "./notedraft";
import { blankIn, looksLikeNote } from "@/lib/notelike";
import { noReplyLine } from "@/lib/noreply";
import { DockButtons, DockFrame, DockLine, DockPeek, dockEsc, passKey, useDockText, type Dock } from "./draftdock";
import { PopMenu } from "./popmenu";
import "./mailcomposer.css";

/**
 * The email composer, docked at the bottom of the item panel (Paper Pa1G v3, approved Dec 11).
 * Every mail control is there but quiet: Reply all ▾ and "from x ▾" on one line, To / Cc as plain names
 * (Bcc on a tap), the body with formatting on ⌘B ⌘I ⌘K and a small icon row, the Gmail signature shown
 * faintly, the quoted email behind ···, files as one chip, Send ▾ with Send later, and 10s to undo.
 * Nothing goes out without Kevin's tap, and only to the people on screen.
 */

type Ctx = Extract<Awaited<ReturnType<typeof composeInfo>>, { ok: true }>;
type Mode = "reply" | "all" | "forward";
type Pending = { left: number; at: string | null; label: string };
/** What's in the composer, so it can be sent after it closes, or put back as it was. */
export type MailSnap = { mode: Mode; to: string[]; cc: string[]; bcc: string[]; from: string; html: string; quote: boolean; files: File[]; keep: string[] };
export type QueuedMail = { snap: MailSnap; who: string; at: string | null; label: string };

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const bare = (a: string) => (a.match(/<([^>]+)>/)?.[1] ?? a).trim();
const nameOf = (a: string) => a.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim() || bare(a);
const first = (a: string) => nameOf(a).split(/[\s@]/)[0];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (t: string) => t.trim().split(/\n{2,}/).map((p) => `<div>${esc(p).replace(/\n/g, "<br>")}</div>`).join("<div><br></div>");
const kb = (n: number) => (n > 900_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// A server action carries the files; Vercel caps a request near 4.5 MB, and base64 adds a third.
const MAX_UPLOAD = 3_200_000;

/** The words as you'd read them: one blank line between paragraphs. */
const said = (el: HTMLElement | null) => (el?.innerText ?? "").replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").trim();
/** Lines Claude just wrote, shown with the CSS Custom Highlight API where the browser has it. */
const clearMarks = () => { if (typeof CSS !== "undefined" && "highlights" in CSS) CSS.highlights.delete("claude-new"); };
const markNew = (els: Element[]) => {
  if (!els.length || typeof CSS === "undefined" || !("highlights" in CSS)) return;
  CSS.highlights.set("claude-new", new Highlight(...els.map((e) => { const r = new Range(); r.selectNodeContents(e); return r; })));
};

/** The text of the box with its lines kept apart, for the folded line. */
const words = (el: HTMLElement | null) => {
  if (!el) return "";
  const out: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) out.push(w.currentNode.textContent ?? "");
  return out.join(" ");
};

/** The one place a composed reply or forward goes out (or gets scheduled). */
export async function deliverMail(loopId: string, m: MailSnap, at: string | null): Promise<{ ok: boolean; error?: string }> {
  try {
    const { files, ...rest } = m;
    return await sendEmail(loopId, { ...rest, files: await encode(files), keep: m.mode === "forward" ? m.keep : [], at });
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}
const encode = (files: File[]) => Promise.all(files.map(async (f) => {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { name: f.name, type: f.type || "application/octet-stream", b64: btoa(s) };
}));

type Hit = { name: string; email: string; last: string | null };
const ago = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso), days = (Date.now() - d.getTime()) / 864e5;
  if (days < 1) return "last emailed today";
  if (days < 6) return `last emailed ${d.toLocaleDateString("en-US", { weekday: "short" })}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(days > 300 ? { year: "numeric" } : {}) });
};

function People({ label, list, onChange, autoFocus, spell }: { /** Show this address beside its name: it isn't the one the email came from. */ spell?: string | null; label: string; list: string[]; onChange: (l: string[]) => void; autoFocus?: boolean }) {
  const [v, setV] = useState("");
  const [bad, setBad] = useState(false);
  // People you've emailed, as you type (Paper Pa1H C).
  const [hits, setHits] = useState<Hit[]>([]);
  const [hi, setHi] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const q = v.trim();
    if (!q || /[,;]/.test(q) || EMAIL.test(q)) { setHits([]); return; }
    const n = ++seq.current;
    const t = setTimeout(() => {
      peopleSearch(q).then((r) => {
        if (n !== seq.current) return;
        setHits(r.filter((h) => !list.some((l) => bare(l).toLowerCase() === h.email)));
        setHi(0);
      }).catch(() => null);
    }, 140);
    return () => clearTimeout(t);
  }, [v, list]);
  const take = (h: Hit) => {
    const a = h.name ? `${h.name.replace(/[<>",]/g, "")} <${h.email}>` : h.email;
    onChange([...list, a]);
    setV(""); setHits([]); setBad(false);
  };
  const add = () => {
    const parts = v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return true;
    const ok = parts.filter((p) => EMAIL.test(p));
    if (ok.length !== parts.length) { setBad(true); return false; }
    onChange([...list, ...ok.filter((p) => !list.some((l) => bare(l).toLowerCase() === p.toLowerCase()))]);
    setV(""); setBad(false);
    return true;
  };
  const q = v.trim().toLowerCase();
  const mark = (s: string) => {
    const i = s.toLowerCase().indexOf(q);
    return q && i >= 0 ? <>{s.slice(0, i)}<b>{s.slice(i, i + q.length)}</b>{s.slice(i + q.length)}</> : s;
  };
  return (
    <div className="mc-row">
      <span className="mc-l">{label}</span>
      <div className="mc-ppl">
        {list.map((p) => (
          <span key={p} className="mc-p" title={bare(p)}><PersonName name={nameOf(p)} email={bare(p)} back="Back to email" />{spell && bare(p).toLowerCase() === spell && nameOf(p) !== bare(p) ? <small>{bare(p)}</small> : null}<button type="button" className="mc-px" aria-label={`Remove ${nameOf(p)}`} onClick={() => onChange(list.filter((x) => x !== p))}>×</button></span>
        ))}
        <span className="mc-ac">
          <input
            value={v} autoFocus={autoFocus} aria-label={`Add to ${label}`} className={bad ? "bad" : undefined}
            placeholder={list.length ? "" : "Name or email"} role="combobox" aria-expanded={hits.length > 0} aria-autocomplete="list"
            onChange={(e) => { setV(e.target.value); setBad(false); }}
            onKeyDown={(e) => {
              if (hits.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setHi((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length); return; }
              if (hits.length && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setHits([]); return; }
              if (hits.length && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); take(hits[hi] ?? hits[0]); return; }
              if ((e.key === "Enter" || e.key === "," || e.key === "Tab") && v.trim()) { if (!add() || e.key !== "Tab") e.preventDefault(); }
              else if (e.key === "Backspace" && !v && list.length) onChange(list.slice(0, -1));
            }}
            onBlur={() => { setTimeout(() => { setHits([]); }, 120); if (v.trim() && EMAIL.test(v.trim())) add(); }}
          />
          {hits.length ? (
            <div className="mc-sug" role="listbox" aria-label="People you've emailed">
              {hits.map((h, i) => (
                <button key={h.email} type="button" role="option" aria-selected={i === hi} className={i === hi ? "on" : undefined}
                  onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setHi(i)} onClick={() => take(h)}>
                  <span className="n">{h.name ? mark(h.name) : mark(h.email.split("@")[0])}</span>
                  <span className="e">{mark(h.email)}</span>
                  <span className="t">{ago(h.last)}</span>
                </button>
              ))}
              <p>People you&apos;ve emailed, from all your Gmail accounts</p>
            </div>
          ) : null}
        </span>
      </div>
    </div>
  );
}

export function MailComposer({ loopId = "", fresh, forward = false, start, dock, restore, snapRef, draft, canWrite, later, onClose, onSent, onQueue, onKeep, onFailed, onHandoff, onReply }: {
  loopId?: string; draft: string | null; canWrite: boolean; later?: Partial<LaterDefaults> | null;
  /** A new email, not a reply ("Email Ivailo" from a person): who it starts addressed to. */
  fresh?: { to: string[] };
  onClose: () => void;
  /** Sent or scheduled: the item leaves the list; undo (scheduled only) brings it back. */
  onSent: (msg: string, undo?: () => Promise<void>) => void;
  /** Open as a forward: To is empty and focused, their files go along (triage, Paper Pb1V). */
  forward?: boolean;
  /** Picked in triage's Reply menu: just them, or everyone. */
  start?: "reply" | "all";
  /** Pinned under a thread (Paper Pa23): folds, pops out, and leaves the keyboard alone until Reply is asked for. */
  dock?: Dock;
  /** Docked: what you changed, when the box goes away without sending, so it's there when you come back. */
  onKeep?: (s: MailSnap) => void;
  /** Docked: it went out as you moved on, and didn't make it. */
  onFailed?: (error: string) => void;
  /** Put back what was here before (an undone forward, or one closed halfway). */
  restore?: MailSnap | null;
  /** Reads what's in the composer right now, so the page can keep it when it closes. */
  snapRef?: React.RefObject<(() => MailSnap) | null>;
  /** The page runs the 10 seconds to undo and the send, so it can move on right away. */
  onQueue?: (q: QueuedMail) => void;
  /** Offered under a forward: hand it off instead, which is tracked. */
  onHandoff?: () => void;
  /** A Missive forward: replies are written in Missive's own box, so picking one switches to it. */
  onReply?: (all: boolean) => void;
}) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(restore?.mode ?? (forward ? "forward" : "reply"));
  const [to, setTo] = useState<string[]>(restore?.to ?? []);
  const [cc, setCc] = useState<string[]>(restore?.cc ?? []);
  const [bcc, setBcc] = useState<string[]>(restore?.bcc ?? []);
  const [showBcc, setShowBcc] = useState(!!restore?.bcc.length);
  const [from, setFrom] = useState(restore?.from ?? "");
  const [quote, setQuote] = useState(restore?.quote ?? true);
  const [showQuote, setShowQuote] = useState(forward);
  const [files, setFiles] = useState<File[]>(restore?.files ?? []);
  const [keep, setKeep] = useState<string[]>(restore?.keep ?? []);
  const [menu, setMenu] = useState<"mode" | "from" | "send" | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState<"writing" | "sending" | null>(null);
  const [pend, setPend] = useState<Pending | null>(null);
  const [empty, setEmpty] = useState(!draft && !restore?.html.replace(/<[^>]+>|&nbsp;/g, "").trim());
  const [subject, setSubject] = useState("");
  // Draft from a note (Pb1W): what the last Write it wrote from, and a pending "Send this as is?".
  const [wrote, setWrote] = useState<Written | null>(null);
  const [asIs, setAsIs] = useState<{ at: string | null; label: string; blank: string | null } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sel = useRef<Range | null>(null);
  const fired = useRef(false);
  const defaults = laterDefaults(later);
  const app = ctx?.via === "missive" ? "Missive" : "Gmail";
  // Changed by hand (or by Write it): a refresh that brings a newer draft must not replace it.
  const dirty = useRef(!!restore);

  useEffect(() => {
    let on = true;
    if (fresh) {
      newMailInfo().then((r) => {
        if (!on) return;
        if (!r.ok) { setErr(r.error); return; }
        setCtx({ ok: true, from: r.from, defaultFrom: r.defaultFrom, to: fresh.to, ccAll: [], subject: "", quoted: { from: "", date: null }, files: [] });
        setFrom(r.defaultFrom); setTo(fresh.to);
      }).catch(() => { if (on) setErr("Couldn't get your Gmail addresses."); });
      return () => { on = false; };
    }
    composeInfo(loopId).then((r) => {
      if (!on) return;
      if (!r.ok) { setErr(r.error); return; }
      setCtx(r);
      if (restore?.from) return;
      setFrom(r.defaultFrom);
      setKeep(r.files.map((f) => f.id));
      if (forward) return;
      setTo(r.to);
      // Reply all when others were on the email, like the one-tap send; one tap switches.
      if (r.ccAll.length && start !== "reply") { setMode("all"); setCc(r.ccAll); }
    }).catch(() => { if (on) setErr("Couldn't get who this goes to."); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopId]);
  // Claude's changes from the panel beside it. Paragraphs that stay the same keep their formatting, and the new ones
  // are marked with the browser's highlighter, which never becomes part of the email.
  const before = useRef<string[]>([]);
  useDockText(dock, () => said(body.current), (a) => {
    const b = body.current;
    if (!b) return;
    const same = (s: string) => s.replace(/\s+/g, " ").trim();
    const was = b.innerHTML;
    clearMarks();
    if (a.undo) b.innerHTML = before.current.pop() ?? toHtml(a.text);
    else {
      before.current.push(was);
      const old = new Map(Array.from(b.children).map((c) => [same((c as HTMLElement).innerText), c.outerHTML]));
      b.innerHTML = a.text.trim().split(/\n{2,}/).map((p) => old.get(same(p)) ?? toHtml(p)).join("<div><br></div>");
      if (a.mark) markNew(Array.from(b.children).filter((c) => same((c as HTMLElement).innerText) && !old.has(same((c as HTMLElement).innerText))));
    }
    dirty.current = true; setWrote(null); setAsIs(null); setErr(null); setEmpty(!b.textContent?.trim());
  });
  useEffect(() => clearMarks, []);
  useEffect(() => {
    if (body.current && restore && !body.current.innerHTML) body.current.innerHTML = restore.html;
    else if (body.current && draft && !dirty.current) { body.current.innerHTML = toHtml(draft); setEmpty(false); }
    if (dock || (forward && !restore?.to.length)) return; // docked: below; a forward: who it goes to comes first
    toEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  // Docked, the draft only shows until you ask to write, so D, L and the arrows keep working.
  const focusN = dock?.focus ?? 0, popped = !!dock?.popped;
  useEffect(() => { if (focusN || popped) toEnd(); }, [focusN, popped]);

  /** The cursor at the end of what's there. */
  function toEnd() {
    const b = body.current;
    if (!b) return;
    b.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(b); r.collapse(false);
    const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
  }

  const pickMode = (m: Mode) => {
    if (onReply && m !== "forward") { setMenu(null); onReply(m === "all"); return; }
    dirty.current = true;
    setMode(m); setMenu(null);
    if (!ctx) return;
    if (m === "forward") { setTo([]); setCc([]); }
    else { setTo(ctx.to); setCc(m === "all" ? ctx.ccAll : []); }
  };
  const fmt = (cmd: string, arg?: string) => { body.current?.focus(); document.execCommand(cmd, false, arg); dirty.current = true; setEmpty(!body.current?.textContent?.trim()); };
  const askLink = () => {
    const s = getSelection();
    sel.current = s && s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    setLink("https://");
  };
  const putLink = () => {
    const url = (link ?? "").trim();
    setLink(null);
    if (!/^(https?:\/\/|mailto:)\S+\.\S+/i.test(url)) return;
    body.current?.focus();
    const s = getSelection();
    if (sel.current && s) { s.removeAllRanges(); s.addRange(sel.current); }
    if (s && s.toString()) document.execCommand("createLink", false, url);
    else document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(url)}</a>&nbsp;`);
  };
  /** Write it (⌘J): whatever is in the box is the note; the reply reads the thread, past emails, Who matters, the calendar. */
  const rewrite = async (again?: string) => {
    // Not while a send is counting down: what goes out must be what Kevin read.
    if (busy || pend || fired.current || !body.current) return;
    const prev = again !== undefined && wrote ? wrote.prev : body.current.innerHTML;
    const note = again ?? (body.current.innerText ?? "").trim();
    setBusy("writing"); setErr(null); setAsIs(null);
    const r = await draftReply(loopId, note).catch(() => null);
    setBusy(null);
    if (r && "text" in r && r.text && body.current) {
      body.current.innerHTML = toHtml(r.text); setEmpty(false); dirty.current = true;
      setWrote({ note, prev, used: ("used" in r && r.used) || [], blanks: ("blanks" in r && r.blanks) || [] });
    } else setErr(r && "queued" in r && r.queued ? "I'll write it at the next check-in." : "Couldn't write it right now.");
  };
  const undoWrite = () => {
    if (!wrote || !body.current) return;
    body.current.innerHTML = wrote.prev; setEmpty(!body.current.textContent?.trim()); setWrote(null);
  };
  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    if (next.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD) { setErr("Files over 3 MB can't go from here yet. Attach them in " + app + "."); return; }
    setFiles(next); setErr(null); dirty.current = true;
  };

  const who = to.length ? `${to.map(first).join(", ")}${cc.length ? ` (cc ${cc.map(first).join(", ")})` : ""}` : "";
  const blocked = !ctx || !to.length || (empty && mode !== "forward") || (!!fresh && !subject.trim()) || !!busy || !!pend;

  const snap = (): MailSnap => ({ mode, to, cc, bcc, from, html: body.current?.innerHTML ?? "", quote, files, keep });
  useEffect(() => {
    if (!snapRef) return;
    snapRef.current = snap;
    return () => { snapRef.current = null; };
  });

  const go = async (at: string | null, m: MailSnap) => {
    if (fired.current || !ctx) return;
    fired.current = true;
    setBusy("sending");
    const r = fresh
      ? await encode(files).then((enc) => sendNewEmail({ to, cc, bcc, from, subject, html: m.html, files: enc })).catch((e: Error) => ({ ok: false, error: e.message }) as { ok: boolean; error?: string })
      : await deliverMail(loopId, m, at);
    setBusy(null);
    if (!r.ok) { fired.current = false; setErr(r.error ?? "Didn't send"); if (gone.current) onFailed?.(r.error ?? "Didn't send"); return; }
    if (at && ctx.via === "missive") onSent(`Goes ${whenLabel(new Date(at))} to ${who}. It's scheduled in Missive until then.`);
    else if (at) onSent(`Goes ${whenLabel(new Date(at))} to ${who}. It's in your Gmail drafts until then.`, async () => { await unschedule(loopId); });
    else onSent(`${fresh ? "Emailed" : mode === "forward" ? "Forwarded" : "Sent"} ${fresh ? who : `to ${who}`}`);
  };
  /** 10 seconds to take it back, then it goes (or is scheduled). */
  const send = (at: string | null, label: string, sure = false) => {
    setMenu(null);
    if (blocked) return;
    setErr(null);
    // A rough note never goes out by accident: ask once (Kevin's pick, Dec 18).
    const typed = body.current?.innerText ?? "";
    if (!sure && mode !== "forward" && !wrote && looksLikeNote(typed, "mail")) { setAsIs({ at, label, blank: null }); dock?.onFold(false); return; }
    if (!sure && mode !== "forward" && blankIn(typed)) { setAsIs({ at, label, blank: blankIn(typed) }); dock?.onFold(false); return; }
    setAsIs(null);
    if (onQueue) { onQueue({ snap: snap(), who, at, label }); return; }
    let left = 10;
    const m = snap();
    waiting.current = () => void go(at, m);
    setPend({ left, at, label });
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      left -= 1;
      if (left > 0) { setPend((p) => (p ? { ...p, left } : p)); return; }
      if (timer.current) clearInterval(timer.current);
      timer.current = null; waiting.current = null;
      setPend(null);
      void go(at, m);
    }, 1000);
  };
  const undo = () => { if (timer.current) clearInterval(timer.current); timer.current = null; waiting.current = null; setPend(null); };
  /** The send that's counting down, if any. */
  const waiting = useRef<(() => void) | null>(null);
  const gone = useRef(false);
  const last = useRef({ snap, onKeep, docked: !!dock });
  last.current = { snap, onKeep, docked: !!dock };
  useLayoutEffect(() => {
    const el = body.current;
    gone.current = false;
    return () => {
      gone.current = true;
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      const l = last.current;
      if (!l.docked) return;
      if ((dirty.current || waiting.current) && !fired.current) l.onKeep?.({ ...l.snap(), html: el?.innerHTML ?? "" });
      // Send was already pressed: moving on sends it now rather than losing it.
      const w = waiting.current; waiting.current = null; w?.();
    };
  }, []);
  const sendRef = dock?.sendRef;
  useEffect(() => {
    if (!sendRef) return;
    sendRef.current = () => send(null, "now");
    return () => { sendRef.current = null; };
  });

  const onKey = (e: React.KeyboardEvent) => {
    if (passKey(dock, e)) return;
    const m = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") { e.stopPropagation(); if (menu) setMenu(null); else if (link !== null) setLink(null); else if (pend) undo(); else if (dock) dockEsc(dock, onClose); else if (onQueue) onClose(); return; }
    if (m && e.key === "Enter") { e.preventDefault(); send(null, "now"); return; }
    if (m && (e.key === "k" || e.key === "K")) { e.preventDefault(); e.stopPropagation(); askLink(); return; }
    if (m && (e.key === "j" || e.key === "J") && canWrite && mode !== "forward" && !fresh) { e.preventDefault(); e.stopPropagation(); void rewrite(); return; }
    // Keep the app's single-key shortcuts out of the way while typing.
    e.stopPropagation();
  };

  const fromList = ctx?.from ?? [];
  const sig = fromList.find((f) => f.email === from)?.signature ?? "";
  const kept = ctx?.files.filter((f) => keep.includes(f.id)) ?? [];
  const fileNames = [...(mode === "forward" ? kept.map((f) => f.name) : []), ...files.map((f) => f.name)];

  // A no-reply address, and what To holds instead (Paper Pa28).
  const deadLine = mode === "forward" ? null : noReplyLine(ctx?.noReply, to);

  const people = (set: (l: string[]) => void) => (l: string[]) => { dirty.current = true; set(l); };

  return (
    <DockFrame dock={dock}>
    <div className="mc" onKeyDown={onKey}>
      <div className="mc-top">
        {fresh ? <span className="mc-mode">New email</span> : <span className="mc-pop">
          <button type="button" className="mc-mode" aria-haspopup="menu" aria-expanded={menu === "mode"} onClick={() => setMenu(menu === "mode" ? null : "mode")}>
            {mode === "reply" ? "Reply" : mode === "all" ? "Reply all" : "Forward"} <i>▾</i>
          </button>
          {menu === "mode" ? (
            <PopMenu className="mc-menu" onClose={() => setMenu(null)}>
              <button role="menuitem" onClick={() => pickMode("reply")}><span>Reply</span><small>{ctx ? first(ctx.to[0] ?? "") : ""}</small></button>
              {ctx?.ccAll.length ? <button role="menuitem" onClick={() => pickMode("all")}><span>Reply all</span><small>+{ctx.ccAll.length}</small></button> : null}
              <button role="menuitem" onClick={() => pickMode("forward")}><span>Forward</span><small>{ctx?.files.length ? `with ${ctx.files.length} ${ctx.files.length === 1 ? "file" : "files"}` : ""}</small></button>
            </PopMenu>
          ) : null}
        </span>}
        {dock ? <DockLine dock={dock} text={words(body.current) || draft || ""} /> : null}
        <span className="sp" />
        <span className="mc-pop mc-frompop">
          {fromList.length > 1 ? (
            <button type="button" className="mc-from" aria-haspopup="menu" aria-expanded={menu === "from"} onClick={() => setMenu(menu === "from" ? null : "from")}>from {from} <i>▾</i></button>
          ) : <span className="mc-from">{from ? `from ${from}` : ""}</span>}
          {menu === "from" ? (
            <PopMenu className="mc-menu right" onClose={() => setMenu(null)}>
              {fromList.map((f) => <button key={f.email} role="menuitem" onClick={() => { setFrom(f.email); setMenu(null); }}><span>{f.email}</span><small>{f.email === from ? "✓" : ""}</small></button>)}
            </PopMenu>
          ) : null}
        </span>
        {dock ? <DockButtons dock={dock} busy={!!pend} onClose={onClose} closeLabel="Close the reply" />
          : <button type="button" className="mc-x" aria-label={mode === "forward" ? "Close the forward" : "Close the reply"} onClick={onClose}>✕</button>}
      </div>
      <DockPeek dock={dock} />

      {!ctx && err ? <p className="mc-err" role="alert">{err}</p> : null}
      {ctx || forward ? (
        <>
          <People label="To" list={to} onChange={people(setTo)} autoFocus={mode === "forward" && !to.length} spell={deadLine ? ctx?.noReply?.to : null} />
          {deadLine ? <p className="mc-dead">{deadLine}</p> : null}
          <div className="mc-cc">
            <People label="Cc" list={cc} onChange={people(setCc)} />
            {!showBcc ? <button type="button" className="mc-bcc" onClick={() => setShowBcc(true)}>Bcc</button> : null}
          </div>
          {showBcc ? <People label="Bcc" list={bcc} onChange={people(setBcc)} autoFocus /> : null}
          {fresh ? (
            <div className="mc-row mc-subj">
              <span className="mc-l">Subject</span>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" placeholder="What it's about" />
            </div>
          ) : null}
        </>
      ) : <p className="mc-note">{err ? "" : "Getting who this goes to…"}</p>}

      <div className="mc-mid">
      {wrote ? <NoteLine w={wrote} busy={busy === "writing"} onAgain={(n) => void rewrite(n)} onUndo={undoWrite} /> : null}
      <div
        ref={body} className="mc-body" contentEditable={!pend && busy !== "sending"} suppressContentEditableWarning role="textbox" aria-multiline="true"
        aria-label={fresh ? "Your email" : mode === "forward" ? "Your note" : "Your reply"} data-empty={empty || undefined} data-ph={fresh ? "Write your email" : mode === "forward" ? "Add a note (optional)" : canWrite ? WRITE_PH : "Write your reply"}
        onInput={() => { dirty.current = true; const none = !body.current?.textContent?.trim(); setEmpty(none); if (none) setWrote(null); dock?.onEdit?.(said(body.current)); }}
        onPaste={(e) => {
          // Pasted text comes in plain; formatting is yours to add (keeps odd pasted styles out of the email).
          const t = e.clipboardData.getData("text/plain");
          if (t) { e.preventDefault(); document.execCommand("insertText", false, t); }
        }}
      />
      {link !== null ? (
        <form className="mc-link" onSubmit={(e) => { e.preventDefault(); putLink(); }}>
          <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} aria-label="Link address" />
          <button type="submit">Add link</button>
          <button type="button" className="ghost" onClick={() => setLink(null)}>Cancel</button>
        </form>
      ) : null}

      {wrote ? <UsedLine w={wrote} /> : null}
      {sig ? <div className="mc-sig" aria-label="Your Gmail signature, added when it sends" dangerouslySetInnerHTML={{ __html: sig }} />
        : ctx?.via === "missive" ? <p className="mc-note">No signature on forwards from {from}.</p>
        : ctx ? <p className="mc-note">No Gmail signature for {from}. <a href="https://mail.google.com/mail/#settings/general" target="_blank" rel="noreferrer">Add one in Gmail</a></p> : null}

      <div className="mc-under">
        {ctx && !fresh ? (
          <button type="button" className={`mc-more${showQuote ? " on" : ""}`} aria-label="Quoted email" title={mode === "forward" ? "The forwarded email" : "The email you're answering, quoted below"} onClick={() => setShowQuote(!showQuote)}>···</button>
        ) : null}
        {showQuote && ctx ? (
          <span className="mc-q">
            {mode === "forward" ? `${ctx.quoted.from}'s email goes below your note` : quote ? `${ctx.quoted.from}'s email is quoted below` : `${ctx.quoted.from}'s email is left out`}
            {mode !== "forward" ? <> · <button type="button" className="link" onClick={() => setQuote(!quote)}>{quote ? "Leave it out" : "Put it back"}</button></> : null}
          </span>
        ) : null}
        <span className="sp" />
        {fileNames.length ? (
          <span className="mc-file" title={fileNames.join(", ")}>
            <b aria-hidden="true" />{fileNames.length > 2 ? `${fileNames.length} files` : fileNames.join(", ")}
            <button type="button" aria-label="Remove files" onClick={() => { setFiles([]); setKeep([]); }}>×</button>
          </span>
        ) : null}
      </div>
      {mode === "forward" && ctx && (ctx.files.length > 1 || kept.length < ctx.files.length) ? (
        <div className="mc-keep">
          {ctx.files.map((f) => (
            <label key={f.id}><input type="checkbox" checked={keep.includes(f.id)} onChange={(e) => setKeep(e.target.checked ? [...keep, f.id] : keep.filter((k) => k !== f.id))} /> {f.name} <small>{kb(f.size)}</small></label>
          ))}
        </div>
      ) : null}
      </div>
      {err && ctx ? <p className="mc-err" role="alert">{err}</p> : null}
      {dock?.below}

      {asIs ? <AsIsAsk blank={asIs.blank} onCancel={() => setAsIs(null)} onWrite={() => void rewrite()} onSend={() => send(asIs.at, asIs.label, true)} /> : null}
      <div className="mc-act">
        <span className="mc-pop">
          <span className="mc-send">
            <button type="button" className="primary" disabled={blocked} onClick={() => send(null, "now")}>{busy === "sending" ? "Sending…" : mode === "forward" ? "Forward" : "Send"}</button>
            {fresh ? null : <button type="button" className="primary mc-caret" disabled={blocked} aria-label="Send later" aria-haspopup="menu" aria-expanded={menu === "send"} onClick={() => setMenu(menu === "send" ? null : "send")}>▾</button>}
          </span>
          {menu === "send" ? (
            <PopMenu className="mc-menu up" label="Send later" onClose={() => setMenu(null)}>
              {laterOptions(defaults).map((o) => (
                <button key={o.key} role="menuitem" onClick={() => send(o.at.toISOString(), whenLabel(o.at))}><span>Send {o.label.toLowerCase()}</span><small>{whenLabel(o.at)}</small></button>
              ))}
              <hr />
              <form className="tri-date" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("at"); const t = v ? new Date(String(v)) : null; if (t && t.getTime() > Date.now() + 60_000) send(t.toISOString(), whenLabel(t)); }}>
                <input type="datetime-local" name="at" required aria-label="Send at" />
                <button type="submit" className="primary">Set</button>
              </form>
            </PopMenu>
          ) : null}
        </span>
        <span className="mc-ic">
          <button type="button" aria-label="Bold" title="Bold ⌘B" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt("bold")}><b>B</b></button>
          <button type="button" aria-label="Italic" title="Italic ⌘I" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt("italic")}><i>I</i></button>
          <button type="button" aria-label="Link" title="Link ⌘K" onMouseDown={(e) => e.preventDefault()} onClick={askLink}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1" /></svg>
          </button>
          <button type="button" aria-label="List" title="List" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt("insertUnorderedList")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4.5h7M6 8h7M6 11.5h7" /><circle cx="3.2" cy="4.5" r=".9" /><circle cx="3.2" cy="8" r=".9" /><circle cx="3.2" cy="11.5" r=".9" /></svg>
          </button>
          <i className="mc-sep" />
          <button type="button" aria-label="Attach a file" title="Attach" onMouseDown={(e) => e.preventDefault()} onClick={() => fileIn.current?.click()}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 5l-4.8 4.8a1.3 1.3 0 001.8 1.8l5-5a2.6 2.6 0 00-3.7-3.7l-5 5a3.9 3.9 0 005.5 5.5L13.5 9" /></svg>
          </button>
          <input ref={fileIn} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          {canWrite && mode !== "forward" && !fresh ? <button type="button" className="mc-rw" title="Turns what you typed into the reply, from the thread, your past emails with them and your calendar" onClick={() => void rewrite()} disabled={!!busy || !!pend}>{busy === "writing" ? "Writing…" : wrote ? "Write again" : "Write it"} <kbd>⌘J</kbd></button> : null}
        </span>
        <span className="sp" />
        {pend ? (
          <span className="mc-hint" role="status">{pend.at ? `Scheduling for ${pend.label}` : `Sending to ${who}`} in {pend.left}s · <button type="button" className="link" onClick={undo}>Undo</button></span>
        ) : dock?.extra ? <><span className="dk-extra">{dock.extra}</span><span className="mc-hint alt">⌘↵ · 10s to undo</span></>
          : <span className="mc-hint">⌘↵ · 10s to undo</span>}
      </div>
      {mode === "forward" && onHandoff ? <p className="mc-note mc-ho">Want them to handle it? <button type="button" className="link" onClick={onHandoff}>Hand off instead</button>, and I&apos;ll watch for it.</p> : null}
    </div>
    </DockFrame>
  );
}
