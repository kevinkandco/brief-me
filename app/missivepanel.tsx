"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ItemPanel, PanelSection, EmailFrame } from "./itempanel";
import {
  missiveAssignAction, missiveAssignedAction, missiveCloseAction, missiveCloseManyAction, missiveCommentAction,
  missiveReopenAction, missiveReplyAction, missiveThreadAction, draftReply, saveDraft,
} from "./actions";
import type { AssignedView, MEntry, MThread } from "@/lib/missive";
import { effectFor } from "@/lib/missiveeffect";
import { DockButtons, DockFrame, DockLine, DockPeek, dockEsc, passKey, useDockText, type Dock } from "./draftdock";
import { MailComposer } from "./mailcomposer";
import { PopMenu } from "./popmenu";
import "./mailcomposer.css";
import { AsIsAsk, NoteLine, UsedLine, WRITE_PH, type Written } from "./notedraft";
import { blankIn, looksLikeNote } from "@/lib/notelike";
import { noReplyLine } from "@/lib/noreply";
import "./missive.css";

/**
 * Missive inside Brief Me (Paper "Missive in Brief Me (Dec 16)", Pb1S, Kevin said build it Dec 16).
 * A: the conversation in the item panel, email and team comments together (comments get a teal rule and
 *    "only your team sees it"), with one suggested next step and Comment / Reply / Close / Assign / Later.
 * B: comment back (with "then take me off it" or "close"), or reply by email from the address it came to.
 * C: "Assigned to you in Missive · N still open" opens a panel: what's open, and one button for the stale ones.
 * Every send waits 10 seconds so it can be undone.
 */

const UNDO_S = 10;
const day = (t: number) => {
  const d = new Date(t * 1000);
  return Date.now() - d.getTime() < 6 * 86_400_000
    ? d.toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
const first = (n: string) => n.replace(/<[^>]*>/g, "").trim().split(/\s+/)[0] || n;

function Entry({ e, open: startOpen, latest }: { e: MEntry; open: boolean; latest?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  if (e.kind === "comment") {
    return (
      <div className={`mv-c${e.mine ? " mine" : ""}`}>
        <div className="mv-h"><span><b>{e.from}</b> · comment, only your team sees it</span><small>{day(e.at)}</small></div>
        <p className="mv-t">{e.text}</p>
      </div>
    );
  }
  return (
    <div className={`ip-tm${open ? " open" : ""} mv-e`}>
      <button type="button" className="ip-tm-h" data-mail={latest || undefined} aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{e.from}</b><span>{open ? (e.to ? `to ${e.to}` : "") : e.preview}</span><small>{day(e.at)}</small>
      </button>
      {open ? <div className="ip-tm-in"><EmailFrame html={e.html} text={e.text} /></div> : null}
    </div>
  );
}

/** The conversation, read in place. */
export function MissiveConvo({ loopId, folded = false, onThread }: { loopId: string; /** Triage: emails start as one line each and open on a tap or ↵ (Kevin, Dec 23). */ folded?: boolean; onThread: (t: MThread | null) => void }) {
  const [t, setT] = useState<MThread | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setT(undefined); setErr(null);
    missiveThreadAction(loopId).then((r) => {
      if (!on) return;
      if (r.ok) { setT(r); onThread(r); } else { setT(null); setErr(r.error); onThread(null); }
    }).catch(() => { if (on) { setT(null); setErr("Couldn't open this conversation."); onThread(null); } });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopId]);
  if (t === undefined) return <PanelSection label="In Missive" rule><p className="ip-note" aria-busy="true">Loading the conversation…</p></PanelSection>;
  if (!t) return <PanelSection label="In Missive" rule><p className="ip-note">{err ?? "Couldn't open this conversation."}</p></PanelSection>;
  const lastEmail = [...t.entries].reverse().find((e) => e.kind === "email" && !e.mine)?.id;
  const who = t.assignees.map((a) => a.name);
  return (
    <PanelSection label={[t.where, who.length ? `assigned to ${who.join(" and ")}` : null].filter(Boolean).join(" · ") || "In Missive"} rule>
      {t.more ? <p className="ip-note">{t.more} earlier {t.more === 1 ? "message" : "messages"} in Missive</p> : null}
      <div className="ip-mail mv">
        {t.entries.map((e) => <Entry key={e.id} e={e} open={!folded && e.id === lastEmail} latest={e.id === lastEmail} />)}
      </div>
    </PanelSection>
  );
}

