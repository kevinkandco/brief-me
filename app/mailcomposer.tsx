"use client";

import { useEffect, useRef, useState } from "react";
import { composeInfo, draftReply, sendEmail, unschedule } from "./actions";
import { laterDefaults, laterOptions, whenLabel, type LaterDefaults } from "@/lib/later";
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

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const bare = (a: string) => (a.match(/<([^>]+)>/)?.[1] ?? a).trim();
const nameOf = (a: string) => a.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim() || bare(a);
const first = (a: string) => nameOf(a).split(/[\s@]/)[0];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (t: string) => t.trim().split(/\n{2,}/).map((p) => `<div>${esc(p).replace(/\n/g, "<br>")}</div>`).join("<div><br></div>");
const kb = (n: number) => (n > 900_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// A server action carries the files; Vercel caps a request near 4.5 MB, and base64 adds a third.
const MAX_UPLOAD = 3_200_000;

function People({ label, list, onChange, autoFocus }: { label: string; list: string[]; onChange: (l: string[]) => void; autoFocus?: boolean }) {
  const [v, setV] = useState("");
  const [bad, setBad] = useState(false);
  const add = () => {
    const parts = v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return true;
    const ok = parts.filter((p) => EMAIL.test(p));
    if (ok.length !== parts.length) { setBad(true); return false; }
    onChange([...list, ...ok.filter((p) => !list.some((l) => bare(l).toLowerCase() === p.toLowerCase()))]);
    setV(""); setBad(false);
    return true;
  };
  return (
    <div className="mc-row">
      <span className="mc-l">{label}</span>
      <div className="mc-ppl">
        {list.map((p) => (
          <span key={p} className="mc-p" title={bare(p)}>{nameOf(p)}<button type="button" aria-label={`Remove ${nameOf(p)}`} onClick={() => onChange(list.filter((x) => x !== p))}>×</button></span>
        ))}
        <input
          value={v} autoFocus={autoFocus} aria-label={`Add to ${label}`} className={bad ? "bad" : undefined}
          placeholder={list.length ? "" : "name@email.com"}
          onChange={(e) => { setV(e.target.value); setBad(false); }}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === "," || e.key === "Tab") && v.trim()) { if (!add() || e.key !== "Tab") e.preventDefault(); }
            else if (e.key === "Backspace" && !v && list.length) onChange(list.slice(0, -1));
          }}
          onBlur={() => { if (v.trim()) add(); }}
        />
      </div>
    </div>
  );
}

