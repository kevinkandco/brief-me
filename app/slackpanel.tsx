"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { draftReply, postSlack, slackPeople, slackReact, slackThread } from "./actions";
import { AsIsAsk, NoteLine, UsedLine, WRITE_PH, type Written } from "./notedraft";
import { blankIn, looksLikeNote } from "@/lib/notelike";
import { PanelSection } from "./itempanel";
import { DockButtons, DockFrame, DockLine, DockPeek, dockEsc, passKey, useDockText, type Dock } from "./draftdock";
import "./mailcomposer.css";

/**
 * Slack inside the item panel (Paper Pa1G B v3, approved Dec 11): the conversation as it reads in Slack
 * (names, formatting, files, reactions), a quiet reaction bar on hover where ✅ also clears the item,
 * and a composer with B I code @, "Also send to #channel", Post, and 10s to undo.
 */

type Thread = Extract<Awaited<ReturnType<typeof slackThread>>, { ok: true }>;
type Msg = Thread["msgs"][number];
type Reaction = Msg["reactions"][number];

const QUICK: [string, string][] = [["white_check_mark", "✅"], ["eyes", "👀"], ["+1", "👍"]];
const MORE: [string, string][] = [["pray", "🙏"], ["raised_hands", "🙌"], ["tada", "🎉"], ["heart", "❤️"], ["joy", "😂"], ["fire", "🔥"], ["100", "💯"], ["thinking_face", "🤔"]];
const time = (ts: string) => new Date(Number(ts) * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

/** The conversation, read in place. onDone runs when Kevin's ✅ should clear the item. */
export function SlackConvo({ loopId, onDone, onInfo, since }: { loopId: string; onDone: () => void; onInfo?: (i: { dm: boolean; channelName: string | null }) => void; since?: string }) {
  const [t, setT] = useState<Thread | null | undefined>(undefined);
  const [err, setErr] = useState<{ error: string; missing?: string[] } | null>(null);
  const [view, setView] = useState<Msg["files"][number] | null>(null);
  const [plus, setPlus] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setT(undefined); setErr(null);
    slackThread(loopId).then((r) => { if (!on) return; if (r.ok) { setT(r); onInfo?.({ dm: r.dm, channelName: r.channelName }); } else { setT(null); setErr(r as { error: string; missing?: string[] }); } }).catch(() => { if (on) { setT(null); setErr({ error: "Couldn't load this conversation." }); } });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopId]);

  const toggle = (m: Msg, name: string, glyph: string) => {
    if (!t) return;
    const had = m.reactions.find((r) => r.name === name);
    const add = !had?.mine;
    // Show it right away; Slack catches up.
    const next: Reaction[] = had
      ? m.reactions.map((r) => (r.name === name ? { ...r, mine: add, count: r.count + (add ? 1 : -1) } : r)).filter((r) => r.count > 0)
      : [...m.reactions, { name, emoji: glyph, count: 1, mine: true }];
    setT({ ...t, msgs: t.msgs.map((x) => (x.ts === m.ts ? { ...x, reactions: next } : x)) });
    setPlus(null);
    slackReact(loopId, m.ts, name, add).then((r) => { if (!r.ok) setErr({ error: r.error ?? "Didn't react" }); });
    if (add && name === "white_check_mark") onDone();
  };

  if (t === undefined) return <PanelSection label="In Slack" rule><p className="ip-note" aria-busy="true">Loading the conversation…</p></PanelSection>;
  if (!t) {
    return (
      <PanelSection label="In Slack" rule>
        <p className="ip-note">{err?.error ?? "Couldn't load this conversation."}{err?.missing?.length ? ` It still needs: ${err.missing.join(", ")}.` : ""}</p>
      </PanelSection>
    );
  }
  const earlier = t.more > 0 ? `${t.more} earlier ${t.more === 1 ? "message" : "messages"} in Slack` : null;
  return (
    <PanelSection label={t.dm ? "In your DM" : t.channelName ? `#${t.channelName} · thread` : "In Slack"} rule>
      {earlier ? <p className="ip-note">{earlier}</p> : null}
      <div className="sl">
        {t.msgs.map((m, i) => (
          <Fragment key={m.ts}>
          {/* Their answer that came in while Kevin was in the conversation (Paper Pa1R A): a quiet "Just now" rule. */}
          {since && !m.mine && Number(m.ts) > Number(since) && !t.msgs.slice(0, i).some((x) => !x.mine && Number(x.ts) > Number(since)) ? <div className="sl-new">Just now</div> : null}
          <div className="sl-m">
            {m.image ? <img className="sl-av" src={m.image} alt="" /> : <span className="sl-av">{initials(m.name)}</span>}
            <div className="sl-b">
              <div className="sl-h"><b>{m.name}</b><small>{time(m.ts)}{m.edited ? " · edited" : ""}</small></div>
              {m.html ? <div className="sl-t" dangerouslySetInnerHTML={{ __html: m.html }} /> : null}
              {m.files.length ? (
                <div className="sl-files">
                  {m.files.map((f) => f.thumb
                    ? <button key={f.id} type="button" className="sl-img" onClick={() => setView(f)}><img src={f.thumb} alt={f.name} loading="lazy" /><span>{f.name}</span></button>
                    : <a key={f.id} className="ip-file" href={`${f.url}${/pdf/.test(f.mime) ? "" : "&dl=1"}`} target="_blank" rel="noreferrer"><b className={`ip-fi${/pdf/.test(f.mime) ? " pdf" : ""}`}>{/pdf/.test(f.mime) ? "PDF" : (f.name.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "FILE"}</b><span><em>{f.name}</em><small>{/pdf/.test(f.mime) ? "Open" : "Download"}</small></span></a>)}
                </div>
              ) : null}
              {m.reactions.length ? (
                <div className="sl-rx">
                  {m.reactions.map((r) => (
                    <button key={r.name} type="button" className={r.mine ? "on" : undefined} title={r.mine ? "Take back" : "Add yours"} onClick={() => toggle(m, r.name, r.emoji ?? `:${r.name}:`)}>
                      {r.emoji ?? `:${r.name}:`} {r.count}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className={`sl-bar${plus === m.ts ? " open" : ""}`} role="group" aria-label="React">
              {QUICK.map(([n, g]) => <button key={n} type="button" title={n === "white_check_mark" ? "✅ also clears it here" : n} onClick={() => toggle(m, n, g)}>{g}</button>)}
              <button type="button" aria-label="More reactions" onClick={() => setPlus(plus === m.ts ? null : m.ts)}>+</button>
              {plus === m.ts ? <div className="sl-more">{MORE.map(([n, g]) => <button key={n} type="button" onClick={() => toggle(m, n, g)}>{g}</button>)}</div> : null}
            </div>
          </div>
          </Fragment>
        ))}
      </div>
      {err && t ? <p className="ip-note">{err.error}</p> : null}
      {view ? createPortal(
        <div className="ip-view" role="dialog" aria-label={view.name} onClick={() => setView(null)}>
          <div className="ip-view-bar" onClick={(e) => e.stopPropagation()}>
            <span>{view.name}</span><a href={`${view.url}&dl=1`}>Download</a>
            <button type="button" autoFocus aria-label="Close" onClick={() => setView(null)}>✕</button>
          </div>
          <div className="ip-view-in" onClick={(e) => e.stopPropagation()}><img src={view.url} alt={view.name} /></div>
        </div>, document.body) : null}
    </PanelSection>
  );
}

/** Reply in Slack: mrkdwn as typed, B I code wrap the selection, @ picks a person, Post after 10s to undo. */
export function SlackComposer({ loopId, draft, kept, channelName: givenName, dm: givenDm, canWrite = false, dock, onClose, onSent, onKeep, onQueue, onFailed }: {
  loopId: string; draft: string | null;
  /** Where it posts. Left out (triage, which doesn't show the conversation), it looks. */
  channelName?: string | null; dm?: boolean;
  /** Pinned under the conversation (Paper Pa23). */
  dock?: Dock;
  /** What you changed here before moving on, and where to put it now. */
  kept?: string; onKeep?: (text: string) => void;
  /** Triage: the page runs the 10 seconds, so the next card can show. */
  onQueue?: (q: { send: () => Promise<{ ok: boolean; error?: string }> }) => void;
  onFailed?: (error: string) => void;
  /** Write it (⌘J) turns a rough note into the reply (Paper Pb1W). */
  canWrite?: boolean;
  onClose: () => void; onSent: (msg: string) => void;
}) {
  const [text, setText] = useState(kept ?? draft ?? "");
  const [found, setFound] = useState<{ dm: boolean; channelName: string | null } | null>(null);
  const dm = givenDm ?? found?.dm ?? false, channelName = givenName ?? found?.channelName ?? null;
  const look = givenDm === undefined;
  useEffect(() => {
    if (!look) return;
    let on = true;
    slackThread(loopId).then((r) => { if (on && r.ok) setFound({ dm: r.dm, channelName: r.channelName }); }).catch(() => null);
    return () => { on = false; };
  }, [look, loopId]);
  useDockText(dock, () => text, (a) => { dirty.current = true; setWrote(null); setAsIs(false); setErr(null); setText(a.text); });
  // Until you change it, a newer draft replaces the one showing.
  const dirty = useRef(kept !== undefined);
  useEffect(() => { if (draft && !dirty.current) setText(draft); }, [draft]);
  const [broadcast, setBroadcast] = useState(false);
  const [at, setAt] = useState<{ q: string; list: { id: string; name: string }[] } | null>(null);
  const [mentions, setMentions] = useState<Record<string, string>>({});
  const [pend, setPend] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fired = useRef(false);
  const [wrote, setWrote] = useState<Written | null>(null);
  const [asIs, setAsIs] = useState<false | { blank: string | null }>(false);
  const [writing, setWriting] = useState(false);
  /** Whatever is in the box is the note; the reply reads the conversation, Who matters and the calendar. */
  const writeIt = async (again?: string) => {
    if (writing || pend !== null) return;
    const prev = again !== undefined && wrote ? wrote.prev : text;
    const note = again ?? text.trim();
    setWriting(true); setErr(null); setAsIs(false);
    const r = await draftReply(loopId, note).catch(() => null);
    setWriting(false);
    if (r && "text" in r && r.text) { dirty.current = true; setText(r.text); setWrote({ note, prev, used: ("used" in r && r.used) || [], blanks: ("blanks" in r && r.blanks) || [] }); }
    else setErr(r && "queued" in r && r.queued ? "I'll write it at the next check-in." : "Couldn't write it right now.");
  };
  const focusN = dock ? dock.focus : 1, popped = !!dock?.popped;
  useEffect(() => { const b = box.current; if (b && (focusN || popped)) { b.focus({ preventScroll: true }); b.setSelectionRange(b.value.length, b.value.length); } }, [focusN, popped]);
  useEffect(() => {
    const b = box.current; if (!b) return;
    b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 320)}px`;
  }, [text, dock?.folded, popped]);
  useEffect(() => {
    if (!at?.q) return;
    let on = true;
    const id = setTimeout(() => { slackPeople(at.q).then((l) => { if (on) setAt((a) => (a ? { ...a, list: l } : a)); }); }, 200);
    return () => { on = false; clearTimeout(id); };
  }, [at?.q]);

  const wrap = (mark: string) => {
    dirty.current = true;
    const b = box.current; if (!b) return;
    const { selectionStart: s, selectionEnd: e } = b;
    const next = text.slice(0, s) + mark + text.slice(s, e) + mark + text.slice(e);
    setText(next);
    requestAnimationFrame(() => { b.focus(); b.setSelectionRange(s + mark.length, e + mark.length); });
  };
  const pick = (p: { id: string; name: string }) => {
    const b = box.current; if (!b) return;
    const pos = b.selectionStart;
    const start = text.lastIndexOf("@", pos - 1);
    const from = start >= 0 ? start : pos;
    const ins = `@${p.name} `;
    setText(text.slice(0, from) + ins + text.slice(pos));
    setMentions((m) => ({ ...m, [p.name]: p.id }));
    setAt(null);
    requestAnimationFrame(() => { b.focus(); b.setSelectionRange(from + ins.length, from + ins.length); });
  };
  const onChange = (v: string) => {
    dirty.current = true;
    setText(v); dock?.onEdit?.(v);
    const pos = box.current?.selectionStart ?? v.length;
    const m = /(?:^|\s)@([\w.\- ]{0,24})$/.exec(v.slice(0, pos));
    setAt(m ? { q: m[1], list: at?.list ?? [] } : null);
  };
  /** "@Mia Chen" back to Slack's <@U…> so the mention really pings. */
  const out = () => Object.entries(mentions).sort((a, b) => b[0].length - a[0].length).reduce((s, [n, id]) => s.split(`@${n}`).join(`<@${id}>`), text.trim());

  const go = async () => {
    if (fired.current) return;
    fired.current = true; setBusy(true);
    const r = await postSlack(loopId, out(), broadcast && !dm).catch((e: Error) => ({ ok: false, error: e.message }) as { ok: boolean; error?: string; later?: boolean });
    setBusy(false);
    if (!r.ok) { fired.current = false; setErr(r.error ?? "Didn't post"); if (gone.current) onFailed?.(r.error ?? "Didn't post"); return; }
    onSent("later" in r && r.later ? "Posting it through your Slack connector. It shows as not posted yet until it's in Slack." : `Posted in Slack${broadcast && channelName ? ` and #${channelName}` : ""}`);
  };
  const post = (sure = false) => {
    if (!text.trim() || pend !== null || busy || writing) return;
    setErr(null);
    if (!sure && canWrite && !wrote && looksLikeNote(text, "slack")) { setAsIs({ blank: null }); dock?.onFold(false); return; }
    if (!sure && blankIn(text)) { setAsIs({ blank: blankIn(text) }); dock?.onFold(false); return; }
    setAsIs(false);
    if (onQueue) { const body = out(), too = broadcast && !dm; onKeep?.(text); onQueue({ send: () => postSlack(loopId, body, too) }); return; }
    let left = 10;
    setPend(left);
    timer.current = setInterval(() => {
      left -= 1;
      if (left > 0) { setPend(left); return; }
      if (timer.current) clearInterval(timer.current);
      timer.current = null; setPend(null);
      void go();
    }, 1000);
  };
  const undo = () => { if (timer.current) clearInterval(timer.current); timer.current = null; setPend(null); };
  const gone = useRef(false);
  const last = useRef({ go, text, onKeep, docked: !!dock });
  last.current = { go, text, onKeep, docked: !!dock };
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      const l = last.current, waiting = !!timer.current;
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      if (!l.docked) return;
      if ((dirty.current || waiting) && !fired.current) l.onKeep?.(l.text);
      if (waiting) void l.go(); // Post was already pressed: moving on posts it now rather than losing it
    };
  }, []);
  const sendRef = dock?.sendRef;
  useEffect(() => {
    if (!sendRef) return;
    sendRef.current = () => post();
    return () => { sendRef.current = null; };
  });

  return (
    <DockFrame dock={dock}>
    <div className="mc sc" onKeyDown={(e) => {
      if (passKey(dock, e)) return;
      const m = e.metaKey || e.ctrlKey;
      if (e.key === "Escape") { e.stopPropagation(); if (at) setAt(null); else if (pend !== null) undo(); else if (dock) dockEsc(dock, onClose); return; }
      if (m && e.key === "Enter") { e.preventDefault(); post(); return; }
      if (m && (e.key === "b" || e.key === "i")) { e.preventDefault(); wrap(e.key === "b" ? "*" : "_"); return; }
      if (m && (e.key === "j" || e.key === "J") && canWrite) { e.preventDefault(); e.stopPropagation(); void writeIt(); return; }
      e.stopPropagation();
    }}>
      <div className="mc-top"><span className="mc-mode">{dm ? "Reply in DM" : "Reply in thread"}</span>{dock ? <DockLine dock={dock} text={text} /> : null}<span className="sp" />{dock ? <DockButtons dock={dock} busy={pend !== null} onClose={onClose} closeLabel="Close the reply" /> : <button type="button" className="mc-x" aria-label="Close the reply" onClick={onClose}>✕</button>}</div>
      <DockPeek dock={dock} />
      {wrote ? <NoteLine w={wrote} busy={writing} onAgain={(n) => void writeIt(n)} onUndo={() => { setText(wrote.prev); setWrote(null); }} /> : null}
      <textarea
        ref={box} className="sc-box" rows={2} value={text} disabled={pend !== null || busy || writing} aria-label="Your Slack reply" placeholder={writing ? "Writing…" : canWrite ? WRITE_PH : dm ? "Message" : "Reply…"}
        onChange={(e) => { onChange(e.target.value); if (!e.target.value.trim()) setWrote(null); }}
        onKeyDown={(e) => { if (at?.list.length && e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); pick(at.list[0]); } }}
      />
      {at && at.list.length ? (
        <div className="tri-pop sc-at" role="listbox" aria-label="Mention">
          {at.list.map((p) => <button key={p.id} role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}><span>@{p.name}</span></button>)}
        </div>
      ) : null}
      {wrote ? <UsedLine w={wrote} /> : null}
      {err ? <p className="mc-err" role="alert">{err}</p> : null}
      {asIs ? <AsIsAsk verb="Post" blank={asIs.blank} onCancel={() => setAsIs(false)} onWrite={() => void writeIt()} onSend={() => post(true)} /> : null}
      {dock?.below}
      <div className="mc-act">
        <span className="mc-send"><button type="button" className="primary sc-post" disabled={!text.trim() || pend !== null || busy || writing} onClick={() => post()}>{busy ? "Posting…" : "Post"}</button></span>
        <span className="mc-ic">
          <button type="button" aria-label="Bold" title="Bold ⌘B" onClick={() => wrap("*")}><b>B</b></button>
          <button type="button" aria-label="Italic" title="Italic ⌘I" onClick={() => wrap("_")}><i>I</i></button>
          <button type="button" aria-label="Code" title="Code" onClick={() => wrap("`")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" /></svg>
          </button>
          {canWrite ? <button type="button" className="mc-rw" title="Turns what you typed into the reply, from the conversation and what I know" disabled={writing || pend !== null} onClick={() => void writeIt()}>{writing ? "Writing…" : wrote ? "Write again" : "Write it"} <kbd>⌘J</kbd></button> : null}
          <button type="button" aria-label="Mention someone" title="Mention" onClick={() => { const b = box.current; if (!b) return; const p = b.selectionStart; const v = `${text.slice(0, p)}${p && !/\s$/.test(text.slice(0, p)) ? " " : ""}@${text.slice(p)}`; setText(v); setAt({ q: "", list: [] }); requestAnimationFrame(() => { b.focus(); const n = v.length - text.slice(p).length; b.setSelectionRange(n, n); }); }}>@</button>
        </span>
        <span className="sp" />
        {pend !== null ? <span className="mc-hint" role="status">Posting in {pend}s · <button type="button" className="link" onClick={undo}>Undo</button></span> : dock?.extra ? <><span className="dk-extra">{dock.extra}</span><span className="mc-hint alt">⌘↵ · 10s to undo</span></> : <span className="mc-hint">⌘↵ · 10s to undo</span>}
      </div>
      {!dm && channelName ? (
        <label className="sc-also"><input type="checkbox" checked={broadcast} onChange={(e) => setBroadcast(e.target.checked)} /> Also send to #{channelName}</label>
      ) : null}
    </div>
    </DockFrame>
  );
}