/** Wait 10 seconds before it goes, so Undo is real. */
function useDelayedSend(flush = false) {
  const [left, setLeft] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const job = useRef<(() => void) | null>(null);
  const f2 = useRef(flush);
  f2.current = flush;
  useEffect(() => () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    // The docked reply: Send was already pressed, so moving on sends it now rather than losing it.
    const f = job.current; job.current = null;
    if (f2.current) f?.();
  }, []);
  const go = (fn: () => void) => {
    job.current = fn;
    let n = UNDO_S;
    setLeft(n);
    if (timer.current) window.clearInterval(timer.current);
    // Counting and sending stay outside the state updater: React can replay an updater, and a replay would send twice.
    timer.current = window.setInterval(() => {
      n -= 1;
      if (n > 0) { setLeft(n); return; }
      if (timer.current) window.clearInterval(timer.current);
      timer.current = null;
      setLeft(null);
      const f = job.current;
      job.current = null;
      f?.();
    }, 1000);
  };
  const undo = () => { if (timer.current) window.clearInterval(timer.current); timer.current = null; job.current = null; setLeft(null); };
  return { left, go, undo };
}

type Mode = "idle" | "comment" | "reply" | "forward";

/** There's an email here to forward (a text message or a comment on its own can't be). */
export const canForwardMissive = (t: MThread | null | undefined) => !!t?.reply?.sender?.address?.includes("@");

/** The panel's footer for a Missive item. children = the shared Later and ··· menus. */
export function MissiveFoot({ loopId, t, draft, dock, kept, onKeep, canWrite, onDone, onFailed, children }: { loopId: string; t: MThread | null; /** waits: false when nobody owes an answer (a forward). */ onDone: (msg: string, waits?: boolean) => void; children?: ReactNode;
  /** A reply that's ready sits open here (Paper Pa23); folded, it's one line over the usual buttons. */
  draft?: string | null; dock?: Dock; kept?: MissiveKept; onKeep?: (k: MissiveKept) => void; canWrite?: boolean; onFailed?: (error: string) => void }) {
  const [mode, setMode] = useState<Mode>("idle");
  const [assign, setAssign] = useState(false);
  const [startAll, setStartAll] = useState<boolean | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => { setMode("idle"); setAssign(false); setStartAll(undefined); setErr(null); }, [loopId]);

  const others = t?.assignees.filter((a) => a.name !== "you") ?? [];
  const effect = effectLine(t, others);
  const replyTo = t?.reply?.sender ? first(t.reply.sender.name || t.reply.sender.address || "") : null;
  const commentFirst = !!t?.askedBy || !t?.reply;
  const hint = !t ? null
    : t.askedBy ? `${first(t.askedBy)} asked you, so a comment back is likely all this needs.`
    : t.reply && replyTo ? `${replyTo} wrote last. Reply by email, or leave a note for your team.` : null;

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) => {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) { setErr(r.error ?? "That didn't go through."); return; }
      onDone(msg);
    });
  };

  const askReply = dock?.focus ?? 0;
  useEffect(() => { if (askReply) setMode("reply"); }, [askReply]);
  // Opened by hand: put the cursor in it.
  const [asked, setAsked] = useState(0);
  const openIt = () => { dock?.onFold(false); setMode("reply"); setAsked((n) => n + 1); };
  if (mode === "comment" && t) return <CommentBox loopId={loopId} t={t} others={others.map((o) => o.name)} onCancel={() => setMode("idle")} onDone={onDone} />;
  if (mode === "forward" && dock) {
    return <MailComposer loopId={loopId} forward draft={null} canWrite={false} dock={{ ...dock, draft: false, folded: false, focus: 0, extra: undefined }}
      onClose={() => { dock.onPop(false); setMode("idle"); }} onReply={(all) => { setStartAll(all); if (kept) onKeep?.({ ...kept, all }); openIt(); }}
      onSent={(msg) => onDone(msg, false)} onFailed={onFailed} />;
  }
  if (t?.reply && (dock?.draft ? !dock.folded : mode === "reply")) {
    return <ReplyBox loopId={loopId} t={t} draft={draft} kept={kept} onKeep={onKeep} canWrite={canWrite} onCancel={() => setMode("idle")} onDone={onDone} onFailed={onFailed}
      start={startAll} onForward={dock && canForwardMissive(t) ? () => { dock.onPop(false); setMode("forward"); } : undefined}
      dock={dock ? { ...dock, focus: dock.focus + asked, extra: <><button type="button" onClick={() => { dock.onFold(true); setMode("comment"); }}>Comment</button>{children}</> } : undefined} />;
  }

  return (
    <div className="mv-foot">
      {dock?.draft && t?.reply ? <div className="dk folded"><div className="mc-top"><span className="mc-mode">Reply</span><DockLine dock={{ ...dock, onFold: openIt }} text={kept?.text ?? draft ?? ""} /><DockButtons dock={{ ...dock, onFold: openIt }} onClose={() => {}} closeLabel="" /></div></div> : null}
      {hint ? <p className="mv-hint">{hint}</p> : null}
      <div className="mv-btns">
        {commentFirst
          ? <button type="button" className="primary" disabled={!t || busy} onClick={() => setMode("comment")}>Comment</button>
          : <button type="button" className="primary" disabled={!t || busy} onClick={openIt}>Reply{replyTo ? ` to ${replyTo}` : ""}</button>}
        {commentFirst && t?.reply ? <button type="button" disabled={busy} onClick={openIt}>Reply{replyTo ? ` to ${replyTo}` : ""}</button>
          : !commentFirst ? <button type="button" disabled={busy} onClick={() => setMode("comment")}>Comment</button> : null}
        <span className="sp" />
        <button type="button" className="ghost" disabled={!t || busy} onClick={() => run(() => missiveCloseAction(loopId), "Closed in Missive.")}>Close</button>
        <span className="ip-pop">
          <button type="button" className={`ghost${assign ? " on" : ""}`} disabled={!t || busy} aria-haspopup="menu" aria-expanded={assign} onClick={() => setAssign(!assign)}>Assign ▾</button>
          {assign && t ? (
            <PopMenu className="mv-pop" label="Assign to" onClose={() => setAssign(false)}>
              {t.people.map((p) => (
                <button key={p.id} role="menuitem" onClick={() => { setAssign(false); run(() => missiveAssignAction(loopId, p.id, t.assignedToMe), `Assigned to ${first(p.name)}${t.assignedToMe ? ", and you're off it" : ""}.`); }}>
                  <span>{p.name}</span>{t.assignees.some((a) => a.id === p.id) ? <small>already on it</small> : null}
                </button>
              ))}
              {t.assignedToMe ? <p className="mv-pop-note">You come off it when you assign someone else.</p> : null}
            </PopMenu>
          ) : null}
        </span>
        {children}
      </div>
      {effect ? <p className="mv-effect">{effect}</p> : null}
      {err ? <p className="ip-note th-err">{err}</p> : null}
    </div>
  );
}