export function MailComposer({ loopId, draft, canWrite, later, onClose, onSent }: {
  loopId: string; draft: string | null; canWrite: boolean; later?: Partial<LaterDefaults> | null;
  onClose: () => void;
  /** Sent or scheduled: the item leaves the list; undo (scheduled only) brings it back. */
  onSent: (msg: string, undo?: () => Promise<void>) => void;
}) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("reply");
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [showBcc, setShowBcc] = useState(false);
  const [from, setFrom] = useState("");
  const [quote, setQuote] = useState(true);
  const [showQuote, setShowQuote] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [keep, setKeep] = useState<string[]>([]);
  const [menu, setMenu] = useState<"mode" | "from" | "send" | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState<"writing" | "sending" | null>(null);
  const [pend, setPend] = useState<Pending | null>(null);
  const [empty, setEmpty] = useState(!draft);
  const body = useRef<HTMLDivElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sel = useRef<Range | null>(null);
  const fired = useRef(false);
  const defaults = laterDefaults(later);

  useEffect(() => {
    let on = true;
    composeInfo(loopId).then((r) => {
      if (!on) return;
      if (!r.ok) { setErr(r.error); return; }
      setCtx(r); setFrom(r.defaultFrom); setTo(r.to);
      // Reply all when others were on the email, like the one-tap send; one tap switches.
      if (r.ccAll.length) { setMode("all"); setCc(r.ccAll); }
      setKeep(r.files.map((f) => f.id));
    }).catch(() => { if (on) setErr("Couldn't get who this goes to."); });
    return () => { on = false; };
  }, [loopId]);
  useEffect(() => {
    if (body.current && draft) body.current.innerHTML = toHtml(draft);
    body.current?.focus();
    // Put the cursor at the end of the draft.
    const r = document.createRange(); if (body.current) { r.selectNodeContents(body.current); r.collapse(false); const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); }
  }, [draft]);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const pickMode = (m: Mode) => {
    setMode(m); setMenu(null);
    if (!ctx) return;
    if (m === "forward") { setTo([]); setCc([]); }
    else { setTo(ctx.to); setCc(m === "all" ? ctx.ccAll : []); }
  };
  const fmt = (cmd: string, arg?: string) => { body.current?.focus(); document.execCommand(cmd, false, arg); setEmpty(!body.current?.textContent?.trim()); };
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
  const rewrite = async () => {
    setBusy("writing");
    const r = await draftReply(loopId).catch(() => null);
    setBusy(null);
    if (r && "text" in r && r.text && body.current) { body.current.innerHTML = toHtml(r.text); setEmpty(false); }
    else setErr(r && "queued" in r && r.queued ? "I'll write it at the next check-in." : "Couldn't write it right now.");
  };
  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    if (next.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD) { setErr("Files over 3 MB can't go from here yet. Attach them in Gmail."); return; }
    setFiles(next); setErr(null);
  };

  const who = to.length ? `${to.map(first).join(", ")}${cc.length ? ` (cc ${cc.map(first).join(", ")})` : ""}` : "";
  const blocked = !ctx || !to.length || (empty && mode !== "forward") || !!busy || !!pend;

  const go = async (at: string | null) => {
    if (fired.current || !ctx) return;
    fired.current = true;
    setBusy("sending");
    const enc = await Promise.all(files.map(async (f) => {
      const buf = new Uint8Array(await f.arrayBuffer());
      let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return { name: f.name, type: f.type || "application/octet-stream", b64: btoa(s) };
    }));
    const r = await sendEmail(loopId, {
      mode, to, cc, bcc, from, html: body.current?.innerHTML ?? "", quote, files: enc, keep: mode === "forward" ? keep : [], at,
    }).catch((e: Error) => ({ ok: false, error: e.message }) as { ok: boolean; error?: string });
    setBusy(null);
    if (!r.ok) { fired.current = false; setErr(r.error ?? "Didn't send"); return; }
    if (at) onSent(`Goes ${whenLabel(new Date(at))} to ${who}. It's in your Gmail drafts until then.`, async () => { await unschedule(loopId); });
    else onSent(`${mode === "forward" ? "Forwarded" : "Sent"} to ${who}`);
  };
  /** 10 seconds to take it back, then it goes (or is scheduled). */
  const send = (at: string | null, label: string) => {
    setMenu(null);
    if (blocked) return;
    setErr(null);
    let left = 10;
    setPend({ left, at, label });
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      left -= 1;
      if (left > 0) { setPend((p) => (p ? { ...p, left } : p)); return; }
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      setPend(null);
      void go(at);
    }, 1000);
  };
  const undo = () => { if (timer.current) clearInterval(timer.current); timer.current = null; setPend(null); };

  const onKey = (e: React.KeyboardEvent) => {
    const m = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") { e.stopPropagation(); if (menu) setMenu(null); else if (link !== null) setLink(null); else if (pend) undo(); return; }
    if (m && e.key === "Enter") { e.preventDefault(); send(null, "now"); return; }
    if (m && (e.key === "k" || e.key === "K")) { e.preventDefault(); e.stopPropagation(); askLink(); return; }
    // Keep the app's single-key shortcuts out of the way while typing.
    e.stopPropagation();
  };

  const fromList = ctx?.from ?? [];
  const sig = fromList.find((f) => f.email === from)?.signature ?? "";
  const kept = ctx?.files.filter((f) => keep.includes(f.id)) ?? [];
  const fileNames = [...(mode === "forward" ? kept.map((f) => f.name) : []), ...files.map((f) => f.name)];

  return (
    <div className="mc" onKeyDown={onKey}>
      <div className="mc-top">
        <span className="mc-pop">
          <button type="button" className="mc-mode" aria-haspopup="menu" aria-expanded={menu === "mode"} onClick={() => setMenu(menu === "mode" ? null : "mode")}>
            {mode === "reply" ? "Reply" : mode === "all" ? "Reply all" : "Forward"} <i>▾</i>
          </button>
          {menu === "mode" ? (
            <div className="tri-pop mc-menu" role="menu">
              <button role="menuitem" onClick={() => pickMode("reply")}><span>Reply</span><small>{ctx ? first(ctx.to[0] ?? "") : ""}</small></button>
              {ctx?.ccAll.length ? <button role="menuitem" onClick={() => pickMode("all")}><span>Reply all</span><small>+{ctx.ccAll.length}</small></button> : null}
              <button role="menuitem" onClick={() => pickMode("forward")}><span>Forward</span><small>{ctx?.files.length ? `with ${ctx.files.length} ${ctx.files.length === 1 ? "file" : "files"}` : ""}</small></button>
            </div>
          ) : null}
        </span>
        <span className="sp" />
        <span className="mc-pop">
          {fromList.length > 1 ? (
            <button type="button" className="mc-from" aria-haspopup="menu" onClick={() => setMenu(menu === "from" ? null : "from")}>from {from} <i>▾</i></button>
          ) : <span className="mc-from">{from ? `from ${from}` : ""}</span>}
          {menu === "from" ? (
            <div className="tri-pop mc-menu right" role="menu">
              {fromList.map((f) => <button key={f.email} role="menuitem" onClick={() => { setFrom(f.email); setMenu(null); }}><span>{f.email}</span><small>{f.email === from ? "✓" : ""}</small></button>)}
            </div>
          ) : null}
        </span>
        <button type="button" className="mc-x" aria-label="Close the reply" onClick={onClose}>✕</button>
      </div>

      {ctx ? (
        <>
          <People label="To" list={to} onChange={setTo} autoFocus={mode === "forward" && !to.length} />
          <div className="mc-cc">
            <People label="Cc" list={cc} onChange={setCc} />
            {!showBcc ? <button type="button" className="mc-bcc" onClick={() => setShowBcc(true)}>Bcc</button> : null}
          </div>
          {showBcc ? <People label="Bcc" list={bcc} onChange={setBcc} autoFocus /> : null}
        </>
      ) : <p className="mc-note">{err ?? "Getting who this goes to…"}</p>}

      <div
        ref={body} className="mc-body" contentEditable={!pend && busy !== "sending"} suppressContentEditableWarning role="textbox" aria-multiline="true"
        aria-label="Your reply" data-empty={empty || undefined} data-ph={mode === "forward" ? "Add a note (optional)" : "Write your reply"}
        onInput={() => setEmpty(!body.current?.textContent?.trim())}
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

      {sig ? <div className="mc-sig" aria-label="Your Gmail signature, added when it sends" dangerouslySetInnerHTML={{ __html: sig }} />
        : ctx ? <p className="mc-note">No Gmail signature for {from}. <a href="https://mail.google.com/mail/#settings/general" target="_blank" rel="noreferrer">Add one in Gmail</a></p> : null}

      <div className="mc-under">
        {ctx ? (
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
      {mode === "forward" && ctx?.files.length ? (
        <div className="mc-keep">
          {ctx.files.map((f) => (
            <label key={f.id}><input type="checkbox" checked={keep.includes(f.id)} onChange={(e) => setKeep(e.target.checked ? [...keep, f.id] : keep.filter((k) => k !== f.id))} /> {f.name} <small>{kb(f.size)}</small></label>
          ))}
        </div>
      ) : null}
      {err && ctx ? <p className="mc-err" role="alert">{err}</p> : null}

      <div className="mc-act">
        <span className="mc-pop">
          <span className="mc-send">
            <button type="button" className="primary" disabled={blocked} onClick={() => send(null, "now")}>{busy === "sending" ? "Sending…" : mode === "forward" ? "Forward" : "Send"}</button>
            <button type="button" className="primary mc-caret" disabled={blocked} aria-label="Send later" aria-haspopup="menu" onClick={() => setMenu(menu === "send" ? null : "send")}>▾</button>
          </span>
          {menu === "send" ? (
            <div className="tri-pop mc-menu up" role="menu" aria-label="Send later">
              {laterOptions(defaults).map((o) => (
                <button key={o.key} role="menuitem" onClick={() => send(o.at.toISOString(), whenLabel(o.at))}><span>Send {o.label.toLowerCase()}</span><small>{whenLabel(o.at)}</small></button>
              ))}
              <hr />
              <form className="tri-date" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("at"); const t = v ? new Date(String(v)) : null; if (t && t.getTime() > Date.now() + 60_000) send(t.toISOString(), whenLabel(t)); }}>
                <input type="datetime-local" name="at" required aria-label="Send at" />
                <button type="submit" className="primary">Set</button>
              </form>
            </div>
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
          <button type="button" aria-label="Attach a file" title="Attach" onClick={() => fileIn.current?.click()}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 5l-4.8 4.8a1.3 1.3 0 001.8 1.8l5-5a2.6 2.6 0 00-3.7-3.7l-5 5a3.9 3.9 0 005.5 5.5L13.5 9" /></svg>
          </button>
          <input ref={fileIn} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          {canWrite && mode !== "forward" ? <button type="button" className="mc-rw" onClick={rewrite} disabled={!!busy}>{busy === "writing" ? "Writing…" : empty ? "Write it" : "Rewrite"}</button> : null}
        </span>
        <span className="sp" />
        {pend ? (
          <span className="mc-hint" role="status">{pend.at ? `Scheduling for ${pend.label}` : `Sending to ${who}`} in {pend.left}s · <button type="button" className="link" onClick={undo}>Undo</button></span>
        ) : <span className="mc-hint">⌘↵ · 10s to undo</span>}
      </div>
    </div>
  );
}