/** One faint line that says what Done does in Missive, so "handled" is never a guess (lib/missive.ts effectFor). */
function effectLine(t: MThread | null, others: { name: string }[]): string | null {
  if (!t) return null;
  const eff = effectFor("done", { meAssigned: t.assignedToMe, others: others.length });
  if (eff === "close") return "Done closes it in Missive. A new reply reopens it. Later leaves it as is.";
  if (eff === "unassign") return `Done takes you off it in Missive. ${others.map((o) => first(o.name)).join(" and ")} stay${others.length === 1 ? "s" : ""} on it.`;
  return "Done only clears it here. Missive stays as is.";
}

function CommentBox({ loopId, t, others, onCancel, onDone }: { loopId: string; t: MThread; others: string[]; onCancel: () => void; onDone: (msg: string) => void }) {
  const ask = t.askedBy && t.askedBy !== "You" ? first(t.askedBy) : others[0] ? first(others[0]) : null;
  const [text, setText] = useState(ask ? `@${ask} ` : "");
  const [off, setOff] = useState(!!t.assignedToMe && others.length > 0);
  const [close, setClose] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const d = useDelayedSend();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const send = () => {
    if (!text.trim() || busy || d.left !== null) return;
    setErr(null);
    d.go(() => start(async () => {
      const r = await missiveCommentAction(loopId, text, { unassignMe: off, close });
      if (!r.ok) { setErr(r.error); return; }
      onDone(close ? "Commented and closed." : off ? `Commented. ${others[0] ? first(others[0]) : "They"} has it now.` : "Commented in Missive.");
    }));
  };
  return (
    <div className="mv-box">
      <div className="mv-top"><b>Comment</b><span>only your team sees it{t.reply?.sender ? ` · ${first(t.reply.sender.name || t.reply.sender.address || "")} won't` : ""}</span><button type="button" className="mc-x" aria-label="Cancel" onClick={onCancel}>×</button></div>
      <textarea ref={ref} className="mv-text" rows={3} value={text} disabled={busy || d.left !== null} placeholder="Write a note for your team…" aria-label="Comment"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } if (e.key === "Escape") onCancel(); }} />
      <div className="mv-then">
        {t.assignedToMe && others.length ? <label><input type="checkbox" checked={off} onChange={(e) => { setOff(e.target.checked); if (e.target.checked) setClose(false); }} /> Then take me off it, {others.map(first).join(" and ")} {others.length === 1 ? "has" : "have"} it</label> : null}
        <label><input type="checkbox" checked={close} onChange={(e) => { setClose(e.target.checked); if (e.target.checked) setOff(false); }} /> Close the conversation</label>
      </div>
      <div className="mv-send">
        {d.left !== null
          ? <span className="hint" role="status">Posting in {d.left}s · <button type="button" className="link" onClick={d.undo}>Undo</button></span>
          : <button type="button" className="primary" disabled={busy || !text.trim()} onClick={send}>{busy ? "Posting…" : "Comment"}</button>}
        <span className="sp" />
        <span className="hint">⌘↵ · {UNDO_S}s to undo</span>
      </div>
      {err ? <p className="ip-note th-err">{err}</p> : null}
    </div>
  );
}

/** What's written in a Missive reply, so triage can put it back after Undo, Esc or a failed send. */
export type MissiveKept = { to: string; all: boolean; text: string; close: boolean };
export type QueuedMissive = { who: string; send: () => Promise<{ ok: boolean; error?: string }> };

export function ReplyBox({ loopId, t, draft, kept, onKeep, onQueue, canWrite, dock, start: startAll, onForward, onCancel, onDone, onFailed }: {
  loopId: string; t: MThread; onCancel: () => void; onDone: (msg: string) => void; onFailed?: (error: string) => void;
  /** Pinned under the conversation (Paper Pa23). */
  dock?: Dock;
  /** Triage: start from the saved draft, keep what's typed, and let the page run the 10 seconds so the next card can show. */
  draft?: string | null; kept?: MissiveKept; onKeep?: (k: MissiveKept) => void; onQueue?: (q: QueuedMissive) => void; canWrite?: boolean;
  /** Picked in the Reply menu: just them, or everyone. */
  start?: boolean;
  /** Offers Forward in the box's own menu, like the email composer's. */
  onForward?: () => void;
}) {
  const r = t.reply!;
  const show = (f: { name?: string | null; address?: string | null }) => (f.name ? `${f.name} <${f.address}>` : f.address ?? "");
  const [to, setTo] = useState(kept?.to ?? r.to.map(show).join(", "));
  const [all, setAll] = useState(kept?.all ?? startAll ?? r.cc.length > 0);
  const [menu, setMenu] = useState(false);
  const pickAll = (v: boolean) => { setMenu(false); if (v !== all) { dirty.current = true; setAll(v); } };
  const [text, setText] = useState(kept?.text ?? draft ?? (r.to[0] ? `Hi ${first(r.to[0].name || "")},\n\n` : ""));
  // A no-reply address, and what To holds instead (Paper Pa28).
  const deadLine = noReplyLine(r.noReply, to.trim() ? [to] : []);
  const [close, setClose] = useState(kept?.close ?? false);
  const [note, setNote] = useState<string | null>(null);
  // Draft from a note (Pb1W): what the last Write it wrote from, and a pending "Send this as is?".
  const [wrote, setWrote] = useState<Written | null>(null);
  const [asIs, setAsIs] = useState<false | { blank: string | null }>(false);
  const [writing, setWriting] = useState(false);
  /** The note is what's typed, minus the "Hi X," the box starts with. */
  const noteOf = (v: string) => v.replace(/^\s*(hi|hey|hello)\b[^\n]{0,40},?\s*\n+/i, "").trim();
  const keep = useRef(onKeep);
  useEffect(() => { keep.current = onKeep; });
  // A choice made in the Reply menu is kept too, or coming back from a forward would quietly turn Reply into Reply all.
  const dirty = useRef(!!kept || startAll !== undefined);
  useEffect(() => { if (dirty.current) keep.current?.({ to, all, text, close }); }, [to, all, text, close]);
  useDockText(dock, () => text, (a) => { dirty.current = true; setWrote(null); setAsIs(false); setErr(null); setText(a.text); });
  // Until you change it, a newer draft replaces the one showing.
  useEffect(() => { if (draft && !dirty.current) setText(draft); }, [draft]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const d = useDelayedSend(!!dock);
  const ref = useRef<HTMLTextAreaElement>(null);
  const focusN = dock ? dock.focus : 1, popped = !!dock?.popped;
  useEffect(() => { const el = ref.current; if (el && (focusN || popped)) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } }, [focusN, popped]);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const writeIt = async (again?: string) => {
    if (writing || d.left !== null) return;
    const prev = again !== undefined && wrote ? wrote.prev : text;
    const n = again ?? noteOf(text);
    setWriting(true); setNote(null); setAsIs(false);
    const x = await draftReply(loopId, n).catch(() => null);
    setWriting(false);
    if (x && "text" in x && x.text) { dirty.current = true; setText(x.text); setWrote({ note: n, prev, used: ("used" in x && x.used) || [], blanks: ("blanks" in x && x.blanks) || [] }); }
    else setNote(x && "queued" in x && x.queued ? "Claude will write it at the next check-in." : "Couldn't write it right now.");
  };
  const send = (sure = false) => {
    if (!text.trim() || !to.trim() || busy || writing || d.left !== null) return;
    setErr(null);
    if (!sure && !wrote && looksLikeNote(noteOf(text), "mail")) { setAsIs({ blank: null }); return; }
    if (!sure && blankIn(text)) { setAsIs({ blank: blankIn(text) }); return; }
    setAsIs(false);
    const toList = to.split(/,(?![^<]*>)/).map((s) => s.trim()).filter(Boolean);
    const input = { text, to: toList, cc: r.cc.map(show), all, close };
    if (onQueue) { onQueue({ who: toList.map((x) => first(x) || x).join(", "), send: () => missiveReplyAction(loopId, input) }); return; }
    d.go(() => start(async () => {
      const x = await missiveReplyAction(loopId, input);
      if (!x.ok) { setErr(x.error); if (gone.current) onFailed?.(x.error); return; }
      onDone(`Sent from ${r.from ?? "Missive"}${close ? " and closed" : ""}.`);
    }));
  };
  const sendRef = dock?.sendRef;
  useEffect(() => {
    if (!sendRef) return;
    sendRef.current = () => send();
    return () => { sendRef.current = null; };
  });
  return (
    <DockFrame dock={dock}>
    <div className="mv-box" onKeyDown={(e) => {
      if (!dock || passKey(dock, e)) return;
      if (e.key === "Escape") { e.stopPropagation(); if (menu) setMenu(false); else if (d.left !== null) d.undo(); else dockEsc(dock, onCancel); }
    }}>
      <div className="mv-top">{onForward ? (
        <span className="mc-pop">
          <button type="button" className="mc-mode" aria-haspopup="menu" aria-expanded={menu} disabled={busy || writing || d.left !== null} onClick={() => setMenu(!menu)}>Reply{r.cc.length && all ? " all" : ""} <i>▾</i></button>
          {menu ? (
            <PopMenu className="mc-menu" onClose={() => setMenu(false)}>
              <button type="button" role="menuitem" onClick={() => pickAll(false)}><span>Reply</span><small>{r.to[0] ? first(show(r.to[0])) : ""}</small></button>
              {r.cc.length ? <button type="button" role="menuitem" onClick={() => pickAll(true)}><span>Reply all</span><small>+{r.cc.length}</small></button> : null}
              <button type="button" role="menuitem" onClick={() => { setMenu(false); onForward(); }}><span>Forward</span></button>
            </PopMenu>
          ) : null}
        </span>
      ) : <b>Reply{r.cc.length ? (all ? " all" : "") : ""}</b>}{r.from ? <span>from {r.from}</span> : null}{dock ? <><i className="sp" /><DockButtons dock={dock} busy={d.left !== null} onClose={onCancel} closeLabel="Cancel" /></> : <button type="button" className="mc-x" aria-label="Cancel" onClick={onCancel}>×</button>}</div>
      <DockPeek dock={dock} />
      <label className="mv-row"><span>To</span><input value={to} disabled={busy || d.left !== null} onChange={(e) => { dirty.current = true; setTo(e.target.value); }} aria-label="To" placeholder="Name or email" /></label>
      {deadLine ? <p className="mc-dead">{deadLine}</p> : null}
      {r.cc.length ? (
        <label className="mv-row"><span>Cc</span><em className={all ? "" : "off"}>{r.cc.map((c) => c.name || c.address).join(", ")}</em>
          <button type="button" className="link" onClick={() => { dirty.current = true; setAll(!all); }}>{all ? "Just them" : "Reply all"}</button></label>
      ) : null}
      {wrote ? <NoteLine w={wrote} busy={writing} onAgain={(n) => void writeIt(n)} onUndo={() => { setText(wrote.prev); setWrote(null); }} /> : null}
      <textarea ref={ref} className="mv-text" rows={5} value={text} disabled={busy || writing || d.left !== null} aria-label="Reply" placeholder={WRITE_PH}
        onChange={(e) => { dirty.current = true; setText(e.target.value); dock?.onEdit?.(e.target.value); if (!noteOf(e.target.value)) setWrote(null); }}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } if ((e.metaKey || e.ctrlKey) && (e.key === "j" || e.key === "J")) { e.preventDefault(); void writeIt(); } if (e.key === "Escape") { if (d.left !== null) d.undo(); else if (dock) dockEsc(dock, onCancel); else onCancel(); } }} />
      {wrote ? <UsedLine w={wrote} /> : null}
      <p className="mv-sig">Your Missive signature for this address is added when it sends.</p>
      <div className="mv-then"><label><input type="checkbox" checked={close} onChange={(e) => { dirty.current = true; setClose(e.target.checked); }} /> Close the conversation after it sends</label></div>
      {asIs ? <AsIsAsk blank={asIs.blank} onCancel={() => setAsIs(false)} onWrite={() => void writeIt()} onSend={() => send(true)} /> : null}
      {dock?.below}
      <div className="mv-send">
        {d.left !== null
          ? <span className="hint" role="status">Sending in {d.left}s · <button type="button" className="link" onClick={d.undo}>Undo</button></span>
          : <button type="button" className="primary" disabled={busy || writing || !text.trim() || !to.trim()} onClick={() => send()}>{busy ? "Sending…" : "Send"}</button>}
        {onQueue ? <button type="button" disabled={busy || !text.trim()} onClick={() => start(async () => { const x = await saveDraft(loopId, text).catch(() => null); setNote(x ? "Saved here. It hasn't been sent." : "Couldn't save it."); })}>Save draft</button> : null}
        <button type="button" className="mv-write" disabled={busy || writing || d.left !== null} title="Turns what you typed into the reply, from the conversation, your past emails with them and your calendar" onClick={() => void writeIt()}>{writing ? "Writing…" : wrote ? "Write again" : canWrite === false ? "Have Claude write it" : "Write it"} <kbd>⌘J</kbd></button>
        <span className="sp" />
        {dock?.extra && d.left === null ? <span className="dk-extra">{dock.extra}</span> : null}
        <span className={dock?.extra ? "hint mc-hint alt" : "hint"}>⌘↵ · {UNDO_S}s to undo</span>
      </div>
      {note ? <p className="ip-note" role="status">{note}</p> : null}
      {err ? <p className="ip-note th-err">{err}</p> : null}
    </div>
    </DockFrame>
  );
}

// ---------- C: Assigned to you in Missive ----------

/** One quiet line under Waiting / Slipping. Shows nothing until Missive is connected and counted. */
export function AssignedLine({ open: n }: { open: number | null }) {
  const [show, setShow] = useState(false);
  if (n === null) return null;
  return (
    <>
      <button type="button" className={`mv-line${show ? " on" : ""}`} onClick={() => setShow(!show)} aria-expanded={show}>
        <span>Assigned to you in Missive · {n} still open</span><span className="m">{show ? "›" : "Show ›"}</span>
      </button>
      {show ? <AssignedPanel onClose={() => setShow(false)} /> : null}
    </>
  );
}

function AssignedPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [v, setV] = useState<AssignedView | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [peek, setPeek] = useState(false);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const load = () => missiveAssignedAction().then((r) => { if (r.ok) setV(r); else { setV(null); setErr(r.error); } }).catch(() => { setV(null); setErr("Couldn't reach Missive."); });
  useEffect(() => { load(); }, []);

  const closeStale = () => {
    if (!v) return;
    const ids = v.stale.ids;
    start(async () => {
      setProgress({ done: 0, of: ids.length });
      for (let i = 0; i < ids.length; i += 25) {
        const r = await missiveCloseManyAction(ids.slice(i, i + 25), i === 0);
        if (!r.ok) { setErr(r.error); break; }
        setProgress({ done: Math.min(ids.length, i + 25), of: ids.length });
      }
      setProgress(null);
      setMsg(`Closed ${ids.length} in Missive. You can undo this for 30 days.`);
      await load(); router.refresh();
    });
  };
  const undo = () => start(async () => {
    const r = await missiveReopenAction();
    setMsg(r.ok ? `Reopened ${r.reopened} in Missive.` : r.error);
    await load(); router.refresh();
  });

  const rows = v ? (all ? v.open : v.open.slice(0, 6)) : [];
  const sentence = v ? [
    ...v.stale.groups.map((g) => `${g.n} "${g.label.length > 40 ? `${g.label.slice(0, 39)}…` : g.label}"`),
    v.stale.quiet ? `${v.stale.quiet} that went quiet over two weeks ago` : null,
  ].filter(Boolean).join(", ") : "";
  return (
    <ItemPanel onClose={onClose} label="Assigned to you in Missive" eyebrow="Assigned to you · Missive"
      title={v ? `${v.total} ${v.total === 1 ? "is" : "are"} assigned to you. ${v.open.length} still ${v.open.length === 1 ? "needs" : "need"} something.` : "Assigned to you in Missive"}
      lede={v && v.stale.ids.length ? "The rest look done or went quiet a while ago." : undefined}
      openHref="https://mail.missiveapp.com/#assigned" openLabel="Open in Missive"
      footer={<p className="mv-hint">From now on, new assignments are sorted like everything else. Only the ones that need you show up in Needs you.</p>}>
      {v === undefined ? <p className="ip-note" aria-busy="true">Reading what&apos;s assigned to you…</p> : null}
      {v === null ? <p className="ip-note">{err ?? "Couldn't reach Missive."}</p> : null}
      {v ? (
        <>
          <PanelSection label={`Still open · ${v.open.length}`}>
            <ul className="mv-list">
              {rows.map((r) => (
                <li key={r.id}>
                  <a href={r.loopId ? `/needs?open=${r.loopId}` : r.url ?? "#"} target={r.loopId ? undefined : "_blank"} rel="noreferrer">
                    <span className="t">{r.subject}</span>
                    <span className="s">{[r.who, r.with.length ? `with ${r.with.join(", ")}` : null].filter(Boolean).join(" · ")}</span>
                  </a>
                  <small>{r.at ? day(r.at) : ""}</small>
                </li>
              ))}
            </ul>
            {v.open.length > rows.length ? <button type="button" className="link mv-more" onClick={() => setAll(true)}>{v.open.length - rows.length} more ›</button> : null}
          </PanelSection>
          {v.stale.ids.length ? (
            <PanelSection label={`Looks done or went quiet · ${v.stale.ids.length}`}>
              <p className="mv-sum">{sentence}.</p>
              <div className="mv-btns">
                <button type="button" disabled={busy} onClick={closeStale}>{progress ? `Closing ${progress.done} of ${progress.of}…` : `Close these ${v.stale.ids.length}`}</button>
                <button type="button" className="ghost" onClick={() => setPeek(!peek)}>{peek ? "Hide them" : "See them first ›"}</button>
              </div>
              {peek ? <p className="ip-note">Only ones assigned to you alone are here. Anything shared with a teammate stays in Still open.</p> : null}
              <p className="ip-note">Closing only changes them in Missive. Anyone who writes back reopens theirs, and you can undo all of it for 30 days.</p>
            </PanelSection>
          ) : null}
          {v.undo && v.undo.n ? <p className="ip-note">You closed {v.undo.n} on {new Date(v.undo.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. <button type="button" className="link" disabled={busy} onClick={undo}>Undo</button></p> : null}
          {msg ? <p className="ip-note" role="status">{msg}</p> : null}
        </>
      ) : null}
    </ItemPanel>
  );
}
