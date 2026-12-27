"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { HandoffPanel } from "./handoff";
import { DelegatePanel } from "./delegate";
import { ItemPanel, PanelSection, PanelFacts, EmailFrame } from "./itempanel";
import { readLater } from "./readlater";
import { backAfter, ComesBack, WhenMenu } from "./comesback";
import { MailComposer, deliverMail, type MailSnap, type QueuedMail } from "./mailcomposer";
import { SlackComposer, SlackConvo } from "./slackpanel";
import { isTyping, type Dock } from "./draftdock";
import { ClaudePanel, FlowStrip, StepList, useClaude } from "./triageclaude";
import { MissiveConvo, MissiveFoot, ReplyBox as MissiveReply, canForwardMissive, type MissiveKept } from "./missivepanel";
import type { MThread } from "@/lib/missive";
import { MoveCard, type MoveCtx } from "./movecard";
import { foldAway, isLeaving } from "./motion";
import { runUndo, selectRow, setUndo, type ItemKeyDetail } from "./keys";
import { handoffHintsAction, setItemGoal, markNextFocusAction, retargetMarkAction, unmarkAction, reorderMarksAction, startFocusWithMarks } from "./actions";
import { MarkedLine, NextFocusMenu, MarkedEnd, type MarkRow } from "./nextfocus";
import type { NextFocusInfo } from "@/lib/nextfocus";
import type { HandoffHint } from "@/lib/delegate";
import { Markdown } from "./mdview";
import { finishThreadAction, replyIdeasAction, replyToClaudeAction, undoDoneAction } from "./actions";
import "./taskhand.css";
import { OutlineOk } from "./backto";
import { SchedInline, SchedPanel } from "./sched";
import { schedTag, type SchedCtx } from "@/lib/schedtask";
import { agentResult, answerClaudeCode, composeInfo, moveMacJobAction, chooseCard, deliveryState, draftReply, undoReply, grade, original, prepareSend, rememberWho, reviewAgentWork, draftNudge, moveBackAction, saveDraft, sendNow, triage } from "./actions";
import { TriageMusic } from "./readmusic";
import type { Now } from "@/lib/spotify";
import { inDays, inHours, laterDefaults, laterOptions, whenLabel, type LaterDefaults } from "@/lib/later";
import type { Original as OriginalMsg, MailAtt, ThreadMsg } from "@/lib/original";
import { PersonName } from "./person";
import { PopMenu } from "./popmenu";
import { NoteLine, UsedLine, WRITE_PH, type Written } from "./notedraft";
import { blankIn, looksLikeNote } from "@/lib/notelike";
import { resultWhere as resultPlace } from "@/lib/resultplace";
import type { AgentResult } from "@/lib/result";
import { isUnsorted, reasonLine } from "@/lib/callline";
import { quietWords, stuckLine, type Wait } from "@/lib/comesback";
import type { Ask } from "@/lib/calls";
import { AskCard, CallLine } from "./askcard";
import { answerReadingAction, bringMoreAction, bringThisAction, keepTheseAction, likeAction, skipAskAction, undoAskAction, undoReadingAction } from "./actions";

export type RowItem = {
  /** Something you're waiting on: when it comes back and why (lib/comesback.ts). */
  wait?: Wait;
  /** A question in triage, not something that needs you: an email I wasn't sure about (lib/calls.ts). */
  ask?: Ask;
  id: string; title: string; kind: string; urgency: string; counterparty: string | null; source: string | null;
  source_url: string | null; why: string | null; summary: string | null; draft_text: string | null; due: string | null; age: string;
  first?: string; last?: string;
  /** Living brief: what changed since the last saved version, and a note like "open since Dec 3". */
  badge?: "new" | "updated" | "rolled"; note?: string;
  /** What changed on this item since the last brief, in one line ("Sarah added revised numbers"). */
  change?: string | null;
  /** Why it's back in triage, after "Back:" (lib/backline.ts). Null when it's new or the reason isn't known. */
  back?: string | null;
  /** Days open, for "Rolled over 3d". */
  days?: number;
  /** How many connected sources arrived since the last brief. */
  newLinked?: number;
  /** Everything else open with the same person, for the person chip's hover card. */
  person?: { email?: string; open: string[]; waiting: string[]; last?: string };
  /** Which goal this feeds (Paper Pa16 C): set by the user, the check-in, or a person or topic the goal always counts. */
  goal?: { id: string; name: string; sure: boolean; tone?: string } | null;
  /** What the user told Brief Me about this person (Who and what matters). */
  known?: { note: string | null; priority: "always" | "normal" | "keep_out" } | null;
  context: {
    /** A scheduled task (lib/sched.ts): what it found, or that it keeps stopping. */
    sched?: SchedCtx; tag?: string | null; mins?: number | null;
    /** Written by the check-in for the chips' hover cards. */
    who?: { name?: string; role?: string; vip?: boolean; on_mind?: string; recent?: string; last_at?: string };
    artifact?: { title?: string; kind?: string; when?: string; why?: string; url?: string };
    meeting?: { title?: string; start?: string; minutes?: number; attendees?: number; why?: string; prep?: string; url?: string };
    /** A sign-in code or link (lib/realtime.ts fileOtp): when it stops working. */
    otp?: boolean; expires_at?: string;
    change?: string; change_at?: string; claude_question?: boolean; did?: string; decided?: string; needs?: string; next?: string; last_active?: string; topic?: string; draft_save?: string; draft_request?: string; comment_post?: string; comment_post_error?: string; session_reply?: string; session_reply_error?: string; slack_post?: string; slack_post_error?: string; slack_permalink?: string; comment?: string; comment_on?: string; page_url?: string; ahead?: "meeting" | "conflict" | "promise" | "knock_on" | "quiet" | "drift" | "said";
    /** Looking around corners: what Brief Me inferred, and from what. */
    inferred?: { corner?: string; evidence?: string; norm_days?: number; silent_days?: number; rolled_days?: number; because?: string };
    /** Something Kevin said (widget, Claude, the Ask box, email to himself), and where Brief Me filed it. */
    captured?: { said?: string; via?: string; at?: string; pending?: boolean }; filed?: { tool?: string; url?: string; when?: string };
    /** Held for the right moment: when it comes back, and why then. */
    resurface?: { at?: string; reason?: string };
    /** Where to focus: the check-in's pick (rank 1-3) with the reason, and when it was made. */
    focus?: { rank?: number; why?: string; at?: string };
    /** Slipping: going stale, with one line on how ("Nothing sent in 2 weeks"). */
    slipping?: { why?: string; days?: number } | boolean;
    /** Linked task in Kevin's task tool (any connected task tool). */
    task?: { source?: string; id?: string; title?: string; url?: string; timebox?: { start?: string; end?: string } }; conflict?: { when?: string; a?: string; b?: string; detail?: string }; promise?: { said?: string; to?: string; said_at?: string; due?: string; started?: boolean };
    /** Claude work: where it runs (a project thread, a cloud session, or Claude Code on the Mac). */
    where?: "mac" | "project" | "cloud" | "chat" | "cowork" | "code"; cwd?: string; project?: string; thread_id?: string;
    /** Claude Code on the Mac is holding for Kevin's answer from here until `until` (only while he's away). */
    mac_ask?: { kind?: "permission" | "question"; at?: string; until?: string; what?: string } | null;
    /** The decision card option Kevin picked in Brief Me, on its way to the thread. */
    card_choice?: string; card_choice_q?: string;
    /** A decision card in a Claude project thread that is still waiting on Kevin. */
    card?: { question?: string; options?: { label?: string; consequence?: string }[]; recommended?: number; asked_at?: string };
    /** Their answer came in while Kevin was mid-conversation (lib/livereply.ts), and Kevin's own last post. */
    live_reply?: { at?: string; from?: string; text?: string; held?: boolean }; slack_ts?: string; sent_at?: string;
    /** A meeting this conversation just settled a new day for (lib/meetmove.ts). */
    move?: MoveCtx } | null;
  /** Work handed to an agent for this item, and where it stands. */
  dispatch?: {
    id: string; status: string; agent: string; result: string | null; result_url: string | null; user_part: string | null; session_url: string | null; started_by: string;
    /** The hand-off as Kevin saw it before tapping (lib/handoff.ts). Older dispatches have none. */
    plan?: { title: string; doing: string; steps: string[]; with: string | null; mac?: { name: string; folder: string | null; waiting: boolean; alt: { id: string; name: string } | null } | null } | null; progress?: string | null; steps_done?: number | null; started_at?: string | null;
    /** When it comes back, in a sentence, while Claude works (lib/backto.ts). */
    when?: string;
    /** Claude stopped at an outline for Kevin's OK: what happens if he doesn't get to it, long and short. */
    outline?: { line: string; row: string } | null;
    /** Back on its day: how it was written and whether there's time to send it back. */
    note?: string | null;
    /** Back with nothing to sort out: the row is one line and Read it. */
    brief?: boolean; mins?: number | null;
  } | null;
  /** Other items about the same thing, from any source (an email, a Notion comment, a Claude session). */
  linked?: { id: string; title: string; source: string | null; source_url: string | null; counterparty: string | null; first?: string }[];
};
const dayTime = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso), tz = "America/Los_Angeles";
  const key = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: tz });
  const today = key(new Date()), tmr = key(new Date(Date.now() + 86_400_000));
  const day = key(d) === today ? "Today" : key(d) === tmr ? "Tomorrow" : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz });
  return `${day} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
};
/** "just now" / "4 min ago" while their answer to Kevin's reply is fresh (30 minutes), else null. */
function justReplied(it: RowItem): string | null {
  const at = it.context?.live_reply?.at;
  if (!at) return null;
  const m = Math.floor((Date.now() - new Date(at).getTime()) / 60_000);
  return m < 0 || m >= 30 ? null : m < 2 ? "just now" : `${m} min ago`;
}
/** One line saying what kind of look-ahead this is: a meeting to prep, a clash, or something Kevin said he'd do. */
function aheadTag(it: RowItem): string | null {
  const c = it.context;
  if (!c?.ahead) return null;
  if (c.ahead === "meeting" && c.meeting?.start) return `Meeting · ${dayTime(c.meeting.start)}${c.meeting.minutes ? ` · ${c.meeting.minutes} min` : ""}`;
  if (c.ahead === "conflict") return `Conflict · ${dayTime(c.conflict?.when)}${c.conflict?.a && c.conflict?.b ? ` · ${c.conflict.a} overlaps ${c.conflict.b}` : ""}`;
  if (c.ahead === "knock_on") return `Knock-on${c.inferred?.because ? ` · ${c.inferred.because}` : ""}`;
  if (c.ahead === "quiet") return `Going quiet${c.inferred?.silent_days ? ` · ${c.inferred.silent_days} days` : ""}${c.inferred?.norm_days ? ` · usually ${c.inferred.norm_days}` : ""}`;
  if (c.ahead === "drift") return `Plan vs reality${c.inferred?.rolled_days ? ` · rolled over ${c.inferred.rolled_days} days` : ""}`;
  if (c.ahead === "said") return `You said${c.captured?.via ? ` · via ${c.captured.via === "app" ? "the app" : c.captured.via}` : ""}${c.captured?.at ? ` · ${dayTime(c.captured.at)}` : ""}${c.filed?.tool ? ` · saved to ${c.filed.tool}` : ""}`;
  if (c.ahead === "promise") return `You said you'd${c.promise?.to ? ` · to ${c.promise.to}` : ""}${c.promise?.said_at ? `, ${dayTime(c.promise.said_at).replace(/ \d.*$/, "")}` : ""}${c.promise?.due ? ` · due ${dayTime(c.promise.due).replace(/ \d.*$/, "")}` : ""}${c.promise?.started === false ? " · not started" : ""}`;
  return null;
}

/** The comment someone left for Kevin, quoted where it was left (Notion, GitHub, Linear, Asana). */
function Quote({ it }: { it: RowItem }) {
  const c = it.context;
  if (!c?.comment) return null;
  const who = c.who?.name ?? it.counterparty ?? "Someone";
  const where = c.artifact?.title;
  const url = it.source_url ?? c.page_url;
  return (
    <figure className="quote">
      <figcaption>{who} commented{where ? <> on <b>{where}</b></> : null}</figcaption>
      {c.comment_on ? <div className="anchor">{c.comment_on.replace(/:$/, "")}</div> : null}
      <blockquote>{c.comment}</blockquote>
      {url ? <a href={url} target="_blank" rel="noreferrer">Open the comment{it.source === "notion" ? " in Notion" : ""} ↗</a> : null}
    </figure>
  );
}

/**
 * A decision a Claude thread put to Kevin, with Claude's own options. For a thread in this project Kevin can
 * pick one here: it goes to the thread, in his words, at the next check-in. Nothing is chosen for him.
 */
function Card({ it, onChosen }: { it: RowItem; onChosen?: (label: string) => void }) {
  const c = it.context?.card;
  const opts = (c?.options ?? []).filter((o) => o.label);
  const canPick = it.context?.where === "project" && !!it.context?.thread_id && opts.length > 0;
  const [pick, setPick] = useState<number>(typeof c?.recommended === "number" && c.recommended < opts.length ? c.recommended : 0);
  const [sent, setSent] = useState<string | null>(it.context?.card_choice && it.context.card_choice_q === c?.question ? it.context.card_choice : null);
  const pending = it.context?.session_reply === "pending";
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (!c?.question) return null;
  const choose = () => start(async () => {
    setErr(null);
    const r = await chooseCard(it.id, pick);
    if (!r.ok) { setErr(r.error ?? "Couldn't send that"); return; }
    const label = ("label" in r && r.label) || opts[pick]?.label || "";
    setSent(label);
    onChosen?.(label);
  });
  return (
    <figure className="quote card-ask">
      <figcaption>{canPick ? "Claude's choices" : "Claude asked you to decide"}{it.context?.project ? <> · <b>{it.context.project}</b></> : null}</figcaption>
      <blockquote>{c.question}</blockquote>
      {opts.length ? (
        canPick && !sent ? (
          <div className="opts pick" role="radiogroup" aria-label="Claude's choices">
            {opts.map((o, i) => (
              <button type="button" key={i} role="radio" aria-checked={pick === i} className={pick === i ? "on" : ""} onClick={() => setPick(i)}>
                <b>{o.label}</b>{i === c.recommended ? <em className="rec-tag">Claude recommends</em> : null}{o.consequence ? <span>{o.consequence}</span> : null}
              </button>
            ))}
          </div>
        ) : (
          <ol className="opts">
            {opts.map((o, i) => <li key={i} className={sent === o.label ? "chosen" : ""}><b>{o.label}</b>{sent === o.label ? <em className="rec-tag"> · you chose this</em> : i === c.recommended ? <em className="rec-tag"> · recommended</em> : null}{o.consequence ? <span>{o.consequence}</span> : null}</li>)}
          </ol>
        )
      ) : null}
      {sent ? <p className="card-note">{pending || !it.context?.card_choice ? "You chose this in Brief Me. It's on its way to that Claude thread now." : "You chose this in Brief Me and it went to the thread. Claude may still ask you to confirm in Claude."}</p> : null}
      {err ? <p className="card-note err">{err}</p> : null}
      <div className="card-btns">
        {canPick && !sent ? <button type="button" className="primary" onClick={choose} disabled={busy}>{busy ? "Sending…" : `Choose ${clipLabel(opts[pick]?.label ?? "")}`}</button> : null}
        {it.source_url ? <a href={it.source_url} target="_blank" rel="noreferrer">{canPick ? "Open in Claude ↗" : "Choose in Claude ↗"}</a> : null}
      </div>
    </figure>
  );
}
/** Kevin already answered this decision card (in Brief Me): it's handled, nothing left to send. */
const cardChosen = (it: RowItem) => !!it.context?.card_choice && it.context.card_choice_q === it.context?.card?.question;
const clipLabel = (s: string) => (s.length > 28 ? s.slice(0, 27).replace(/\s+\S*$/, "") + "…" : s);

/** Claude Code on the Mac is holding for Kevin (he's away). Allow once / Deny / a short note, carried over in seconds. */
function MacAsk({ it }: { it: RowItem }) {
  const a = it.context?.mac_ask;
  const [done, setDone] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(t); }, []);
  if (!a || a.kind !== "permission") return null;
  const left = a.until ? Math.max(0, Math.round((new Date(a.until).getTime() - Date.now()) / 60_000)) : 0;
  const live = macLive(it);
  const go = (kind: "allow" | "deny", text?: string) => start(async () => {
    setErr(null);
    const r = await answerClaudeCode(it.id, kind, text);
    if (r.ok) setDone(kind === "allow" ? "Allowed. Claude Code has it now." : "Told Claude Code no. It has it now."); else setErr(r.error ?? "Didn't go through");
  });
  if (done) return <p className="mac-note">{done}</p>;
  if (!live) return null;
  return (
    <div className="mac-ask">
      <div className="mac-btns">
        <button type="button" className="primary" disabled={busy} onClick={() => go("allow")}>Allow once</button>
        <button type="button" disabled={busy} onClick={() => go("deny")}>Deny</button>
        <button type="button" disabled={busy} onClick={() => setNote(note === null ? "" : null)}>Reply…</button>
      </div>
      {note !== null ? (
        <div className="mac-reply">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Say no and tell Claude what to do instead" autoFocus />
          <button type="button" disabled={busy || !note.trim()} onClick={() => go("deny", note)}>Send</button>
        </div>
      ) : null}
      <p className="mac-note">{left <= 1 ? "Claude Code waits about a minute more, then asks on your Mac." : `Claude Code waits about ${left} more minutes, then asks on your Mac.`}{err ? <> {err}</> : null}</p>
    </div>
  );
}
/** Claude Code on the Mac has no link and no way to receive a reply from here: answer it there. */
const onMac = (it: RowItem) => (it.source === "claude" || it.source === "codex") && it.context?.where === "mac";
/** Claude Code on the Mac is still holding for an answer from here. */
const macLive = (it: RowItem) => onMac(it) && !!it.context?.mac_ask?.until && new Date(it.context.mac_ask.until).getTime() > Date.now();
/** Can only be answered on the Mac (no hold, or the hold ran out). */
const macOnly = (it: RowItem) => onMac(it) && !macLive(it);
const openLabel = (it: RowItem) => (it.source === "claude" && it.context?.where === "project" ? "Open the thread in Claude" : `Open in ${SRC[it.source ?? ""] ?? "source"}`);

export type RowCall = { id: string; type: string; summary: string; reason: string | null; when: string };

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", missive: "Missive", calendar: "Calendar", notion: "Notion", asana: "Asana", linear: "Linear", github: "GitHub", claude: "Claude", claude_task: "Claude", codex: "Codex" };
const TOOLS = ["notion", "linear", "asana", "github"];
const isTool = (s: string | null | undefined) => !!s && TOOLS.includes(s);
/** A question as a triage row, so it takes its turn like everything else. */
const askRow = (a: Ask): RowItem => ({
  id: `ask:${a.mail}`, ask: a, title: a.title, kind: "fyi", urgency: "later", counterparty: a.from, source: a.provider, source_url: a.url, why: null, summary: a.summary,
  draft_text: null, due: null, age: agoShort(a.at), first: a.at, last: a.at, context: null,
});
const agoShort = (iso: string) => { const h = (Date.now() - new Date(iso).getTime()) / 3600_000; return h < 1 ? "just now" : h < 24 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`; };

const prov = (it: RowItem) => {
  const base = [it.counterparty?.replace(/^(Claude|Codex): /, ""), SRC[it.source ?? ""] ?? it.source, it.note ?? it.age].filter(Boolean).join(" · ");
  if (!it.linked?.length) return base;
  const others = [...new Set(it.linked.map((l) => SRC[l.source ?? ""] ?? l.source).filter(Boolean))];
  return `${base} · also in ${others.join(", ")}`;
};

function Linked({ it }: { it: RowItem }) {
  if (!it.linked?.length) return null;
  return (
    <div className="linked">
      <div className="h">Connected{it.context?.topic ? ` · ${it.context.topic}` : ""}</div>
      {it.linked.map((l) => (
        <a key={l.id} href={l.source_url ?? "#"} target="_blank" rel="noreferrer">
          <span className="src-tag">{SRC[l.source ?? ""] ?? l.source}</span>{l.title}{l.counterparty ? <span className="who"> · {l.counterparty.replace(/^(Claude|Codex): /, "")}</span> : null}
        </a>
      ))}
    </div>
  );
}

/** The one obvious action for a row: send a ready reply, answer on the Mac, or mark it done. */
/** Done is one tap. A draft on something you're waiting on is a follow-up, so Done there means it's over, not that you sent it. */
const doneAs = (it: RowItem) => (it.draft_text && !it.wait ? "approve_draft" : "done");
/** The date itself shows on the row, so a waiting item that's back says how quiet it's been. */
const backLine = (w: Wait, drafted: boolean) => (w.stuck ? stuckLine(w) : `${quietWords(w.quietDays)}${drafted ? " · follow-up written" : ""}`);
const AfterSend = ({ w }: { w: Wait }) => <p className="ip-note">Once you send it, this comes back {w.after === "Tomorrow" ? "tomorrow" : w.after} if {w.who === "them" ? "they stay" : `${w.who} stays`} quiet.</p>;
const primaryFor = (it: RowItem, canSend: boolean): "send" | "done" | "mac" =>
  macOnly(it) ? "mac" : it.draft_text && canSendIt(it, canSend) ? "send" : "done";
const short = (t: string) => (t.trim().length > 24 ? t.trim().slice(0, 22) + "…" : t.trim());
const firstName = (c: string | null | undefined) => (c ?? "").replace(/^(Claude|Codex): .*/, "").replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim().split(/\s+/)[0] || "";
const sendLabel = (it: RowItem) =>
  it.source === "claude" ? `Send "${short(it.draft_text ?? "")}"`
  : isTool(it.source) || it.source === "slack" ? "Post it"
  : firstName(it.counterparty) ? `Send to ${firstName(it.counterparty)}` : "Send";
/** A follow-up Brief Me can't send itself (it came up in a meeting, say): he copies it and sends it his way. */
const copyOnly = (it: RowItem, canSend: boolean) => !!it.wait && !!it.draft_text && !canSendIt(it, canSend) && it.source !== "missive";
const replyable = (it: RowItem) => ["gmail", "slack", "claude", "codex"].includes(it.source ?? "") || isTool(it.source);
const where = (it: RowItem) => (it.source === "slack" || it.source === "gmail" || isTool(it.source) ? SRC[it.source!] : null);
/** A confirmed reply on its way (no error yet): the page looks again every few seconds until it lands. */
const delivering = (it: RowItem) =>
  (it.context?.session_reply === "pending" && !it.context?.session_reply_error) ||
  (it.context?.slack_post === "pending" && !it.context?.slack_post_error) ||
  (it.context?.comment_post === "pending" && !it.context?.comment_post_error);
const chipFor = (it: RowItem) =>
  it.context?.comment_post_error ? `Not posted to ${where(it)}: ${it.context.comment_post_error}`
  : it.context?.comment_post === "pending" ? `Posting to ${where(it)}…`
  : it.context?.session_reply_error ? `Not delivered to Claude: ${it.context.session_reply_error}`
  : it.context?.session_reply === "pending" ? "Sending to Claude…"
  : it.context?.slack_post_error ? `Not posted to Slack: ${it.context.slack_post_error}`
  : it.context?.slack_post === "pending" ? "Posting to Slack…"
  : it.context?.draft_request === "pending" ? "Claude is writing a reply"
  : it.context?.draft_save === "pending" ? `Reply saved · goes to ${where(it) ?? "drafts"} next check-in`
  : it.draft_text && !it.wait ? `Draft ready${where(it) ? ` in ${where(it)}` : ""}` : null;

/**
 * Reply to anything, whether or not it was drafted. Save puts the text in Gmail drafts (now, when Gmail is
 * connected) or Slack drafts (next check-in). Email can also be sent, only after Kevin confirms the recipient.
 */
const canSendIt = (it: RowItem, canSend: boolean) => (canSend && it.source === "gmail") || isTool(it.source) || (it.source === "claude" && (!onMac(it) || (macLive(it) && it.context?.mac_ask?.kind === "question"))) || it.source === "slack";

function Reply({ it, canWrite, canSend, autoAsk = false, startAll, onClose, onFinish }: { it: RowItem; canWrite: boolean; canSend: boolean; autoAsk?: boolean; /** Picked in the Reply menu: just them, or everyone. */ startAll?: boolean; onClose: () => void; onFinish: (action: "done" | "waiting") => void }) {
  const [text, setText] = useState(it.draft_text ?? "");
  const [state, setState] = useState<"idle" | "writing" | "saved" | "queued" | "copied" | "error" | "confirm" | "sending" | "sent">(it.context?.draft_request === "pending" ? "queued" : "idle");
  const [placed, setPlaced] = useState(false);
  const [to, setTo] = useState<string | null>(null);
  const sendable = canSendIt(it, canSend);
  const verb = isTool(it.source) || it.source === "slack" ? "Post" : "Send";
  const [later, setLater] = useState(false);
  const [nowGo, setNowGo] = useState(false);
  const [postedUrl, setPostedUrl] = useState<string | null>(null);
  // After a confirmed reply that the check-in delivers: watch until it lands (usually under a minute).
  const [landed, setLanded] = useState<"pending" | "delivered" | "failed">("pending");
  const [landErr, setLandErr] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(true);
  const [wrote, setWrote] = useState<Written | null>(null);
  const [undoNote, setUndoNote] = useState<string | null>(null);
  const undo = () => {
    start(async () => {
      const r = await undoReply(it.id);
      if (r.ok) { setState("idle"); setLater(false); setLanded("pending"); setUndoNote("Undone. Nothing was sent. Edit it and send again, or close it."); }
      else { setCanUndo(false); setUndoNote(r.error ?? "Too late to undo."); }
    });
  };
  const router = useRouter();
  useEffect(() => {
    if (state !== "sent" || !later) return;
    let stop = false;
    const started = Date.now();
    const look = async () => {
      if (stop) return;
      const d = await deliveryState(it.id).catch(() => null);
      if (stop) return;
      if (d?.state === "delivered") { setLanded("delivered"); if (d.url) setPostedUrl(d.url); router.refresh(); return; }
      if (d?.state === "failed") { setLanded("failed"); setLandErr(d.error ?? null); router.refresh(); return; }
      if (d?.state === "pending" && d.canUndo === false) setCanUndo(false);
      if (Date.now() - started < 10 * 60_000) setTimeout(look, Date.now() - started < 2 * 60_000 ? 4000 : 15000);
    };
    const t = setTimeout(look, 3000);
    return () => { stop = true; clearTimeout(t); };
  }, [state, later, it.id, router]);
  const isMail = it.source === "gmail" && sendable;
  const [rcpt, setRcpt] = useState<{ to: string; toAll: string; cc: string[] } | null>(null);
  const [all, setAll] = useState(true);
  useEffect(() => {
    if (!isMail) return;
    prepareSend(it.id).then((r) => { if (r.ok && "toAll" in r && r.to) { setRcpt({ to: r.to, toAll: r.toAll ?? r.to, cc: r.cc ?? [] }); setAll(startAll !== false && (r.cc ?? []).length > 0); } }).catch(() => {});
  }, [isMail, it.id, startAll]);
  // Two steps on purpose: Send shows exactly who it goes to, and only the second tap sends.
  const askSend = () => {
    if (!text.trim()) return;
    setErr(null);
    if (isMail && rcpt) { setTo(all && rcpt.cc.length ? rcpt.toAll : rcpt.to); setState("confirm"); return; }
    start(async () => {
      const r = await prepareSend(it.id);
      if (r.ok && r.to) { setTo(r.to); setLater(!!("later" in r && r.later)); setState("confirm"); } else { setErr(r.error ?? "Can't send this one"); setState("error"); }
    });
  };
  const confirmSend = () => {
    if (!to) return;
    setUndoNote(null); setCanUndo(true); setLanded("pending");
    setState("sending");
    start(async () => {
      const r = await sendNow(it.id, text, to, isMail ? all && !!rcpt?.cc.length : true);
      if (r.ok) { setLater(!!("later" in r && r.later)); setNowGo(!!("now" in r && r.now)); setPostedUrl(("url" in r && r.url) || null); setState("sent"); if (it.source !== "claude" && it.source !== "codex" && !("later" in r && r.later)) backAfter(it.id); } else { setErr(r.error ?? "Didn't send"); setState("error"); }
    });
  };
  const [err, setErr] = useState<string | null>(null);
  const [, start] = useTransition();
  // Opened from the row's Send button: go straight to "Send to X?" so it's two taps total.
  const asked = useRef(false);
  useEffect(() => { if (autoAsk && sendable && !asked.current && text.trim() && (!isMail || rcpt)) { asked.current = true; askSend(); } });
  const who = it.counterparty?.replace(/^(Claude|Codex): /, "");
  const label = it.source === "claude" ? `Reply to Claude${who ? ` · ${who}` : ""}` : isTool(it.source) ? `Reply in ${SRC[it.source!]}${who ? ` · ${who}` : ""}` : it.source === "slack" ? `Reply in Slack${who ? ` · ${who}` : ""}` : it.source === "gmail" ? `Reply by email${who ? ` · to ${who}` : ""}` : `Reply${who ? ` · ${who}` : ""}`;

  /** Write it (⌘J): what's typed is the note (Paper Pb1W); the reply reads the thread, past emails, Who matters, the calendar. */
  const write = (again?: string) => {
    const prev = again !== undefined && wrote ? wrote.prev : text;
    const note = again ?? text.trim();
    setState("writing"); setErr(null);
    start(async () => {
      const r = await draftReply(it.id, note);
      if (r.ok && "text" in r && r.text) { setText(r.text); setWrote({ note, prev, used: ("used" in r && r.used) || [], blanks: ("blanks" in r && r.blanks) || [] }); setState("idle"); }
      else if ("queued" in r && r.queued) setState("queued");
      else { setErr(("error" in r && r.error) || "Couldn't write it"); setState("error"); }
    });
  };
  const save = () => { if (!text.trim()) return; start(async () => { const r = await saveDraft(it.id, text); setPlaced(!!r?.placed); setState("saved"); }); };
  const copyOpen = async () => {
    try { await navigator.clipboard.writeText(text); } catch {}
    setState("copied");
    if (it.source_url) window.open(it.source_url, "_blank", "noopener");
  };

  const note =
    state === "writing" ? "Writing it…"
    : state === "queued" ? "Claude will write it on the next check-in. It'll show up here and in your drafts."
    : state === "saved" && placed ? "In your Gmail drafts now, in the same thread. Nothing gets sent."
    : state === "saved" ? (where(it) ? `Saved. It'll be in your ${where(it)} drafts after the next check-in. Nothing gets sent.` : "Saved on this item.")
    : state === "copied" ? "Copied. Paste it in and send it yourself."
    : state === "sending" ? (verb === "Post" ? "Posting…" : "Sending…")
    : state === "sent" && !later && it.source === "claude" ? "Sent. Claude Code on your Mac has it now."
    : state === "sent" && later && landed === "delivered" ? (it.source === "claude" ? "Delivered to that Claude thread." : `Posted in ${where(it) ?? "there"}.`)
    : state === "sent" && later && landed === "failed" ? (it.source === "claude" ? `Not delivered: ${landErr ?? "it couldn't get through"}.` : `Not posted: ${landErr ?? "it couldn't get through"}.`)
    : state === "sent" && later && it.source === "claude" ? (nowGo ? "Sending to that Claude thread… usually under a minute." : "Queued. It goes to that Claude thread at the next check-in.")
    : state === "sent" && later ? (nowGo ? `Posting to ${where(it) ?? "there"} as you… usually under a minute.` : `Queued. It posts to ${where(it) ?? "there"} as you at the next check-in.`)
    : state === "sent" ? (verb === "Post" ? `Posted in ${where(it)}. Moved to waiting on them.` : `Sent to ${to}. Moved to waiting on them.`)
    : state === "error" ? err
    : state === "idle" && undoNote ? undoNote : null;

  if (state === "sent") {
    return (
      <div className="reply reply-sent" role="status">
        <span className={later && landed === "pending" ? "ok wait" : "ok"} aria-hidden>{later && landed === "pending" ? "…" : later && landed === "failed" ? "!" : "✓"}</span>
        <div><b>{note}</b><q>{text.trim().length > 90 ? text.trim().slice(0, 90) + "…" : text.trim()}</q><small>{later && landed === "pending" ? <>{canUndo ? <><button type="button" className="link undo" onClick={undo}>Undo</button> · </> : <>Going out now · </>}This flips to Delivered once it&apos;s really there.{undoNote ? <> {undoNote}</> : null}</> : later && landed === "failed" ? "Close this and send it again to retry, or copy it and paste it in yourself." : <>Moved to Waiting on others. I&apos;ll tell you when they answer.{postedUrl ? <> <a href={postedUrl} target="_blank" rel="noopener noreferrer">See it in {where(it) ?? "Slack"}</a></> : null}</>}</small></div>
      </div>
    );
  }
  return (
    <div className="reply">
      <div className="reply-h"><span>{label}</span><button type="button" className="x" onClick={onClose} aria-label="Close reply">Close</button></div>
      {isMail ? (
        <div className="rcpt">
          <div className="rcpt-mode" role="group" aria-label="Reply or reply all">
            <button type="button" className={!all || !rcpt?.cc.length ? "on" : ""} onClick={() => { setAll(false); if (state === "confirm") setState("idle"); }}>Reply</button>
            <button type="button" className={all && rcpt?.cc.length ? "on" : ""} disabled={!rcpt?.cc.length} onClick={() => { setAll(true); if (state === "confirm") setState("idle"); }}>Reply all{rcpt?.cc.length ? ` (+${rcpt.cc.length})` : ""}</button>
          </div>
          <div className="rcpt-who">
            {rcpt ? <><span><b>To</b> {rcpt.to}</span>{all && rcpt.cc.length ? <span><b>Cc</b> {rcpt.cc.join(", ")}</span> : null}</> : <span>Finding who&apos;s on the thread…</span>}
          </div>
        </div>
      ) : null}
      {wrote ? <NoteLine w={wrote} busy={state === "writing"} onAgain={(n) => write(n)} onUndo={() => { setText(wrote.prev); setWrote(null); }} /> : null}
      <textarea value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value.trim()) setWrote(null); if (state !== "writing") setState("idle"); }} placeholder={state === "writing" ? "Writing…" : WRITE_PH} rows={5} autoFocus
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && (e.key === "j" || e.key === "J") && state !== "writing") { e.preventDefault(); e.stopPropagation(); write(); return; } if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (state === "confirm") confirmSend(); else if (sendable && text.trim() && state !== "writing" && state !== "sending") askSend(); } }} />
      {wrote ? <UsedLine w={wrote} /> : null}
      <div className="reply-btns">
        <button type="button" className="primary" onClick={save} disabled={!text.trim() || state === "writing"}>Save draft</button>
        <button type="button" onClick={() => write()} disabled={state === "writing"} title="Turns what you typed into the reply, from the thread, your past emails with them and your calendar (⌘J)">{state === "writing" ? "Writing…" : canWrite ? (wrote ? "Write again" : "Write it") : "Have Claude write it"}</button>
        {sendable ? <button type="button" onClick={askSend} disabled={!text.trim() || state === "writing" || state === "sending" || state === "confirm"}>{verb}…</button> : null}
        <button type="button" className="ghost" onClick={copyOpen} disabled={!text.trim()}>{it.source_url ? "Copy & open ↗" : "Copy"}</button>
      </div>
      {state === "confirm" && to ? (
        <div className="reply-after">
          <span>{blankIn(text) ? `${blankIn(text)} is still blank. ` : !wrote && looksLikeNote(text, it.source === "slack" ? "slack" : "mail") ? "This reads like a note. " : ""}{verb === "Post" || it.source === "claude" ? `${verb} this as ${to}?` : `Send to ${to}?`}</span>
          <button type="button" className="primary" onClick={confirmSend}>{verb === "Post" ? "Yes, post" : "Yes, send"}</button>
          <button type="button" onClick={() => setState("idle")}>Cancel</button>
        </div>
      ) : null}
      {note ? <div className="reply-note">{note}</div> : null}
      {state === "saved" || state === "copied" ? (
        <div className="reply-after">
          <span>Sent it?</span>
          <button type="button" onClick={() => onFinish("waiting")}>Waiting on them</button>
          <button type="button" onClick={() => onFinish("done")}>Done</button>
        </div>
      ) : null}
    </div>
  );
}

const initials = (n: string) => n.replace(/^(Claude|Codex): /, "").replace(/[<"].*$/, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
/** A chip with a hover card, like Lovable's EntityChip. On phones (no hover) a tap opens the same card as a bottom sheet. */
function Chip({ cls, icon, label, children }: { cls: string; icon: string; label: string; children: React.ReactNode }) {
  const [sheet, setSheet] = useState(false);
  const id = useRef(Math.random().toString(36).slice(2));
  useEffect(() => {
    if (!sheet) return;
    // One sheet at a time, closes on Escape, and the page behind it doesn't scroll.
    window.dispatchEvent(new CustomEvent("bm-chip", { detail: id.current }));
    const other = (e: Event) => { if ((e as CustomEvent).detail !== id.current) setSheet(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(false); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("bm-chip", other);
    window.addEventListener("keydown", esc);
    return () => { document.body.style.overflow = prev; window.removeEventListener("bm-chip", other); window.removeEventListener("keydown", esc); };
  }, [sheet]);
  const onTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.matchMedia("(hover: none)").matches) setSheet((v) => !v);
  };
  return (
    <span className="hc">
      <button type="button" className={`ent ${cls}`} onClick={onTap} aria-expanded={sheet}><i>{icon}</i><span className="l">{label}</span></button>
      <span className="hc-card" role="tooltip">{children}</span>
      {sheet ? createPortal(
        <div className="hc-sheet-wrap" onClick={(e) => { e.stopPropagation(); setSheet(false); }}>
          <div className="hc-card hc-sheet" role="dialog" aria-label={label} onClick={(e) => e.stopPropagation()}>
            <span className="hc-grab" aria-hidden />
            <button type="button" className="hc-x" aria-label="Close" onClick={() => setSheet(false)}>✕</button>
            {children}
          </div>
        </div>,
        document.body,
      ) : null}
    </span>
  );
}
const H = ({ t }: { t: string }) => <span className="hc-h">{t}</span>;

const stamp = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso), tz = "America/Los_Angeles";
  const dayOf = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: tz });
  const t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  if (dayOf(d) === dayOf(new Date())) return `Today, ${t}`;
  if (dayOf(d) === dayOf(new Date(Date.now() - 86_400_000))) return `Yesterday, ${t}`;
  return `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz })}, ${t}`;
};
const clockOf = (iso?: string) => iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) : "";
const firstSentence = (t?: string | null) => (t ?? "").split(/(?<=[.!?])\s/)[0];
const ART: Record<string, string> = { gmail: "Email thread", slack: "Slack thread", notion: "Notion page", github: "GitHub issue", linear: "Linear issue", asana: "Asana task", calendar: "Calendar event", claude: "Claude session", codex: "Codex session" };

/** "Who's this?" on a person's card: one line on who they are, and whether they always matter. Saving teaches. */
function WhoForm({ name, email, known, guess }: { name: string; email: string | null; known: RowItem["known"]; guess: string | null }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(known?.note ?? guess ?? "");
  const [pri, setPri] = useState<string>(known?.priority ?? "normal");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const first = name.split(" ")[0];
  const save = (p = pri) => {
    setPri(p);
    setState("saving");
    rememberWho(name, email, note, p).then((r) => setState(r.ok ? "saved" : "error")).catch(() => setState("error"));
  };
  if (!open) {
    return (
      <span className="hc-who" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="link" onClick={() => setOpen(true)}>{known ? `Change who ${first} is` : `Who's ${first}? Tell me`}</button>
      </span>
    );
  }
  return (
    <span className="hc-who" onClick={(e) => e.stopPropagation()}>
      <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Who is ${first} to you?`} aria-label={`Who is ${first} to you?`} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
      <span className="hc-pri">
        {([["always", "Always tell me"], ["normal", "Use judgment"], ["keep_out", "Keep out"]] as const).map(([v, l]) => (
          <button key={v} type="button" className={`${pri === v ? "on " : ""}${v}`} onClick={() => save(v)}>{l}</button>
        ))}
      </span>
      <span className="fine">{state === "saving" ? "Saving…" : state === "saved" ? "Saved. I'll judge what comes from them with this." : state === "error" ? "Didn't save. Try again." : "Tap one to save."}</span>
    </span>
  );
}

/** The goal tag (Paper Pa16 C). Hover or tap: which goal does this feed? One fix can teach the person for good. */
export type GoalOpt = { id: string; name: string; tone: string };
function GoalTag({ it, goals }: { it: RowItem; goals: GoalOpt[] }) {
  const g = it.goal!;
  const [cur, setCur] = useState<string | null>(g.id);
  const [always, setAlways] = useState(true);
  const [done, setDone] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();
  const who = (it.counterparty ?? "").replace(/^(Claude|Codex): /, "").replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim();
  const pick = (id: string | null) => {
    setCur(id);
    start(async () => {
      const r = await setItemGoal(it.id, id, always && !!id && !!who);
      setDone(r.ok ? (id ? `Counted toward ${r.goal}${always && who ? `, and ${who.split(" ")[0]} from now on` : ""}.` : "Not tied to a goal.") : "Couldn't save that.");
      router.refresh();
    });
  };
  const tone = goals.find((x) => x.id === g.id)?.tone ?? "even";
  return (
    <Chip cls={`goal ${tone}${g.sure ? "" : " guess"}`} icon="" label={`${g.name}${g.sure ? "" : " \u00b7 my guess"}`}>
      <span className="gmenu">
        <H t="Which goal does this feed?" />
        {goals.map((o) => (
          <button key={o.id} type="button" className={`gopt${cur === o.id ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); pick(o.id); }}>
            <i className={`gl-sw ${o.tone}`} aria-hidden="true" />{o.name}{o.id === g.id && !g.sure ? <small>my guess</small> : cur === o.id ? <small>✓</small> : null}
          </button>
        ))}
        <button type="button" className={`gopt${cur === null ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); pick(null); }}><i className="gl-sw open" aria-hidden="true" />None, it&apos;s upkeep</button>
        {who ? <label className="galways" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />Always count {who.split(" ")[0]} toward the goal I pick</label> : null}
        {done ? <span className="hc-foot">{done}</span> : null}
      </span>
    </Chip>
  );
}

/** Entity chips, Lovable-style: a person, a meeting, a doc or thread. Hover (or tap) for who they are and what's on their mind. */
function Chips({ it, goals = [] }: { it: RowItem; goals?: GoalOpt[] }) {
  const raw = it.counterparty?.replace(/^(Claude|Codex): /, "") ?? "";
  const c = it.context;
  const who = c?.who?.name ?? raw.replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim();
  const email = it.person?.email ?? raw.match(/<([^>]+)>/)?.[1];
  const org = email?.split("@")[1]?.replace(/\.(com|io|co|ai|org|net|is)$/, "");
  const isAgent = it.source === "claude" || it.source === "codex";
  const src = SRC[it.source ?? ""] ?? it.source ?? "";
  const art = c?.artifact;
  const artTitle = art?.title ?? (it.source && !isAgent ? ART[it.source] ?? src : null);
  const m = c?.meeting;
  const others = (it.person?.open ?? []).filter((t) => t !== it.title);
  return (
    <div className="ents">
      {who && isAgent ? (
        <Chip cls="agent" icon="✳" label={who}>
          <span className="hc-top"><i className="av agent">✳</i><span><b>{who}</b><small>{c?.where === "mac" ? (it.source === "codex" ? "Codex on your Mac" : "Claude Code on your Mac") : c?.where === "project" ? "Claude project thread" : c?.where === "chat" ? "Claude chat" : c?.where === "cowork" ? "Cowork" : c?.where === "code" ? "Claude Code" : "Claude session"}</small></span></span>
          {c?.needs ? <><H t="On its mind" /><span className="hc-p">{c.needs}</span></> : c?.next ? <><H t="On its mind" /><span className="hc-p">{c.next}</span></> : null}
          {c?.change || c?.did ? <><H t="Recent context" /><span className="hc-p dim">{c.change ?? c.did}</span></> : null}
          {c?.last_active || it.last ? <span className="hc-foot">Last active: {stamp(c?.last_active ?? it.last)}</span> : null}
        </Chip>
      ) : who ? (
        <Chip cls="person" icon={initials(who)} label={who}>
          <span className="hc-top"><i className="av">{initials(who)}</i><span><b>{who}</b><small>{it.known?.note ?? c?.who?.role ?? (org ? org[0].toUpperCase() + org.slice(1) : email ?? "")}</small></span>{it.known?.priority === "always" || (!it.known && c?.who?.vip) ? <em className="vip">VIP</em> : null}</span>
          <H t="On their mind" /><span className="hc-p">{c?.who?.on_mind ?? it.title}{others.length ? ` · also ${others.length} more open with you` : ""}</span>
          {c?.who?.recent ?? c?.change ?? it.summary ? <><H t="Recent context" /><span className="hc-p dim">{c?.who?.recent ?? c?.change ?? firstSentence(it.summary)}</span></> : null}
          {it.person?.waiting.length ? <><H t="You're waiting on them" /><span className="hc-p dim">{it.person.waiting[0]}</span></> : null}
          <span className="hc-foot">Last interaction: {stamp(c?.who?.last_at ?? it.person?.last ?? it.last)}</span>
          <WhoForm name={who} email={email ?? null} known={it.known ?? null} guess={c?.who?.role ?? null} />
        </Chip>
      ) : null}
      {m?.title ? (
        <Chip cls="meet" icon="▦" label={m.title}>
          <span className="hc-top"><span className="ic">▦</span><b>{m.title}</b></span>
          <span className="hc-meta">{[m.start ? clockOf(m.start) : "", m.minutes ? `${m.minutes} min` : "", m.attendees ? `${m.attendees} attendees` : ""].filter(Boolean).join("  ")}</span>
          {m.why ? <><H t="Why it matters" /><span className="hc-p">{m.why}</span></> : null}
          {m.prep ? <><H t="Prep" /><span className="hc-p dim">{m.prep}</span></> : null}
        </Chip>
      ) : null}
      {artTitle ? (
        <Chip cls="doc" icon={src.slice(0, 1)} label={artTitle}>
          <span className="hc-top"><span className="ic sq">{src.slice(0, 1)}</span><b>{artTitle}</b></span>
          <span className="hc-meta">{src}{art?.when || it.last ? ` · ${clockOf(art?.when ?? it.last)}` : ""}{it.linked?.length ? ` · ${it.linked.length + 1} sources` : ""}</span>
          <span className="hc-p dim">{art?.why ?? firstSentence(it.summary || it.why)}</span>
          {(art?.url ?? it.source_url) ? <a className="hc-open" href={art?.url ?? it.source_url!} target="_blank" rel="noreferrer">↗ Open</a> : null}
          {(it.linked ?? []).filter((l) => l.source_url).map((l) => <a key={l.id} className="hc-open" href={l.source_url!} target="_blank" rel="noreferrer">↗ Also in {SRC[l.source ?? ""] ?? l.source}</a>)}
        </Chip>
      ) : null}
      {it.goal && goals.length ? <GoalTag it={it} goals={goals} /> : null}
      {it.newLinked ? <em className="badge new">+{it.newLinked} new</em> : null}
      {it.wait ? null : <span className="mv">{it.badge === "rolled" ? `Rolled over ${it.days ?? 1}d` : it.note ?? it.age}</span>}
    </div>
  );
}

const when = (it: RowItem) => schedTag(it.context) ?? (it.wait?.back ? "back today" : (it.due && !/^[A-Z][a-z]{2} [0-9]/.test(it.due) ? `Due ${it.due}` : it.due) ?? (it.urgency === "now" ? "Now" : it.urgency === "later" ? "Later" : "Today"));

/** Needs-you rows from the original design. Tap a row to open it in place; the circle marks it done. Every action teaches. */
const AGENT: Record<string, string> = { claude_code: "Claude Code", claude: "Claude", other: "An agent" };

/** Back from being held for the right moment: say why now. */
function BackNow({ it }: { it: RowItem }) {
  const r = it.context?.resurface;
  if (!r?.reason || (r.at && new Date(r.at).getTime() > Date.now())) return null;
  return <p className="backnow"><b>Back now:</b> {r.reason}</p>;
}

/** Agent work on this item: offered, under way, or done and waiting for Kevin's verdict (the dispatch record).
 *  Says in plain words what the agent is doing, with what, and opens the hand-off panel for the rest. */
function AgentWork({ it, onDone, onOpen, onRead }: { it: RowItem; onDone: (msg: string) => void; onOpen: () => void; onRead?: () => void }) {
  const d = it.dispatch;
  const [state, setState] = useState<string | null>(null);
  const [moving, startMove] = useTransition();
  const [, start] = useTransition();
  if (!d || state === "gone") return null;
  const who = AGENT[d.agent] ?? "An agent";
  const plan = d.plan;
  const mac = plan?.mac ?? null;
  const move = (to: string) => startMove(async () => {
    const r = await moveMacJobAction(d.id, to);
    onDone(r.ok ? (r.where === "cloud" ? "Moved to the cloud. It starts in a minute." : `Moved to your ${r.where}.`) : "It already started");
  });
  const verdict = (v: "accepted" | "edited" | "rejected" | "cancelled", msg: string) => {
    setState("gone"); onDone(msg);
    start(async () => { await reviewAgentWork(d.id, v); });
  };
  const gave = plan ? <button type="button" className="link" onClick={onOpen}>what I gave it ›</button> : null;
  if (d.status === "proposed") {
    return (
      <div className="agentw">
        <p className="agent-sub">{plan ? <>{who} could {plan.title.replace(/^./, (c) => c.toLowerCase()).replace(/\.$/, "")}. </> : <>{who} can do this. </>}Nothing gets sent. {d.when ?? "The result comes back in your next brief."}</p>
        <div className="btns">
          <button className="agent-go" onClick={onOpen}>See what it would do</button>
          <button onClick={() => verdict("cancelled", "OK, it's yours")}>I&apos;ll do it</button>
        </div>
      </div>
    );
  }
  if (d.status === "queued" || d.status === "running") {
    const at = d.started_at ? clockOf(d.started_at) : null;
    const step = plan?.steps.length && d.steps_done != null ? `step ${Math.min(d.steps_done + 1, plan.steps.length)} of ${plan.steps.length}` : null;
    return (
      <div className="agentw">
        <p className="agent-line"><span className="agent-dot" />{plan ? `${who} is ${plan.doing.replace(/^./, (c) => c.toLowerCase()).replace(/\.$/, "")}.` : `${who} is on it.`}</p>
        {d.progress ? <p className="agent-sub">{d.progress}{step ? ` · ${step}` : ""}</p> : null}
        <p className="agent-meta">
          {mac?.waiting ? `Starts when your ${mac.name} is on` : d.status === "queued" ? (mac ? `Starting on ${mac.name}` : "Starting in a minute or two") : at ? `Started ${at}${mac ? ` on ${mac.name}${mac.folder ? ` · ${mac.folder}` : ""}` : ""}` : "Started"}
          {plan?.with ? ` · ${plan.with}` : ""}
          {d.session_url ? <> · <a href={d.session_url} target="_blank" rel="noreferrer">watch ↗</a></> : null}
          {gave ? <> · {gave}</> : null}
        </p>
        {mac?.waiting && d.status === "queued" ? (
          <p className="agent-meta">
            <button type="button" className="link" disabled={moving} onClick={() => move(mac.alt?.id ?? "cloud")}>
              {moving ? "Moving…" : mac.alt ? `Run it on ${mac.alt.name} instead` : "Run it in the cloud instead"}
            </button>
            {mac.alt ? null : " · the cloud can't see files on your Mac"}
          </p>
        ) : null}
        <p className="agent-meta">{d.when ?? "The result comes back in your next brief."}{d.when?.includes("alert") ? "" : " No ping."}</p>
      </div>
    );
  }
  if (d.status === "done" && d.brief && onRead) {
    return (
      <div className="agentw">
        <p className="agent-sub">{d.outline ? d.outline.row : d.note ?? d.result}</p>
        <div className="btns"><button type="button" className="primary" onClick={onRead}>{d.outline ? "Read the outline" : "Read it"}</button>{d.mins ? <span className="bt-mins">About {d.mins} {d.mins === 1 ? "minute" : "minutes"}</span> : null}</div>
      </div>
    );
  }
  if (d.status === "done") {
    return (
      <div className="agentw">
        <p className="agent-line"><span className="agent-dot" />{who} did this{d.started_by === "brief_me" ? " on its own" : ""}{onRead ? <> · <button type="button" className="link agent-read" onClick={onRead}>read it here ›</button></> : d.result_url ? <> · <a href={d.result_url} target="_blank" rel="noreferrer">open result ↗</a></> : null}</p>
        {d.result ? <p className="agent-sub">{d.result}</p> : null}
        {plan?.steps.length ? (
          <ul className="agent-steps">{plan.steps.map((s, i) => <li key={i} className={d.steps_done == null || i < d.steps_done ? "ok" : ""}>{s}</li>)}</ul>
        ) : null}
        {d.user_part ? <p className="agent-part">Your part: {d.user_part}</p> : null}
        {/* No grading (Kevin, Dec 11): reply until it's right, then Done. Replying happens in the panel. */}
        <div className="btns">
          <button onClick={() => { setState("gone"); onDone("Done"); start(async () => { await finishThreadAction(d.id); }); }}>✓ Done</button>
          {onRead ? <button type="button" className="ghost" onClick={onRead}>Reply to {who}</button> : null}
        </div>
        {gave ? <p className="agent-meta">{gave}</p> : null}
      </div>
    );
  }
  if (d.status === "failed") return <p className="agent-line"><span className="agent-dot" />{who} couldn&apos;t finish this. It&apos;s back with you.</p>;
  return null;
}

/** Later, Missive-style: named times from Kevin's defaults, then "in N hours/days", then any date. */
function LaterMenu({ defaults, onRead, onPick, onClose }: { defaults: LaterDefaults; onRead?: (() => void) | null; onPick: (iso: string, label: string) => void; onClose: () => void }) {
  const now = new Date();
  const [h, setH] = useState(2);
  const [d, setD] = useState(3);
  const [pick, setPick] = useState(false);
  const go = (t: Date, label: string) => onPick(t.toISOString(), label);
  /** On a number: ← and → change it, ↵ picks that time. */
  const step = (e: React.KeyboardEvent, n: number, max: number, set: (n: number) => void, pickIt: () => void) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); set(Math.min(max, Math.max(1, n + (e.key === "ArrowRight" ? 1 : -1)))); }
    else if (e.key === "Enter") { e.preventDefault(); pickIt(); }
  };
  const hAt = inHours(h, now);
  const dAt = inDays(d, defaults, now);
  return (
    <PopMenu label="Bring it back" scroll onClose={onClose}>
      {onRead ? <><button role="menuitem" onClick={onRead}><span>Read later</span><small>goes to Reading</small></button><hr /></> : null}
      {laterOptions(defaults, now).map((o) => (
        <button key={o.key} role="menuitem" onClick={() => go(o.at, o.label.toLowerCase())}><span>{o.label}</span><small>{whenLabel(o.at, now)}</small></button>
      ))}
      <hr />
      <div className="tri-in">
        <button role="menuitem" onClick={() => go(hAt, `in ${h} ${h === 1 ? "hour" : "hours"}`)}><span>In</span></button>
        <input type="number" min={1} max={48} value={h} onChange={(e) => setH(Math.max(1, Number(e.target.value) || 1))} onKeyDown={(e) => step(e, h, 48, setH, () => go(hAt, `in ${h} ${h === 1 ? "hour" : "hours"}`))} aria-label="Hours" />
        <button role="menuitem" onClick={() => go(hAt, `in ${h} ${h === 1 ? "hour" : "hours"}`)}><span>{h === 1 ? "hour" : "hours"}</span><small>{whenLabel(hAt, now)}</small></button>
      </div>
      <div className="tri-in">
        <button role="menuitem" onClick={() => go(dAt, `in ${d} ${d === 1 ? "day" : "days"}`)}><span>In</span></button>
        <input type="number" min={1} max={90} value={d} onChange={(e) => setD(Math.max(1, Number(e.target.value) || 1))} onKeyDown={(e) => step(e, d, 90, setD, () => go(dAt, `in ${d} ${d === 1 ? "day" : "days"}`))} aria-label="Days" />
        <button role="menuitem" onClick={() => go(dAt, `in ${d} ${d === 1 ? "day" : "days"}`)}><span>{d === 1 ? "day" : "days"}</span><small>{whenLabel(dAt, now)}</small></button>
      </div>
      <hr />
      {pick ? (
        <form className="tri-date" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("at"); const t = v ? new Date(String(v)) : null; if (t && !Number.isNaN(t.getTime()) && t.getTime() > Date.now()) go(t, whenLabel(t, now)); }}>
          <input type="datetime-local" name="at" required autoFocus defaultValue={`${dAt.getFullYear()}-${String(dAt.getMonth() + 1).padStart(2, "0")}-${String(dAt.getDate()).padStart(2, "0")}T${defaults.morning}`} aria-label="Date and time" />
          <button type="submit" className="primary">Set</button>
        </form>
      ) : (
        <button role="menuitem" onClick={() => setPick(true)}><span>Pick date and time</span><small>›</small></button>
      )}
      <p className="tri-pop-note">I keep watching it. If they reply or it gets more urgent, it comes back sooner. <a href="/settings#later">Change these times</a></p>
    </PopMenu>
  );
}

/** There's an email or conversation folded on the triage card, for ↵ to open. */
const hasMail = (it: RowItem) => it.source === "gmail" || it.source === "missive";
/** Claude works these out before you get to them (Paper Pa2C). A follow-up that came back already has its note and its reasons. */
const plannable = (it: RowItem, canSend: boolean) => !it.ask && !it.wait && !it.dispatch && !it.context?.otp && !delivering(it) && !macOnly(it) && ((it.source === "gmail" && canSend) || it.source === "slack" || it.source === "missive");
/** A reply box Claude hasn't looked at: it's just yours. */
const NO_PLAN = { status: "ready" as const, plan: null, cur: null, vers: {}, switching: null, chat: [], live: null, chatErr: null, ask: null, lesson: null, apply: null, back: null, ran: null, running: false };
/** Claude's own threads have their own way to talk to it. */
const talkable = (it: RowItem) => !it.ask && !it.dispatch && it.source !== "claude" && it.source !== "codex" && !onMac(it);
const canClaude = (it: RowItem) => !it.dispatch && it.source !== "claude" && it.source !== "codex" && !onMac(it);
const canPerson = (it: RowItem) => it.kind !== "they_owe" && it.source !== "claude_task" && it.source !== "claude" && it.source !== "codex";
const fname = (n: string) => n.trim().split(/[\s@]+/)[0] || n;
const senderOf = (c: string) => c.replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "");

/** Email in triage can be forwarded, from Gmail or (once its conversation is read) Missive. Slack keeps a plain Reply. */
const canForward = (it: RowItem, canSend: boolean, t?: MThread | null) => (it.source === "gmail" && canSend) || (it.source === "missive" && canForwardMissive(t));

/** Reply ▾ on an email in triage (Paper "Forward from triage" Pb1V, A): reply, reply all, or forward. */
function ReplyMenu({ it, onReply, onForward, onClose }: { it: RowItem; onReply: (all: boolean) => void; onForward: () => void; onClose: () => void }) {
  const [info, setInfo] = useState<{ others: number; files: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    composeInfo(it.id).then((r) => { if (!on) return; if (r.ok) setInfo({ others: r.ccAll.length, files: r.files.length }); else setFailed(true); }).catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [it.id]);
  return (
    <PopMenu className="tri-reply" label="Reply" scroll onClose={onClose}>
      <button role="menuitem" onClick={() => onReply(false)}><span><b>Reply</b></span><kbd>R</kbd></button>
      <button role="menuitem" disabled={!failed && !info?.others} onClick={() => onReply(true)}><span><b>Reply all</b><small>{info ? (info.others ? `+${info.others}` : "no one else on it") : ""}</small></span></button>
      <button role="menuitem" onClick={onForward}><span><b>Forward</b><small>{info?.files ? `with ${info.files} ${info.files === 1 ? "file" : "files"}` : ""}</small></span><kbd>⇧F</kbd></button>
    </PopMenu>
  );
}

/** Hand off, in triage: Claude does it, a person does it, or they already have it (was "Waiting on them"). */
function HandOffMenu({ it, hint, onClaude, onPerson, onWaiting, onClose }: {
  it: RowItem; hint?: HandoffHint;
  onClaude: (() => void) | null; onPerson: ((p?: HandoffHint["person"] | null) => void) | null; onWaiting: () => void; onClose: () => void;
}) {
  const them = it.counterparty ? fname(senderOf(it.counterparty)) : null;
  return (
    <PopMenu className="tri-handoff" label="Hand off" scroll onClose={onClose}>
      {onClaude ? <button role="menuitem" onClick={onClaude}><span><b>Claude does it</b><small>Drafts, looks things up, or writes code. You check what comes back.</small></span><kbd>A</kbd></button> : null}
      {onPerson && hint ? <button role="menuitem" onClick={() => onPerson(hint.person)}><span><b>{fname(hint.person.name)} does it</b><small>You handed {fname(hint.person.name)} the last {hint.n === 1 ? "one" : hint.n} from {senderOf(hint.from)}.</small></span><kbd>P</kbd></button> : null}
      {onPerson ? <button role="menuitem" onClick={() => onPerson(null)}><span><b>{hint ? "Someone else…" : "A person does it"}</b><small>Pick who. It goes by email or Missive, from you.</small></span>{hint ? null : <kbd>P</kbd>}</button> : null}
      {onClaude || onPerson ? <hr /> : null}
      <button role="menuitem" onClick={onWaiting}><span><b>They already have it</b><small>I watch for {them ?? "their"}{them ? "'s" : ""} reply and bring it back if it goes quiet.</small></span><kbd>W</kbd></button>
    </PopMenu>
  );
}

/** Dismiss: clear just this one, say it was the wrong call (and what to follow instead), or say it belongs to someone else. */
function DismissMenu({ it, onPick, onClose }: { it: RowItem; onPick: (action: "dismiss" | "not_important" | "not_mine", lesson?: string) => void; onClose: () => void }) {
  const from = it.counterparty?.replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "");
  const [rule, setRule] = useState(from ? `Keep out ones like this from ${from}` : `Keep out ones like "${it.title}"`);
  // A better rule arrives a moment later ("Keep out full-time roles"), unless you've already started typing your own.
  const typed = useRef(false);
  useEffect(() => {
    let on = true;
    likeAction(it.id).then((l) => { if (on && l?.sure && !typed.current) setRule(`Keep out ${l.text}`); }).catch(() => null);
    return () => { on = false; };
  }, [it.id]);
  return (
    <PopMenu className="tri-dismiss" label="Dismiss" scroll onClose={onClose}>
      <button role="menuitem" onClick={() => onPick("dismiss")}><span><b>Just this one</b><small>Clears it. The call was fine.</small></span></button>
      <div className="tri-rule">
        <button role="menuitem" onClick={() => onPick("not_important", rule)}><span><b>Wrong call</b><small>Clears it, and from now on I&apos;ll follow this:</small></span></button>
        <input value={rule} onChange={(e) => { typed.current = true; setRule(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") onPick("not_important", rule); }} aria-label="Rule" />
      </div>
      <button role="menuitem" onClick={() => onPick("not_mine")}><span><b>Not mine</b><small>Someone else owns this.</small></span></button>
    </PopMenu>
  );
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** A sign-in email: the code to copy or the link to sign in with, first, and whether it still works. */
function SignIn({ it, o }: { it: RowItem; o: OriginalMsg | null }) {
  const [copied, setCopied] = useState(false);
  const exp = o?.otp?.expiresAt ?? it.context?.expires_at ?? null;
  const expired = !!exp && new Date(exp).getTime() < Date.now();
  const code = o?.otp?.code ?? null;
  const link = o?.otp?.link ?? null;
  return (
    <div className={`ip-otp${expired ? " gone" : ""}`}>
      {code ? (
        <button type="button" className="ip-otp-code" onClick={() => { navigator.clipboard?.writeText(code.replace(/[\s-]/g, "")).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => null); }}>
          <em><b>{code}</b><small>The code from {it.counterparty ?? "the email"}</small></em><span>{copied ? "Copied" : "Copy"}</span>
        </button>
      ) : link ? (
        <a className="ip-otp-link" href={link.url} target="_blank" rel="noreferrer noopener"><em><b>{link.label}{it.counterparty ? ` to ${it.counterparty}` : ""}</b><small>The link from the email · goes to {link.host}</small></em><span>Open ↗</span></a>
      ) : o === null ? null : <p className="ip-note">I couldn&apos;t find the link in this email. It&apos;s below.</p>}
      <p className="ip-note">{exp ? (expired ? `This stopped working around ${clock(exp)}. If you still need in, ask ${it.counterparty ?? "them"} for a new one.` : `Works until about ${clock(exp)}.`) : ""}{" "}Only use it if you asked for it.</p>
    </div>
  );
}

/** The email inside the panel, as it was sent (HTML in a sandboxed frame), with earlier messages folded. */
/** The agent's result itself, read in the panel: the page, doc or PR as it is now, so Kevin never has to leave. */
function AgentResultDoc({ dispatchId, url, place, outline }: { dispatchId: string; url: string | null; place: string | null; /** An outline to OK: just the outline, no label or title over it. */ outline?: boolean }) {
  const [r, setR] = useState<AgentResult | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    setR(undefined);
    agentResult(dispatchId).then((x) => { if (on) setR(x); }).catch(() => { if (on) setR(null); });
    return () => { on = false; };
  }, [dispatchId]);
  const label = place === "GitHub" ? "The pull request" : place === "Gmail" ? "The draft" : "What it wrote";
  if (r === undefined) return <PanelSection label={label} rule><p className="ip-note" aria-busy="true">Opening it{place ? ` from ${place}` : ""}…</p></PanelSection>;
  if (!r?.md) {
    return (
      <PanelSection label={label} rule>
        <p className="ip-note">I don&apos;t have a copy of this one yet. The next check-in reads it{place ? ` from ${place}` : ""} and puts it here.{url ? <> Until then, <a href={url} target="_blank" rel="noreferrer">open it{place ? ` in ${place}` : ""} ↗</a></> : null}</p>
      </PanelSection>
    );
  }
  if (outline) return <PanelSection label={null}><article className="ip-doc outline"><Markdown md={r.md} /></article></PanelSection>;
  const at = r.at ? new Date(r.at) : null;
  const stamp = at ? (r.live ? "Live copy" : `Copy from ${at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`) : null;
  return (
    <PanelSection label={label} rule aside={stamp}>
      <article className="ip-doc">
        {r.title ? <h3 className="ip-doc-t">{r.title}</h3> : null}
        <Markdown md={r.md} />
      </article>
    </PanelSection>
  );
}

const fsize = (n: number) => (n > 900_000 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const kindOf = (f: MailAtt) => (/^image\//.test(f.mime) ? "img" : f.mime === "application/pdf" ? "pdf" : "file");

/** A message's files: images as thumbnails, PDFs open in a preview here, anything else downloads. */
function Files({ files }: { files?: MailAtt[] }) {
  const [view, setView] = useState<MailAtt | null>(null);
  if (!files?.length) return null;
  return (
    <>
      <div className="ip-files">
        {files.map((f) => {
          const k = kindOf(f);
          const inner = (
            <>
              {k === "img" ? <img src={f.url} alt="" loading="lazy" /> : <b className={`ip-fi ${k}`}>{k === "pdf" ? "PDF" : (f.name.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "FILE"}</b>}
              <span><em>{f.name}</em><small>{fsize(f.size)} · {k === "file" ? "Download" : "Preview"}</small></span>
            </>
          );
          return k === "file"
            ? <a key={f.url} className="ip-file" href={f.dl} download={f.name}>{inner}</a>
            : <button key={f.url} type="button" className="ip-file" onClick={() => setView(f)}>{inner}</button>;
        })}
      </div>
      {view ? createPortal(
        <div className="ip-view" role="dialog" aria-label={view.name} onClick={() => setView(null)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setView(null); } }}>
          <div className="ip-view-bar" onClick={(e) => e.stopPropagation()}>
            <span>{view.name}</span>
            <a href={view.dl} download={view.name}>Download</a>
            <button type="button" autoFocus aria-label="Close" onClick={() => setView(null)}>✕</button>
          </div>
          <div className="ip-view-in" onClick={(e) => e.stopPropagation()}>
            {kindOf(view) === "img" ? <img src={view.url} alt={view.name} /> : <iframe src={view.url} title={view.name} />}
          </div>
        </div>, document.body) : null}
    </>
  );
}

/** "Mia Chen <mia@x.com>, bob@y.com" → names (for showing) with addresses (for tapping). */
function splitCc(h: string) {
  return (h.match(/(?:"[^"]*"|[^,])+/g) ?? []).map((p) => {
    const email = p.match(/<([^>]+)>/)?.[1]?.trim() ?? (p.trim().match(/^[^\s<>@]+@[^\s<>@]+$/)?.[0] ?? null);
    const name = p.replace(/\s*<[^>]+>\s*$/, "").replace(/"/g, "").trim() || email || "";
    return { name, email };
  }).filter((x) => x.name);
}

/** A message as one line that opens in place to the email as sent: earlier ones in a thread, and in triage the latest too. */
function ThreadRow({ m, latest, cc }: { m: ThreadMsg; latest?: boolean; cc?: { name: string; email: string | null }[] }) {
  const [open, setOpen] = useState(false);
  const d = m.date ? new Date(m.date) : null;
  const day = d ? (Date.now() - d.getTime() < 6 * 86_400_000 ? d.toLocaleDateString("en-US", { weekday: "short" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" })) : "";
  return (
    <div className={`ip-tm${open ? " open" : ""}`}>
      <button type="button" className="ip-tm-h" data-mail={latest || undefined} aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{m.fromAddr ? <PersonName name={m.from} email={m.fromAddr} back="Back to email" /> : m.from}</b>
        <span>{!open ? m.snippet : cc?.length ? <>cc {cc.map((c, i) => <span key={`${c.email}-${i}`}>{i ? ", " : ""}<PersonName name={c.name} email={c.email} back="Back to email" /></span>)}</> : ""}</span>
        {m.files.length && !open ? <i className="ip-tm-f">{m.files.length === 1 ? (kindOf(m.files[0]) === "pdf" ? "PDF" : "1 file") : `${m.files.length} files`}</i> : null}
        <small>{open && d ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : day}</small>
      </button>
      {open ? <div className="ip-tm-in"><EmailFrame html={m.html} text={m.text} /><Files files={m.files} /></div> : null}
    </div>
  );
}

export function PanelEmail({ it, plain = false, folded = false }: { it: RowItem; /** Over a pinned draft: no label or rule, so more of the email shows. */ plain?: boolean; /** Triage: the email starts as one line and opens on a tap or ↵ (Kevin, Dec 23). */ folded?: boolean }) {
  const [o, setO] = useState<OriginalMsg | null | undefined>(undefined);
  const mail = it.source === "gmail";
  useEffect(() => {
    if (!mail) return;
    let on = true;
    setO(undefined);
    original(it.id).then((r) => { if (on) setO(r); }).catch(() => { if (on) setO(null); });
    return () => { on = false; };
  }, [it.id, mail]);
  if (!mail) return null;
  const otp = !!it.context?.otp;
  if (o === undefined) return <><PanelSection label={plain ? null : "The email"} rule={!plain}><p className="ip-note" aria-busy="true">Loading the email…</p></PanelSection></>;
  if (!o) {
    return (
      <>
        {otp ? <SignIn it={it} o={null} /> : null}
        <PanelSection label={plain ? null : "The email"} rule={!plain}>
          <p className="ip-note">I couldn&apos;t open this email here.{it.source_url ? <> <a href={it.source_url} target="_blank" rel="noreferrer">{openLabel(it)} ↗</a></> : null}</p>
        </PanelSection>
      </>
    );
  }
  const date = o.date ? new Date(o.date).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const cc = o.cc ? splitCc(o.cc) : [];
  return (
    <>
    {otp ? <SignIn it={it} o={o} /> : null}
    <PanelSection label={plain ? null : "The email"} rule={!plain}>
      {otp || (o.mine && it.wait) ? null : o.actions.map((a) => (
        <a key={a.url} className="act-link" href={a.url} target="_blank" rel="noreferrer noopener">
          <span><b>{a.label}</b><small>From the email · {a.host}</small></span>
          <i>Open ↗</i>
        </a>
      ))}
      <div className="ip-mail">
        {o.thread?.length ? o.thread.map((m) => <ThreadRow key={m.id} m={m} />)
          : o.earlier ? (
          <div className="ip-mail-earlier">
            <span>{o.earlier.from ?? "Earlier"}{o.earlier.snippet ? ` · "${o.earlier.snippet}"` : ""}</span>
            {it.source_url ? <a href={it.source_url} target="_blank" rel="noreferrer">{o.earlier.count > 1 ? `+${o.earlier.count - 1} earlier` : "Thread"} ↗</a> : null}
          </div>
        ) : null}
        {folded ? <ThreadRow latest m={{ id: "latest", from: o.mine && it.wait ? "You" : o.from, fromAddr: o.mine ? null : o.fromAddr, mine: !!o.mine, date: o.date, snippet: o.text.replace(/\s+/g, " ").trim().slice(0, 160), html: o.html, text: o.text, files: o.files ?? [] }} cc={cc} /> : <div className="ip-mail-in">
          <div className="ip-mail-h"><span><b>{o.mine && it.wait ? "You" : o.fromAddr && !o.mine ? <PersonName name={o.from} email={o.fromAddr} back="Back to email" /> : o.from}</b>{cc.length ? <> · cc {cc.map((c, i) => <span key={`${c.email}-${i}`}>{i ? ", " : ""}<PersonName name={c.name} email={c.email} back="Back to email" /></span>)}</> : null}</span><span>{date}</span></div>
          <EmailFrame html={o.html} text={o.text} />
          <Files files={o.files} />
        </div>}
      </div>
    </PanelSection>
    </>
  );
}

export function Rows({ items: given, asks: givenAsks, focus, triage: startTriage, triageable = true, canWrite = false, canSend = false, brief = false, end, later: laterPrefs, goals, nf, music, keepMounted = false }: { keepMounted?: boolean; /** Triage's music line. Left out: it asks when triage opens. */ music?: Now | null; items: RowItem[]; asks?: Ask[]; goals?: GoalOpt[]; focus?: string; triage?: boolean; triageable?: boolean; canWrite?: boolean; canSend?: boolean; brief?: boolean; end?: React.ReactNode; later?: Partial<LaterDefaults> | null; nf?: (NextFocusInfo & { files?: boolean }) | null }) {
  const [gone, setGone] = useState<Record<string, string>>({});
  const [oneByOne, setTriage] = useState(!!startTriage && given.length > 0);
  // The questions are picked once, so a refresh can't add a fourth. They only show one by one, after what needs you.
  const [asked] = useState<RowItem[]>(() => (givenAsks ?? []).map(askRow));
  // "Bring me these" turns a question into an item right away, before the page knows about it.
  const [brought, setBrought] = useState<RowItem[]>([]);
  const items = [...given, ...brought.filter((b) => !given.some((i) => i.id === b.id)), ...(oneByOne ? asked : [])];
  const [order, setOrder] = useState<string[]>(() => given.filter((i) => !cardChosen(i)).map((i) => i.id));
  // Skipped items Kevin chose to leave: out of this triage run, even when a refresh brings them back.
  const [left, setLeft] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(focus ?? null);
  const [menu, setMenu] = useState<{ id: string; kind: "later" | "dismiss" | "more" | "handoff" | "nf" | "reply" | "when" } | null>(null);
  // One-tap send: a 10-second window to undo, then it goes. The recipient is shown while it counts down.
  const [pend, setPend] = useState<{ id: string; to: string; left: number } | null>(null);
  const pendTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [sendingId, setSendNow] = useState<string | null>(null);
  const [replying, setReplying] = useState<string | null>(null);
  // The pinned draft (Paper Pa23): folded for that item only, popped out one at a time, and what you changed in
  // each one, so stepping to the next item and back doesn't lose it.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [popped, setPopped] = useState<string | null>(null);
  const [writeIn, setWriteIn] = useState<{ id: string; n: number } | null>(null);
  const mailKept = useRef<Record<string, MailSnap>>({});
  const slackKept = useRef<Record<string, string>>({});
  const dockSend = useRef<(() => void) | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<string | null>(null);
  const [delegate, setDelegate] = useState<string | null>(null);
  // Triage hand-offs (Paper "Hand off from triage (Dec 15)"): who to suggest, who to start the person panel with,
  // and what's now with someone else, for the end of triage.
  const [hints, setHints] = useState<Record<string, HandoffHint>>({});
  const [delegateTo, setDelegateTo] = useState<HandoffHint["person"] | null>(null);
  const [handed, setHanded] = useState<{ id: string; who: string; title: string; how: string }[]>([]);
  // Next focus (Paper Pb1U): what's held for the next focus. Marked before this triage come first, then what you mark now.
  const [marks, setMarks] = useState<MarkRow[]>(() => nf?.marked ?? []);
  const [nfLine, setNfLine] = useState<{ id: string; title: string; label: string | null } | null>(null);
  const [nfMenu, setNfMenu] = useState(false);
  const router = useRouter();
  const [, start] = useTransition();
  const defaults = laterDefaults(laterPrefs);

  const act = (it: RowItem, action: string, snooze?: string, lesson?: string, label?: string) => {
    if (isLeaving(it.id)) return;
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: action })));
    // In the panel, acting on an item moves on to the next one (Paper PaZ); the panel closes after the last.
    setOpen((o) => {
      if (o !== it.id) return null;
      const rest = items.filter((i) => !gone[i.id] && i.id !== it.id);
      const at = items.findIndex((i) => i.id === it.id);
      return (rest.find((i) => items.indexOf(i) > at) ?? null)?.id ?? null;
    });
    setMenu(null); setReplying(null);
    const msg = action === "not_important" ? "Got it. I'll follow that from now on."
      : action === "not_mine" ? "Got it. Not yours."
      : action === "dismiss" ? "Cleared"
      : action === "snooze" ? `Back ${label ?? "later"}`
      : action === "waiting" ? "Moved to waiting on them" : "Done";
    const teaches = action === "not_important" || action === "not_mine";
    // Z takes it back: the row returns and the item reopens.
    setUndo(() => {
      setGone((g) => { const n = { ...g }; delete n[it.id]; return n; });
      setToast("Back in your list"); setTimeout(() => setToast(null), 1600);
      start(async () => { await triage(it.id, "reopen"); });
    });
    setToast(msg); setTimeout(() => setToast(null), teaches ? 4000 : 1600);
    start(async () => { await triage(it.id, action, snooze, lesson); if (action === "waiting" || (it.wait && action === "approve_draft")) backAfter(it.id, action === "waiting" ? "waiting" : "sent"); });
  };
  /** Its date moved: on Waiting it stays where it is, anywhere else it leaves until then. */
  const moved = (it: RowItem, day: string, closed: boolean) => {
    setMenu(null); setReplying(null);
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: closed ? "done" : "snooze" })));
    setOpen((o) => {
      if (o !== it.id) return o;
      const at = items.findIndex((i) => i.id === it.id);
      return items.find((i, n) => n > at && !gone[i.id])?.id ?? null;
    });
    setUndo(() => {
      setGone((g) => { const n = { ...g }; delete n[it.id]; return n; });
      setToast("Back in your list"); setTimeout(() => setToast(null), 1600);
      start(async () => { await triage(it.id, "reopen"); });
    });
    setToast(closed ? "Done" : `Back ${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : day}`); setTimeout(() => setToast(null), 2200);
  };
  /** Follow up now: write one from the whole conversation, then open it to edit and send. */
  const [chasing, setChasing] = useState<string | null>(null);
  const followUp = (it: RowItem) => {
    if (chasing) return;
    setMenu(null); setChasing(it.id);
    start(async () => {
      const r = await draftNudge(it.id).catch(() => null);
      setChasing(null);
      if (r?.ok && "text" in r && r.text) setAskText((a) => ({ ...a, [it.id]: r.text as string }));
      else { setToast("Couldn't write one. Here's an empty reply."); setTimeout(() => setToast(null), 2600); }
      delete mailKept.current[it.id]; delete slackKept.current[it.id]; delete mvKept.current[it.id];
      openReply(it);
    });
  };
  const copyDraft = (it: RowItem) => {
    navigator.clipboard.writeText(it.draft_text ?? "").then(() => setToast("Copied. Tap Sent it once it's gone."), () => setToast("Couldn't copy it. Tap the text to open it."));
    setTimeout(() => setToast(null), 3200);
  };
  /** Your answer to a question. The email stays out unless you wanted it; then its card carries on with the usual buttons. */
  const [asking, setAsking] = useState<string | null>(null);
  const answer = (it: RowItem, how: "yes" | "no" | "skip") => {
    const a = it.ask;
    if (!a || asking || isLeaving(it.id)) return;
    const back = () => setGone((g) => { const n = { ...g }; delete n[it.id]; return n; });
    const oops = (error: string) => { setToast(error); setTimeout(() => setToast(null), 3000); };
    if (a.kind === "needs" && how === "yes") {
      setUndo(null);
      setAsking(it.id);
      start(async () => {
        const r = await bringThisAction(a.mail).catch(() => null);
        setAsking(null);
        if (!r?.ok) { oops(r?.error ?? "Couldn't do that. Try again in a minute."); return; }
        setBrought((b) => [...b.filter((x) => x.id !== r.r.id), r.r]);
        setOrder((o) => [r.r.id, ...o.filter((x) => x !== r.r.id)]);
        setGone((g) => { const n: Record<string, string> = { ...g, [it.id]: "brought" }; delete n[r.r.id]; return n; });
        setToast("Got it. I'll bring you emails like this one."); setTimeout(() => setToast(null), 4000);
        await bringMoreAction(a.mail).catch(() => null);
      });
      return;
    }
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: how === "skip" ? "skipped" : "answered" })));
    if (how === "skip") { setUndo(null); start(async () => { await skipAskAction(a.mail); }); return; }
    const yes = how === "yes";
    const sent = a.kind === "read" ? answerReadingAction(a.mail, yes).then((r) => ({ ok: r.ok, lesson: null as string | null })) : keepTheseAction(a.mail).then((r) => ({ ok: r.ok, lesson: r.ok ? r.r.lesson : null }));
    const res = sent.catch(() => ({ ok: false, lesson: null as string | null }));
    res.then((r) => { if (!r.ok) { back(); oops("Couldn't save that. Try again in a minute."); } });
    setUndo(() => { back(); setToast("Back in triage"); setTimeout(() => setToast(null), 1600); res.then((r) => (a.kind === "read" ? undoReadingAction(a.mail, yes) : undoAskAction(a.mail, r.lesson))).catch(() => null); });
    setToast(a.kind === "read" ? (yes ? `Every issue of ${a.from} goes to Reading now.` : `Got it. ${a.from} stays out of Reading.`) : "Got it. I'll keep out emails like this one.");
    setTimeout(() => setToast(null), 4000);
  };
  /** Done with an agent's result, or a reply sent to it: the row folds away and the panel moves on to the next item.
   *  Same as Focus results (Kevin, Dec 11): no grading, reply until it's right, then Done. Z undoes a Done. */
  const agentLeave = (it: RowItem, msg: string, ms = 1800) => {
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "agent" })));
    setOpen((o) => {
      if (o !== it.id) return null;
      const at = items.findIndex((i) => i.id === it.id);
      return items.find((i, n) => n > at && !gone[i.id])?.id ?? null;
    });
    setMenu(null);
    setToast(msg); setTimeout(() => setToast(null), ms);
  };
  /** Handed off from triage: the card moves on. No Undo here, because an email that went out can't come back;
   *  take it back from Waiting on others instead. */
  const handOff = (it: RowItem, who: string, how: string, msg: string) => {
    setHandoff(null); setDelegate(null); setDelegateTo(null); setMenu(null); setReplying(null); setUndo(null);
    setHanded((h) => [...h.filter((x) => x.id !== it.id), { id: it.id, who, title: it.title, how }]);
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "handed" })));
    setToast(msg); setTimeout(() => setToast(null), 3200);
  };
  /** Later ▾ › Read later: it moves to Reading and leaves this list. Undo is on the card that confirms it. */
  const toReading = (it: RowItem) => {
    if (isLeaving(it.id)) return;
    setMenu(null); setReplying(null);
    const back = () => setGone((g) => { const n = { ...g }; delete n[it.id]; return n; });
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "reading" })));
    setOpen((o) => {
      if (o !== it.id) return o;
      const at = items.findIndex((i) => i.id === it.id);
      return items.find((i, n) => n > at && !gone[i.id])?.id ?? null;
    });
    readLater({ loop: it.id }, back);
  };
  /** Next focus (F): held for the next focus, up first. Leaves triage, isn't done. Z or Undo puts it back. */
  const markIt = (it: RowItem) => {
    if (isLeaving(it.id)) return;
    setMenu(null); setReplying(null); setNfMenu(false);
    const row: MarkRow = { id: it.id, title: it.title, source: SRC[it.source ?? ""] ?? null, minutes: it.draft_text ? 5 : /^(slack|missive)$/.test(it.source ?? "") ? 10 : 15 };
    setMarks((m) => [...m.filter((x) => x.id !== it.id), row]);
    setNfLine({ id: it.id, title: it.title, label: nf?.label ?? null });
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "marked" })));
    setUndo(() => unmarkIt(it.id));
    start(async () => {
      const r = await markNextFocusAction(it.id);
      if (r.ok) {
        setNfLine((l) => (l?.id === it.id ? { ...l, label: r.label } : l));
        setMarks((m) => m.map((x) => (x.id === it.id ? { ...x, minutes: r.minutes } : x)));
      } else { setToast("Couldn't hold it. Try again."); setTimeout(() => setToast(null), 2200); }
    });
  };
  const unmarkIt = (id: string) => {
    setGone((g) => { const n = { ...g }; delete n[id]; return n; });
    setMarks((m) => m.filter((x) => x.id !== id));
    setNfLine((l) => (l?.id === id ? null : l)); setNfMenu(false);
    setToast("Back in triage"); setTimeout(() => setToast(null), 1600);
    start(async () => { await unmarkAction(id); });
  };
  const startWithMarks = (id?: string) => {
    setNfMenu(false);
    start(async () => { await startFocusWithMarks(id ?? null); window.location.assign("/"); });
  };
  const agentDone = (it: RowItem) => {
    const d = it.dispatch;
    if (!d || isLeaving(it.id)) return;
    agentLeave(it, "Done");
    setUndo(() => {
      setGone((g) => { const n = { ...g }; delete n[it.id]; return n; });
      setToast("Back in your list"); setTimeout(() => setToast(null), 1600);
      start(async () => { await undoDoneAction(d.id); });
    });
    start(async () => { await finishThreadAction(d.id); });
  };
  const agentReplied = (it: RowItem) => {
    if (isLeaving(it.id)) return;
    const who = AGENT[it.dispatch?.agent ?? ""] ?? "Claude";
    agentLeave(it, it.dispatch?.outline ? "Sent. Claude changes the outline and brings it back." : `Sent to ${who}. The answer comes back in your brief.`, 2600);
    router.refresh();
  };
  // The countdown only counts. Sending happens once, outside any state updater: React can replay an
  // updater while it re-renders, and on Dec 9 that replay sent one reply to Ashutosh 18 times.
  const sentOnce = useRef<Set<string>>(new Set());
  const [askText, setAskText] = useState<Record<string, string>>({});
  const [slackInfo, setSlackInfo] = useState<Record<string, { dm: boolean; channelName: string | null }>>({});
  const [mThreads, setMThreads] = useState<Record<string, MThread | null>>({});
  // Kevin picked one of Claude's choices in triage: that answers it. Let him see "you chose this" for a beat, then move on.
  const chosen = (it: RowItem, label: string) => {
    setTimeout(() => foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "sent" })), { sent: true }), 900);
    setToast(`"${short(label)}" is on its way to Claude`);
    setTimeout(() => setToast(null), 2600);
  };
  const fire = (it: RowItem, to: string, all: boolean) => {
    if (sentOnce.current.has(it.id)) return;
    sentOnce.current.add(it.id);
    setUndo(null);
    start(async () => {
      const s2 = await sendNow(it.id, it.draft_text!, to, all);
      if (s2.ok) {
        foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "sent" })), { sent: true });
        setToast(it.source === "claude" ? `Sending "${short(it.draft_text!)}" to Claude…` : to.includes("@") ? `Sent to ${to}` : `Sent ${to}`);
        if (it.source !== "claude") backAfter(it.id);
      } else { sentOnce.current.delete(it.id); setToast(s2.error ?? "Didn't send"); }
      setTimeout(() => setToast(null), 2600);
    });
  };
  const quickSend = (it: RowItem) => {
    if (!it.draft_text || sentOnce.current.has(it.id)) return;
    start(async () => {
      const r = await prepareSend(it.id);
      if (!r.ok || !r.to) { setToast(r.error ?? "Can't send this one from here"); setTimeout(() => setToast(null), 2600); setReplying(it.id); return; }
      const to = r.to;
      let left = 10;
      setPend({ id: it.id, to, left });
      setUndo(() => { if (pendTimer.current) clearInterval(pendTimer.current); setPend(null); });
      if (pendTimer.current) clearInterval(pendTimer.current);
      pendTimer.current = setInterval(() => {
        left -= 1;
        if (left > 0) { setPend((p) => (p && p.id === it.id ? { ...p, left } : p)); return; }
        if (pendTimer.current) clearInterval(pendTimer.current);
        pendTimer.current = null;
        setPend(null);
        fire(it, to, false);
      }, 1000);
    });
  };
  const undoSend = () => { if (pendTimer.current) clearInterval(pendTimer.current); setPend(null); };
  const toggle = (id: string, kind: "later" | "dismiss" | "more" | "handoff" | "nf" | "reply" | "when") => setMenu((m) => (m?.id === id && m.kind === kind ? null : { id, kind }));

  // Forward from triage (Paper Pb1V). The card moves on right away; the email goes 10 seconds later unless Kevin undoes it.
  // The job lives in a ref and goes out once, outside any state updater (see sentOnce above).
  const [fwding, setFwding] = useState<string | null>(null);
  const [startAll, setStartAll] = useState<boolean | undefined>(undefined);
  const [outgoing, setOutgoing] = useState<{ text: string; left: number } | null>(null);
  const fwdKept = useRef<Record<string, MailSnap>>({});
  const fwdSnap = useRef<(() => MailSnap) | null>(null);
  const mvKept = useRef<Record<string, MissiveKept>>({});
  type Sent = { ok: boolean; error?: string; later?: boolean };
  type Out = { /** Waits for an answer once it goes, so ask when to bring it back. */ waits?: boolean; who: string; text: string; done: string | ((r: Sent) => string); send: () => Promise<Sent>; forget: () => void; reopen: () => void;
    /** What Claude lined up for when it goes: the steps, and learning from the edits. */ plan?: ReturnType<ReturnType<typeof useClaude>["onSend"]>; scheduled?: boolean };
  const job = useRef<(Out & { id: string; timer: ReturnType<typeof setInterval> }) | null>(null);
  const curId = useRef<string | null>(null);
  const [claudeOn, setClaudeOn] = useState<string | null>(null);
  const ai = useClaude(claudeOn);
  const [flowMenu, setFlowMenu] = useState(false);
  const [panelOff, setPanelOff] = useState(false);
  useEffect(() => { try { setPanelOff(localStorage.getItem("bm-claude-panel") === "off"); } catch { /* private window */ } }, []);
  const showPanel = (v: boolean) => { setPanelOff(!v); try { localStorage.setItem("bm-claude-panel", v ? "on" : "off"); } catch { /* private window */ } };
  const askBox = useRef<HTMLTextAreaElement>(null);
  /** What Claude wrote for this one, whether or not it's saved as the draft yet. */
  const planText = (it: RowItem) => { const s = ai.of(it.id); return s?.cur ? s.vers[s.cur]?.text || null : null; };
  const openReply = (it: RowItem, all?: boolean) => {
    const mk = mvKept.current[it.id];
    if (mk && all !== undefined) mvKept.current[it.id] = { ...mk, all };
    setMenu(null); setStartAll(all); setReplying(it.id);
    setFolded((f) => ({ ...f, [it.id]: false }));
    setWriteIn((w) => ({ id: it.id, n: (w?.n ?? 0) + 1 }));
  };
  const closeReply = () => { setReplying(null); setWriteIn(null); setPopped(null); };
  /** Email, Slack and Missive replies sit in the pinned box: there's a draft, or you asked to write one. */
  const pinned = (it: RowItem) =>
    ((it.source === "gmail" && canSend && !it.context?.otp) || it.source === "slack" || (it.source === "missive" && !!mThreads[it.id]?.reply))
    && (((!!it.draft_text || !!planText(it)) && !delivering(it)) || replying === it.id);
  const dockFor = (it: RowItem, extra?: React.ReactNode): Dock => ({
    draft: (!!it.draft_text || !!planText(it)) && !delivering(it),
    folded: !!folded[it.id], onFold: (v) => { setMenu(null); setFolded((f) => ({ ...f, [it.id]: v })); },
    popped: popped === it.id, onPop: (v) => { setMenu(null); setPopped(v ? it.id : null); },
    focus: replying === it.id && writeIn?.id === it.id ? writeIn.n : 0,
    title: it.title, from: (it.counterparty ?? "").replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim() || "The email", line: it.summary ?? it.title,
    side: it.source === "slack" ? <SlackConvo loopId={it.id} onDone={() => act(it, "done")} /> : it.source === "missive" ? <MissiveConvo loopId={it.id} onThread={() => {}} /> : <PanelEmail it={it} plain />,
    extra, sendRef: dockSend,
  });
  const notSent = (it: RowItem, error: string) => { setToast(`"${short(it.title)}" didn't send: ${error.replace(/\.$/, "")}. It's still in your list.`); setTimeout(() => setToast(null), 6000); };
  const openForward = (it: RowItem) => { if (canForward(it, canSend, mThreads[it.id])) { setMenu(null); setReplying(null); setPopped(null); setFwding(it.id); } };
  const closeForward = () => {
    // Keep what was typed, in case it's opened again.
    if (fwding && fwdSnap.current) fwdKept.current[fwding] = fwdSnap.current();
    setFwding(null);
  };
  const goOut = async () => {
    const j = job.current;
    if (!j) return;
    job.current = null;
    clearInterval(j.timer);
    setOutgoing(null);
    const { id } = j;
    const r: Sent = await j.send().catch((e: Error) => ({ ok: false, error: e.message }));
    if (r.ok) {
      j.forget();
      const said = typeof j.done === "string" ? j.done : j.done(r);
      setToast(said);
      if (j.waits && !j.plan?.back) backAfter(id);
      void j.plan?.after(!!j.scheduled).then((more) => {
        if (!more) return;
        setToast(`${said.replace(/\.$/, "")}. ${more}`);
        setTimeout(() => setToast(null), /Didn't/.test(more) ? 9000 : 4000);
      });
    } else {
      // Back in triage with what he wrote, right after the card he's on now.
      setGone((g) => { const n = { ...g }; delete n[id]; return n; });
      setOrder((o) => { const rest = o.filter((x) => x !== id); rest.splice(curId.current ? rest.indexOf(curId.current) + 1 : 0, 0, id); return rest; });
      setToast(`Didn't go to ${j.who}: ${(r.error ?? "something went wrong").replace(/\.$/, "")}. It's back in triage.`);
    }
    setTimeout(() => setToast(null), r.ok ? 2600 : 6000);
  };
  const queueOut = (it: RowItem, o: Out) => {
    if (isLeaving(it.id)) return;
    void goOut(); // one at a time: an earlier one still counting down goes now
    const { text } = o;
    let left = 10;
    setOutgoing({ text, left });
    const timer = setInterval(() => {
      left -= 1;
      if (left > 0) setOutgoing({ text, left }); else void goOut();
    }, 1000);
    job.current = { ...o, plan: o.waits || o.scheduled ? ai.onSend(it.id) : undefined, id: it.id, timer };
    setFwding(null); closeReply(); setMenu(null); setUndo(null);
    foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "sent" })), { sent: true });
  };
  const queueMail = (it: RowItem, q: QueuedMail, from: "reply" | "forward" = "forward") => {
    const kept = from === "reply" ? mailKept : fwdKept;
    kept.current[it.id] = q.snap;
    const fwd = q.snap.mode === "forward";
    queueOut(it, {
      waits: !fwd && !q.at, scheduled: !fwd && !!q.at,
      who: q.who,
      text: `${q.at ? "Scheduling" : fwd ? "Forwarding" : "Sending"} to ${q.who}${q.at ? ` for ${q.label}` : ""}`,
      done: q.at ? `Goes ${q.label} to ${q.who}. ${it.source === "missive" ? "It's scheduled in Missive" : "It's in your Gmail drafts"} until then.` : `${fwd ? "Forwarded" : "Sent"} to ${q.who}`,
      send: () => deliverMail(it.id, q.snap, q.at),
      forget: () => { delete kept.current[it.id]; },
      reopen: () => (from === "reply" ? setReplying(it.id) : setFwding(it.id)),
    });
  };
  const undoOutgoing = () => {
    const j = job.current;
    if (!j) return;
    clearInterval(j.timer); job.current = null;
    setOutgoing(null); setReplying(null); setMenu(null);
    setGone((g) => { const n = { ...g }; delete n[j.id]; return n; });
    setOrder((o) => [j.id, ...o.filter((x) => x !== j.id)]);
    setSkipped((s) => s.filter((x) => x !== j.id));
    j.reopen();
  };
  const goOutRef = useRef(goOut);
  useEffect(() => { goOutRef.current = goOut; });
  // Leaving the page sends it now rather than losing it; closing the tab asks first.
  useEffect(() => () => { void goOutRef.current(); }, []);
  useEffect(() => {
    if (!outgoing) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [outgoing]);
  const outToast = outgoing ? (
    <div className={`toast toast-out${toast ? " up" : ""}`} role="status"><span>{outgoing.text}</span> <span aria-hidden="true">in {outgoing.left}s</span><button type="button" onClick={undoOutgoing}>Undo</button></div>
  ) : null;

  const live = items.filter((i) => !gone[i.id]);
  // Things that arrive while triage is open (the page refreshes itself) join the end of the queue. Before this,
  // they counted in the progress bar but never got a card, so triage said "That's everything." with dashes left.
  const ids = [...order, ...live.filter((i) => !order.includes(i.id) && !left.includes(i.id) && !cardChosen(i)).map((i) => i.id)];
  const all = ids.filter((id) => !left.includes(id)).map((id) => live.find((i) => i.id === id)).filter(Boolean) as RowItem[];
  // Skipped items don't loop back. They wait at the end, and Kevin decides whether to go through them.
  const queue = all.filter((i) => !skipped.includes(i.id));
  const leftOver = all.filter((i) => skipped.includes(i.id));
  const cur = queue[0];
  useEffect(() => { curId.current = cur?.id ?? null; });
  useEffect(() => { setClaudeOn(oneByOne ? cur?.id ?? null : null); setFlowMenu(false); }, [oneByOne, cur?.id]);
  // This card first, then the next one, so it's ready when he gets there.
  const planNow = oneByOne && canWrite && cur && plannable(cur, canSend) ? cur : null;
  const planNext = oneByOne && canWrite ? queue.slice(1).find((i) => plannable(i, canSend)) : undefined;
  const nowReady = !planNow || (!!ai.of(planNow.id) && ai.of(planNow.id)!.status !== "loading");
  useEffect(() => { if (planNow) void ai.load(planNow.id, { draft: planNow.draft_text }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [planNow?.id]);
  useEffect(() => { if (planNext && nowReady) void ai.load(planNext.id, { ahead: true, draft: planNext.draft_text }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [planNext?.id, nowReady]);
  const skip = () => { if (cur?.ask) { answer(cur, "skip"); return; } if (cur) { setSkipped((s) => [...s, cur.id]); setMenu(null); setReplying(null); } };

  const hintKey = oneByOne ? items.filter((i) => !i.ask).map((i) => i.id).join(",") : "";
  useEffect(() => {
    if (!hintKey) return;
    let on = true;
    handoffHintsAction(hintKey.split(",")).then((h) => { if (on) setHints(h ?? {}); }).catch(() => null);
    return () => { on = false; };
  }, [hintKey]);
  const toClaude = (it: RowItem) => { if (canClaude(it)) { setMenu(null); setHandoff(it.id); } };
  const toPerson = (it: RowItem, p?: HandoffHint["person"] | null) => { if (canPerson(it)) { setMenu(null); setDelegateTo(p ?? null); setDelegate(it.id); } };

  useEffect(() => {
    if (!oneByOne) return;
    const onKey = (e: KeyboardEvent) => {
      // The last card is gone, but its answer can still be taken back.
      if (!cur) { if (e.key === "z" && !e.metaKey && !e.ctrlKey && !e.altKey) runUndo(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.defaultPrevented && !isTyping(e.target) && !handoff && !delegate && fwding !== cur.id && pinned(cur)) { e.preventDefault(); dockSend.current?.(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (flowMenu) return; // the workflow menu has the keyboard
      if (document.querySelector(".tri-top .rdm-pop")) return; // picking music
      if (handoff || delegate) return; // a hand-off panel is open over the card; it has its own keys
      if (fwding === cur.id) { if (e.key === "Escape") closeForward(); return; } // writing a forward: no one-key actions
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") { if (e.key === "Escape") { setReplying(null); setMenu(null); } return; }
      if (e.key === "z" && !menu) { e.preventDefault(); runUndo(); return; }
      if (cur.ask) {
        if (e.key === "Escape") setTriage(false);
        else if (e.key === "y") { e.preventDefault(); answer(cur, "yes"); }
        else if (e.key === "n") { e.preventDefault(); answer(cur, "no"); }
        else if (e.key === "s" || e.key === "ArrowRight" || e.key === "j") answer(cur, "skip");
        return;
      }
      if (e.key === "/" && !menu && talkable(cur)) { e.preventDefault(); showPanel(true); setTimeout(() => askBox.current?.focus(), 0); return; }
      if (e.key === "Enter" && !menu && !(tag === "BUTTON" || tag === "A" || (e.target as HTMLElement | null)?.getAttribute?.("role") === "button")) {
        const mail = document.querySelector<HTMLElement>(".tri-card [data-mail]");
        if (mail) { e.preventDefault(); mail.click(); }
        return;
      }
      if (e.key === "Escape") { if (menu) setMenu(null); else setTriage(false); }
      else if (cur.wait && /^[hapflxn]$/.test(e.key)) {
        // Something you're waiting on that came back: a date or nothing, no hand-off.
        if (menu) return;
        e.preventDefault();
        if (e.key === "l") toggle(cur.id, "when"); else if (e.key === "x" || e.key === "n") act(cur, "dismiss");
      }
      else if (e.key === "h") { e.preventDefault(); if (!cur.context?.sched) toggle(cur.id, "handoff"); }
      else if (e.key === "a" && (!menu || menu.kind === "handoff")) { e.preventDefault(); toClaude(cur); }
      else if (e.key === "p" && (!menu || menu.kind === "handoff")) { e.preventDefault(); toPerson(cur, hints[cur.id]?.person); }
      else if (e.key === "w" && menu?.kind === "handoff") act(cur, "waiting");
      else if (e.key === "F" && e.shiftKey && (!menu || menu.kind === "reply") && canForward(cur, canSend, mThreads[cur.id])) { e.preventDefault(); openForward(cur); }
      else if (e.key === "r" && menu?.kind === "reply") { e.preventDefault(); openReply(cur, false); }
      else if (menu) return; // the open menu has focus; its own buttons handle Enter
      else if (e.key === "r") { e.preventDefault(); if (cur.context?.sched) return; if (replying && !pinned(cur)) setReplying(null); else openReply(cur); }
      else if (e.key === "w" && ai.of(cur.id)?.plan && pinned(cur)) { e.preventDefault(); setFlowMenu(true); }
      else if (e.key === "w") act(cur, "waiting");
      else if (e.key === "f") { e.preventDefault(); markIt(cur); }
      else if (e.key === "d" || e.key === "c" || e.key === "e") act(cur, pinned(cur) ? "done" : doneAs(cur));
      else if (e.key === "l") { e.preventDefault(); toggle(cur.id, "later"); }
      else if (e.key === "x" || e.key === "n") { e.preventDefault(); toggle(cur.id, "dismiss"); }
      else if (e.key === "g" || e.key === "o") { const a = document.querySelector<HTMLAnchorElement>(".tri-card .act-link"); if (a) a.click(); }
      else if (e.key === "s" || e.key === "ArrowRight" || e.key === "j") skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Item keys from app/keys.tsx: the panel's item when it's open here, otherwise a selected row of this list.
  useEffect(() => { if (open) selectRow(open); }, [open]);
  useEffect(() => {
    if (oneByOne) return;
    const on = (ev: Event) => {
      const { id, k } = (ev as CustomEvent<ItemKeyDetail>).detail;
      const it = id ? live.find((i) => i.id === id) : open ? live.find((i) => i.id === open) : null;
      if (!it || (!id && !document.body.classList.contains("has-ipanel"))) return;
      ev.preventDefault();
      const show = () => { setOpen(it.id); };
      if (k === "open") { show(); setMenu(null); setReplying(null); }
      else if (k === "done") { if (it.dispatch?.status === "done") agentDone(it); else act(it, pinned(it) ? "done" : doneAs(it)); }
      else if (k === "waiting") act(it, "waiting");
      else if (it.wait && k === "later") { show(); if (it.wait.back) setMenu({ id: it.id, kind: "when" }); }
      else if (it.wait && k === "dismiss") act(it, "dismiss");
      else if (k === "later") { show(); setMenu((m) => (m?.id === it.id && m.kind === "later" ? null : { id: it.id, kind: "later" })); }
      else if (k === "dismiss") { show(); setMenu((m) => (m?.id === it.id && m.kind === "dismiss" ? null : { id: it.id, kind: "dismiss" })); }
      else if (k === "reply") { if (!it.context?.otp && !macOnly(it) && (it.draft_text || replyable(it) || it.source === "missive")) { show(); openReply(it); } }
      else if (k === "source") { if (it.source_url) window.open(it.source_url, "_blank", "noopener,noreferrer"); }
      else if (k === "claude") { if (!it.dispatch && it.source !== "claude" && it.source !== "codex" && !onMac(it)) { setMenu(null); setHandoff(it.id); } }
      else if (k === "send") { if (open !== it.id) return; if (pinned(it)) dockSend.current?.(); else if (primaryFor(it, canSend) === "send") quickSend(it); }
    };
    window.addEventListener("bm-item-key", on);
    return () => window.removeEventListener("bm-item-key", on);
  });

  const panelIt = open ? live.find((i) => i.id === open) ?? null : null;
  if (oneByOne) {
    const doneN = Object.values(gone).filter((g) => g !== "brought").length;
    // Count only what triage will actually show: what's decided plus what's still queued or skipped.
    const total = doneN + all.length;
    const doneKinds = Object.values(gone).filter((g) => g !== "brought");
    const hint = cur ? hints[cur.id] : undefined;
    const fwd = !!cur && fwding === cur.id;
    const mailable = !!cur && canForward(cur, canSend, mThreads[cur.id]);
    // Missive: sendable once the conversation is read and there's an email in it to answer. undefined = still reading.
    const mv = cur?.source === "missive" ? mThreads[cur.id] : null;
    const mvWait = cur?.source === "missive" && mv === undefined && (!!cur.draft_text || replying === cur.id);
    // Three follow-ups and nothing back: the card asks what to do, and the draft waits behind "Read it".
    const stuck = !!cur?.wait?.stuck && replying !== cur.id && !fwd;
    const dock = !!cur && !cur.ask && !stuck && !fwd && pinned(cur) ? dockFor(cur) : null;
    const off = fwd;
    // Paper Pa2C: the item, the reply on its own card, and Claude beside them.
    const st = cur ? ai.of(cur.id) : null;
    const talk = !!cur && canWrite && talkable(cur) && !stuck && !fwd;
    const planned = !!cur && plannable(cur, canSend);
    const waitingFor = talk && planned && !dock && replying !== cur!.id && !cur!.draft_text && (!st || st.status === "loading");
    const split = talk;
    const two = split && (!!dock || waitingFor || mvWait);
    if (dock && talk) {
      dock.still = true; dock.folded = false;
      dock.apply = st?.apply; dock.readRef = ai.read; dock.onEdit = (t) => ai.onEdit(cur!.id, t);
      dock.below = <StepList s={st} onTick={(id) => ai.tick(cur!.id, id)} />;
    }
    const draftNow = cur ? planText(cur) ?? askText[cur.id] ?? cur.draft_text : null;
    const acts = cur ? (
          <div className="tri-acts">
            <div className={`tri-btns${off ? " off" : ""}`} inert={off}>
              {dock || mvWait ? <button onClick={() => act(cur, "done")}>Done</button>
                      : cur.draft_text && canSendIt(cur, canSend)
                      ? <button className={fwd ? "" : "primary"} onClick={() => { setSendNow(cur.id); openReply(cur); }}>{isTool(cur.source) || cur.source === "slack" ? "Post…" : "Send…"}</button>
                      : copyOnly(cur, canSend) ? <><button className={off ? "" : "primary"} onClick={() => copyDraft(cur)}>Copy it</button><button onClick={() => act(cur, "approve_draft")}>Sent it</button></>
                      : <button className={off ? "" : "primary"} onClick={() => act(cur, cur.draft_text ? "approve_draft" : "done")}>{cur.draft_text ? "Sent it" : "Done"}</button>}
              {dock || macOnly(cur) || cur.context?.sched || cur.context?.mac_ask?.kind === "permission" ? null
                : mailable ? <button className={fwd || (menu?.id === cur.id && menu.kind === "reply") ? "on" : ""} aria-haspopup="menu" aria-expanded={menu?.id === cur.id && menu.kind === "reply"} onClick={() => toggle(cur.id, "reply")}>Reply ▾</button>
                : <button onClick={() => (replying === cur.id ? setReplying(null) : openReply(cur))}>Reply</button>}
              {cur.wait ? (
                <>
                  <button data-when className={menu?.id === cur.id && menu.kind === "when" ? "on" : ""} aria-haspopup="menu" aria-expanded={menu?.id === cur.id && menu.kind === "when"} onClick={() => toggle(cur.id, "when")}>Wait longer ▾</button>
                  <button onClick={() => act(cur, "dismiss")}>Let it go</button>
                  {cur.draft_text && !dock && !mvWait ? <button onClick={() => act(cur, "done")}>Done</button> : null}
                </>
              ) : (
                <>
                  <button className="nf-btn" title={`Up first in ${nf?.label ? `your ${nf.label}` : "your next focus"} · F`} onClick={() => markIt(cur)}>Next focus{marks.length ? <b>· {marks.length}</b> : null}</button>
                  <button className={menu?.id === cur.id && menu.kind === "later" ? "on" : ""} aria-haspopup="menu" aria-expanded={menu?.id === cur.id && menu.kind === "later"} onClick={() => toggle(cur.id, "later")}>Later ▾</button>
                  {cur.context?.sched ? null : <button className={menu?.id === cur.id && menu.kind === "handoff" ? "on" : ""} aria-haspopup="menu" aria-expanded={menu?.id === cur.id && menu.kind === "handoff"} onClick={() => toggle(cur.id, "handoff")}>Hand off ▾</button>}
                  <button className={menu?.id === cur.id && menu.kind === "dismiss" ? "on" : ""} aria-haspopup="menu" aria-expanded={menu?.id === cur.id && menu.kind === "dismiss"} onClick={() => toggle(cur.id, "dismiss")}>Dismiss ▾</button>
                </>
              )}
              {queue.length > 1 || leftOver.length ? <button className="tri-skip" onClick={skip}>Skip</button> : null}
            </div>
            {menu?.id === cur.id && menu.kind === "reply" ? <ReplyMenu it={cur} onClose={() => setMenu(null)} onReply={(a) => openReply(cur, a)} onForward={() => openForward(cur)} /> : null}
            {menu?.id === cur.id && menu.kind === "later" ? <LaterMenu defaults={defaults} onRead={cur.source === "gmail" ? () => toReading(cur) : null} onClose={() => setMenu(null)} onPick={(iso, label) => act(cur, "snooze", iso, undefined, label)} /> : null}
            {menu?.id === cur.id && menu.kind === "when" && cur.wait ? <WhenMenu id={cur.id} who={cur.wait.who} never={false} onClose={() => setMenu(null)} onMoved={(day, closed) => moved(cur, day, closed)} /> : null}
            {menu?.id === cur.id && menu.kind === "dismiss" ? <DismissMenu it={cur} onClose={() => setMenu(null)} onPick={(a, lesson) => act(cur, a, undefined, lesson)} /> : null}
            {menu?.id === cur.id && menu.kind === "handoff" ? (
              <HandOffMenu it={cur} hint={hint} onClose={() => setMenu(null)}
                onClaude={canClaude(cur) ? () => toClaude(cur) : null}
                onPerson={canPerson(cur) ? (p) => toPerson(cur, p) : null}
                onWaiting={() => act(cur, "waiting")} />
            ) : null}
          </div>
    ) : null;
    const pos = (id: string) => `From triage · ${doneN + 1 + Math.max(0, queue.findIndex((i) => i.id === id))} of ${total}`;
    return (
      <div className={`triage${split ? " split" : ""}${two ? " two" : ""}${split && panelOff ? " alone" : ""}`} role="dialog" aria-label="Triage">
        <div className="tri-main">
        <div className="tri-head">
          <div className="tri-top">
            <span className="prov">Triage · {cur ? `${doneN + 1} of ${total}` : `${doneN} done${leftOver.length ? ` · ${leftOver.length} skipped` : ""}`}</span>
            <span className="tri-r">{split && panelOff ? <button className="tri-x tc-open" onClick={() => showPanel(true)}>Claude</button> : null}<TriageMusic first={music} /><button className="tri-x" onClick={() => setTriage(false)}>Exit</button></span>
          </div>
          <div className="tri-prog">{Array.from({ length: total }).map((_, i) => <i key={i} className={i < doneN ? (doneKinds[i] === "handed" ? "ring" : doneKinds[i] === "marked" ? "nf" : "on") : ""} />)}</div>
          {nfLine && gone[nfLine.id] ? <MarkedLine title={nfLine.title} label={nfLine.label} open={nfMenu} onChange={() => setNfMenu((v) => !v)} onUndo={() => unmarkIt(nfLine.id)} /> : null}
          {nfLine && nfMenu && gone[nfLine.id] && nf ? (
            <NextFocusMenu options={nf.options} onClose={() => setNfMenu(false)} onStartNow={() => startWithMarks(nfLine.id)}
              onPick={(target) => { setNfMenu(false); start(async () => { const r = await retargetMarkAction(nfLine.id, target); setNfLine((l) => (l ? { ...l, label: r.label } : l)); }); }} />
          ) : null}
        </div>
        {cur?.ask ? <AskCard key={cur.id} a={cur.ask} prov={prov(cur)} busy={asking === cur.id} onAnswer={(how) => answer(cur, how)} />
        : cur?.wait && stuck ? (
          <div className="tri-card" key={`${cur.id}|stuck`}>
            <div className="prov">{prov(cur)}</div>
            <h2>{cur.title}</h2>
            <p>{stuckLine(cur.wait)}</p>
            <div className="cb-stuck">
              <div><span><b>Try another way</b><p>{cur.draft_text ? "I wrote one more note that takes a different angle. It's short." : "I'll write one more note that takes a different angle."}</p></span>
                <button className="primary" disabled={chasing === cur.id} onClick={() => (cur.draft_text ? openReply(cur) : followUp(cur))}>{chasing === cur.id ? "Writing…" : cur.draft_text ? "Read it" : "Write it"}</button></div>
              <div><span><b>Wait longer</b><p>Give it two more weeks. This would come back {cur.wait.longer.day}.</p></span>
                <button onClick={() => act(cur, "snooze", cur.wait!.longer.at, undefined, cur.wait!.longer.day)}>Wait</button></div>
              <div><span><b>Let it go</b><p>It leaves your list. If {cur.wait.who === "them" ? "they ever write" : `${cur.wait.who} ever writes`} back, you&apos;ll see it with the whole thread.</p></span>
                <button onClick={() => act(cur, "dismiss")}>Let it go</button></div>
            </div>
            <div className="tri-btns">
              <button onClick={() => act(cur, "done")}>Done</button>
              {queue.length > 1 || leftOver.length ? <button className="tri-skip" onClick={skip}>Skip</button> : null}
            </div>
          </div>
        ) : cur ? (
          <><div className={`tri-card${dock ? " docked" : ""}${cur.back ? " is-back" : ""}`} key={cur.id}>
            <div className="prov">{prov(cur)}</div>
            <h2>{cur.title}</h2>
            {cur.back ? <p className="tri-back"><b>Back:</b> {cur.back}</p> : null}
            <span className={`when ${cur.wait || cur.urgency === "now" || cur.due ? "now" : ""}`}>{when(cur)}</span>
            {cur.wait ? <p>{cur.wait.stuck ? stuckLine(cur.wait) : [`${quietWords(cur.wait.quietDays)}.`, cur.wait.sentLine, cur.wait.deadline ? cur.wait.why : null].filter(Boolean).join(" ")}</p>
            : cur.context && (cur.context.did || cur.context.needs) ? (
              <dl className="stands">
                {cur.context.did ? <><dt>Did</dt><dd>{cur.context.did}</dd></> : null}
                {cur.context.decided ? <><dt>Decided</dt><dd>{cur.context.decided}</dd></> : null}
                {cur.context.needs ? <><dt>Needs you</dt><dd>{cur.context.needs}</dd></> : null}
                {cur.context.next ? <><dt>Next</dt><dd>{cur.context.next}</dd></> : null}
              </dl>
            ) : (
              <>
                <Quote it={cur} />{cur.summary ? <p className="sum">{cur.summary}</p> : null}
                {cur.context?.sched ? <SchedInline key={cur.id} ctx={cur.context.sched} /> : cur.back ? null : <CallLine label={isUnsorted(cur.why) ? "Not sure" : "Brought to you"} reason={reasonLine(cur.why)} />}
              </>
            )}
            <PanelEmail key={`${cur.id}|mail`} it={cur} plain={!!dock} folded />
            {cur.source === "missive" ? <MissiveConvo loopId={cur.id} folded onThread={(t) => setMThreads((m) => ({ ...m, [cur.id]: t }))} /> : null}
            <Card it={cur} onChosen={(label) => chosen(cur, label)} />
            <MacAsk it={cur} />
            <Linked it={cur} />
            {macOnly(cur) ? <p className="why">On your Mac{cur.context?.cwd ? ` · ${cur.context.cwd.replace(/^\/Users\/[^/]+/, "~")}` : ""}. Answer it there.</p> : null}
            {fwd ? (
              <div className="tri-fwd">
                <MailComposer key={cur.id} loopId={cur.id} forward restore={fwdKept.current[cur.id]} snapRef={fwdSnap} draft={null} canWrite={canWrite} later={laterPrefs}
                  onClose={closeForward} onSent={() => setFwding(null)} onQueue={(q) => queueMail(cur, q)}
                  onReply={cur.source === "missive" ? (all) => { closeForward(); openReply(cur, all); } : undefined}
                  onHandoff={canPerson(cur) ? () => { closeForward(); toPerson(cur); } : undefined} />
              </div>
            ) : mvWait || dock ? null : replying === cur.id ? (
              <Reply key={`${cur.id}|${startAll}`} it={askText[cur.id] ? { ...cur, draft_text: askText[cur.id] } : cur} canWrite={canWrite} canSend={canSend} autoAsk={sendingId === cur.id} startAll={startAll} onClose={() => { setReplying(null); setSendNow(null); }} onFinish={(a) => act(cur, a === "waiting" && cur.wait ? "approve_draft" : a)} />
            ) : cur.draft_text ? (
              <button type="button" className="draft" onClick={() => openReply(cur)}><div className="h">{cur.wait ? "Follow-up" : "Draft"}{where(cur) ? ` · ${where(cur)}` : ""} · tap to edit</div><pre>{cur.draft_text}</pre></button>
            ) : null}
            {cur.wait && cur.draft_text ? <AfterSend w={cur.wait} /> : null}
            {cur.source_url && cur.source !== "gmail" ? <a className="src" href={cur.source_url} target="_blank" rel="noreferrer">{openLabel(cur)} ↗</a> : null}
            {hint && canPerson(cur) && !fwd ? (
              <p className="tri-hint">You handed {fname(hint.person.name)} the last {hint.n === 1 ? "one" : hint.n} from {senderOf(hint.from)} · <button type="button" className="link" onClick={() => toPerson(cur, hint.person)}>Hand to {fname(hint.person.name)}</button></p>
            ) : null}
            {cur.source === "missive" ? <p className="mv-effect">In Missive, Done or Dismiss closes it, or just takes you off if a teammate is on it. Later leaves it as is.</p> : null}
            {dock || split ? null : acts}
            {dock || split ? null : <div className="tri-keys">{fwd ? "⌘↵ forward · Esc close" : cur.wait ? `${hasMail(cur) ? "↵ open email · " : ""}D done · R reply · L wait longer · X let it go · S skip` : cur.context?.sched ? "D done · F next focus · L later · X dismiss · S skip" : <>{hasMail(cur) ? "↵ open email · " : ""}D done · R reply{mailable ? " · ⇧F forward" : ""} · F next focus · L later · H hand off · X dismiss · S skip{cur.source === "gmail" ? " · G open in Gmail" : ""}</>}</div>}
          </div>
          {waitingFor && !dock ? (
            <div className="tri-dock tc-reply" key={`${cur.id}|wait`} aria-busy="true">
              <FlowStrip s={st} c={ai} id={cur.id} open={false} onOpen={() => {}} />
              <div className="tc-skel" aria-hidden="true"><i /><i /><i /><i /></div>
              <p className="tc-skel-n">I&apos;ll write a reply if it needs one. <button type="button" className="link" onClick={() => openReply(cur)}>Write it yourself</button></p>
            </div>
          ) : null}
          {dock ? (
            <div className={`tri-dock${split ? " tc-reply" : ""}`} key={`${cur.id}|dock`}>
              {split ? <FlowStrip s={planned ? st : st?.cur ? st : { ...NO_PLAN }} c={ai} id={cur.id} open={flowMenu} onOpen={setFlowMenu} /> : null}
              {cur.source === "gmail" ? (
                <MailComposer loopId={cur.id} dock={dock} draft={draftNow} start={startAll === undefined ? undefined : startAll ? "all" : "reply"} restore={mailKept.current[cur.id]} canWrite={canWrite} later={laterPrefs}
                  onKeep={(m) => { mailKept.current[cur.id] = m; }} onClose={closeReply} onSent={() => {}} onQueue={(q) => queueMail(cur, q, "reply")} />
              ) : cur.source === "slack" ? (
                <SlackComposer loopId={cur.id} dock={dock} draft={draftNow} kept={slackKept.current[cur.id]} canWrite={canWrite}
                  onKeep={(t) => { slackKept.current[cur.id] = t; }} onClose={closeReply} onSent={() => {}}
                  onQueue={({ send }) => queueOut(cur, {
                    waits: true, who: "Slack", send, text: "Posting in Slack", done: (x) => (x.later ? "Posting it through your Slack connector." : "Posted in Slack"),
                    forget: () => { delete slackKept.current[cur.id]; }, reopen: () => setReplying(cur.id),
                  })} />
              ) : mv ? (
                <MissiveReply loopId={cur.id} dock={dock} t={mv} draft={draftNow} kept={mvKept.current[cur.id]} canWrite={canWrite}
                  start={replying === cur.id ? startAll : undefined} onForward={mailable ? () => openForward(cur) : undefined}
                  onKeep={(k) => { mvKept.current[cur.id] = k; }} onCancel={closeReply} onDone={closeReply}
                  onQueue={({ who, send }) => queueOut(cur, {
                    waits: true, who, send, text: `Sending to ${who}`, done: `Sent to ${who}`,
                    forget: () => { delete mvKept.current[cur.id]; }, reopen: () => setReplying(cur.id),
                  })} />
              ) : null}
              {split ? null : acts}
            </div>
          ) : null}
          {split ? (
            <div className="tc-bar" key="bar">
              {acts}
              <div className="tri-keys">{[dock ? "⌘↵ send" : null, dock && st?.plan ? "W change workflow" : null, "/ ask Claude", hasMail(cur) ? "↵ open email" : null, "D done", dock ? null : "R reply", cur.wait ? "L wait longer" : "L later", "S skip"].filter(Boolean).join(" · ")}</div>
            </div>
          ) : null}
          </>
        ) : leftOver.length ? (
          <div className="tri-card tri-end">
            <h2>{doneN ? `That's the ${doneN} you decided.` : "You skipped everything."}</h2>
            <p>You skipped {leftOver.length}. {leftOver.length === 1 ? "It stays" : "They stay"} in your brief until you get to {leftOver.length === 1 ? "it" : "them"}.</p>
            <ul className="tri-left">
              {leftOver.map((i) => <li key={i.id}><span>{i.title}</span><small>{SRC[i.source ?? ""] ?? ""}</small></li>)}
            </ul>
            <div className="tri-btns">
              <button onClick={() => setSkipped([])}>Go through {leftOver.length === 1 ? "it" : `the ${leftOver.length}`}</button>
              <button onClick={() => { setLeft((l) => [...l, ...skipped]); setOrder((o) => o.filter((id) => !skipped.includes(id))); setSkipped([]); }}>Leave {leftOver.length === 1 ? "it" : "them"}</button>
            </div>
          </div>
        ) : (
          <div className="tri-card tri-end">
            <h2>That&apos;s everything.</h2>
            {handed.length ? (
              <>
                <p>You went through {doneN}. {handed.length === 1 ? "One is" : `${handed.length === 2 ? "Two" : handed.length} are`} with someone else now:</p>
                <ul className="tri-left tri-handed">
                  {handed.map((h) => <li key={h.id}><b>{h.who}</b><span>{h.title}</span><small>{h.how}</small></li>)}
                </ul>
                <p className="why">{handed.length === 1 ? "It comes" : "They come"} back in your brief when {handed.length === 1 ? "it moves" : "they move"}, or if {handed.length === 1 ? "it goes" : "they go"} quiet.</p>
              </>
            ) : <p>You went through {doneN}. Every call taught me something.</p>}
            {marks.length ? (
              <MarkedEnd rows={marks} label={nf?.label ?? null} minutes={nf?.minutes ?? null} files={nf?.files}
                onRemove={(id) => unmarkIt(id)}
                onReorder={(ids) => { setMarks((m) => ids.map((id) => m.find((x) => x.id === id)!).filter(Boolean)); start(async () => { await reorderMarksAction(ids); }); }}
                onStart={() => startWithMarks(marks[0]?.id)} onDone={() => { window.location.assign("/"); }} />
            ) : null}
            {marks.length ? null : end ?? <button className="primary" onClick={() => setTriage(false)}>Back to your brief</button>}
            {end && !marks.length ? <button className="fp-link" onClick={() => setTriage(false)}>Back to the list</button> : null}
          </div>
        )}
        </div>
        {talk ? <ClaudePanel key={cur!.id} id={cur!.id} title={cur!.title} s={st} c={ai} hasReply={!!dock} marks={cur!.source === "gmail"} plans={planned} boxRef={askBox}
          onClose={() => showPanel(false)} onRetry={() => void ai.load(cur!.id, { draft: cur!.draft_text, redo: true })} /> : null}
        {handoff ? createPortal(<HandoffPanel loopId={handoff} from={pos(handoff)} backLabel="Back to triage" onClose={() => setHandoff(null)}
          onStarted={(m) => { const it = items.find((i) => i.id === handoff); if (it) handOff(it, "Claude", "started", m); }} />, document.body) : null}
        {delegate ? createPortal(<DelegatePanel loopId={delegate} person={delegateTo} from={pos(delegate)} backLabel="Back to triage" onClose={() => { setDelegate(null); setDelegateTo(null); }}
          onSent={(to) => { const it = items.find((i) => i.id === delegate); if (it) handOff(it, fname(to), `sent ${clock(new Date().toISOString())}`, `Sent to ${fname(to)}. It's in Waiting on others.`); }} />, document.body) : null}
      {outToast}
      {toast ? <div className="toast" role="status">{toast}
        {/follow that|Not yours|keep out emails|Reading/.test(toast) ? <button type="button" className="toast-a" onClick={() => runUndo()}>Undo</button> : null}
        {/like this one/.test(toast) && !/keep out/.test(toast) ? <a className="toast-a" href="/learn">See what I learned</a> : null}</div> : null}
      </div>
    );
  }

  // The item panel (Paper PaZ): rows stay one line; the open one shows here, docked right on desktop.
  const pIdx = panelIt ? live.indexOf(panelIt) : -1;
  const closePanel = () => { setOpen(null); setMenu(null); closeReply(); };
  const pPrev = pIdx > 0 ? () => { setOpen(live[pIdx - 1].id); setMenu(null); closeReply(); } : undefined;
  const pNext = pIdx >= 0 && pIdx < live.length - 1 ? () => { setOpen(live[pIdx + 1].id); setMenu(null); closeReply(); } : undefined;
  const renderPanel = (it: RowItem) => {
    const prim = primaryFor(it, canSend);
    const facts: [string, React.ReactNode, boolean?][] = [
      ["You did", it.context?.did], ["Decided", it.context?.decided], ["Needs you", it.context?.needs, true], ["Then", it.context?.next],
    ];
    const hasFacts = !!(it.context?.did || it.context?.needs);
    const otp = !!it.context?.otp;
    const docked = pinned(it);
    const sent = (msg: string, waits = true) => {
      sentOnce.current.add(it.id);
      if (waits) backAfter(it.id);
      foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "sent" })), { sent: true });
      setOpen((o) => {
        if (o !== it.id) return o;
        const at = items.findIndex((i) => i.id === it.id);
        return items.find((i, n) => n > at && !gone[i.id])?.id ?? null;
      });
      closeReply();
      delete slackKept.current[it.id]; delete mvKept.current[it.id];
      setToast(msg); setTimeout(() => setToast(null), 2600);
    };
    const w = it.wait;
    const lede = w?.stuck ? stuckLine(w) : w && !w.deadline ? [w.sentLine, "Nothing back yet."].filter(Boolean).join(" ") : w ? null : otp ? null : it.why && it.summary && !hasFacts ? it.summary : (it.why ?? it.summary);
    const eyebrow = w ? (w.back ? `Back today · ${quietWords(w.quietDays)}` : `Waiting on ${w.who}`) : [it.kind === "waiting" || it.kind === "they_owe" ? "Waiting" : "Needs you", when(it), SRC[it.source ?? ""]].filter(Boolean).join(" · ");
    const moreOpen = menu?.id === it.id && (menu.kind === "more" || menu.kind === "dismiss");
    const made = it.dispatch?.status === "done" ? it.dispatch : null;
    const working = it.dispatch?.plan && (it.dispatch.status === "queued" || it.dispatch.status === "running") ? it.dispatch : null;
    const laterPop = (
            <span className="ip-pop">
              <button type="button" className={`ghost${menu?.id === it.id && menu.kind === "later" ? " on" : ""}`} aria-haspopup="menu" aria-expanded={menu?.id === it.id && menu.kind === "later"} onClick={() => toggle(it.id, "later")}>Later ▾</button>
              {menu?.id === it.id && menu.kind === "later" ? <LaterMenu defaults={defaults} onRead={it.source === "gmail" ? () => toReading(it) : null} onClose={() => setMenu(null)} onPick={(iso, label) => act(it, "snooze", iso, undefined, label)} /> : null}
            </span>
    );
    const waitPop = w ? (
            <span className="ip-pop">
              <button type="button" data-when className={`ghost${menu?.id === it.id && menu.kind === "when" ? " on" : ""}`} aria-haspopup="menu" aria-expanded={menu?.id === it.id && menu.kind === "when"} onClick={() => toggle(it.id, "when")}>{docked ? "Wait ▾" : "Wait longer ▾"}</button>
              {menu?.id === it.id && menu.kind === "when" ? <WhenMenu id={it.id} who={w.who} never={false} onClose={() => setMenu(null)} onMoved={(day, closed) => moved(it, day, closed)} /> : null}
            </span>
    ) : null;
    const morePop = (
            <span className="ip-pop">
              <button type="button" className={`ghost more-btn${moreOpen ? " on" : ""}`} aria-label="More" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => toggle(it.id, "more")}>···</button>
              {menu?.id === it.id && menu.kind === "more" ? (
                <PopMenu className="more-pop" label="More" onClose={() => setMenu(null)}>
                  {it.kind !== "they_owe" ? <button role="menuitem" onClick={() => act(it, "waiting")}><span>Waiting on them</span></button> : null}
                  {it.wait ? (docked || it.source === "missive" ? <button role="menuitem" onClick={() => act(it, "dismiss")}><span>Let it go</span></button> : null)
                    : <button role="menuitem" onClick={() => toggle(it.id, "dismiss")}><span>Dismiss…</span></button>}
                  {!it.dispatch && it.source !== "claude" && it.source !== "codex" && it.source !== "claude_task" && !onMac(it) ? (
                    <button role="menuitem" onClick={() => { setMenu(null); setHandoff(it.id); }}><span>Hand to Claude Code…</span></button>
                  ) : null}
                  {it.kind !== "they_owe" && it.source !== "claude" && it.source !== "codex" ? (
                    <button role="menuitem" onClick={() => { setMenu(null); setDelegate(it.id); }}><span>Hand to a person…</span></button>
                  ) : null}
                  {it.source_url ? <a role="menuitem" className="pop-a" href={it.source_url} target="_blank" rel="noreferrer">{openLabel(it)} ↗</a> : null}
                </PopMenu>
              ) : null}
              {menu?.id === it.id && menu.kind === "dismiss" ? <DismissMenu it={it} onClose={() => setMenu(null)} onPick={(a, lesson) => act(it, a, undefined, lesson)} /> : null}
            </span>
    );
    const extra = <><button type="button" onClick={() => act(it, "done")}>Done</button>{w ? (w.back ? waitPop : null) : laterPop}{morePop}</>;
    if (it.context?.sched) {
      return (
        <SchedPanel key={it.id} ctx={it.context.sched} title={it.title} summary={it.summary} nav={{ pos: pIdx + 1, total: live.length, prev: pPrev, next: pNext }} later={laterPop}
          onClose={closePanel} onDone={() => act(it, "done")}
          onHush={() => { foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "hushed" }))); closePanel(); setToast("OK. I'll stay quiet about it until it works again."); setTimeout(() => setToast(null), 2600); }} />
      );
    }
    if (made) {
      const who = AGENT[made.agent] ?? "An agent";
      const place = resultPlace(made.result_url);
      return (
        <ItemPanel
          onClose={closePanel}
          label={it.title}
          eyebrow={made.outline ? "Claude stopped at the outline" : [`${who} did this${made.started_by === "brief_me" ? " on its own" : ""}`, place].filter(Boolean).join(" · ")}
          title={it.title}
          lede={made.outline?.line ?? made.result ?? it.summary}
          nav={{ pos: pIdx + 1, total: live.length, prev: pPrev, next: pNext }}
          openHref={made.result_url ?? it.source_url}
          openLabel={place ? `Open in ${place}` : "Open"}
          footer={(
            <AgentReply key={made.id} dispatchId={made.id} who={who} canReply={!!made.plan} outline={!!made.outline} onSent={() => agentReplied(it)}>
              {made.outline ? <OutlineOk dispatchId={made.id} onOk={(m) => { if (!isLeaving(it.id)) agentLeave(it, m, 3200); router.refresh(); }} /> : <button type="button" onClick={() => agentDone(it)}>✓ Done</button>}
              <span className="ip-pop">
                <button type="button" className={`ghost${menu?.id === it.id && menu.kind === "later" ? " on" : ""}`} aria-haspopup="menu" aria-expanded={menu?.id === it.id && menu.kind === "later"} onClick={() => toggle(it.id, "later")}>Later ▾</button>
                {menu?.id === it.id && menu.kind === "later" ? <LaterMenu defaults={defaults} onRead={it.source === "gmail" ? () => toReading(it) : null} onClose={() => setMenu(null)} onPick={(iso, label) => act(it, "snooze", iso, undefined, label)} /> : null}
              </span>
            </AgentReply>
          )}
        >
          {made.outline ? null : <PanelFacts rows={[["Your part", made.user_part, true]]} />}
          <AgentResultDoc dispatchId={made.id} url={made.result_url} place={place} outline={!!made.outline} />
          {made.plan?.steps.length && !made.outline ? (
            <PanelSection label="What it did" rule>
              <ul className="agent-steps">{made.plan.steps.map((s, i) => <li key={i} className={made.steps_done == null || i < made.steps_done ? "ok" : ""}>{s}</li>)}</ul>
            </PanelSection>
          ) : null}
          <Linked it={it} />
        </ItemPanel>
      );
    }
    return (
      <ItemPanel
        onClose={closePanel}
        label={it.title}
        eyebrow={working ? [`${AGENT[working.agent] ?? "An agent"} is on it`, it.due ? `Due ${it.due}` : null].filter(Boolean).join(" · ") : eyebrow}
        tone={working ? undefined : w ? (w.back ? "now" : undefined) : it.urgency === "now" || it.due ? "now" : undefined}
        title={w && !w.back ? w.what : it.title}
        lede={lede}
        nav={{ pos: pIdx + 1, total: live.length, prev: pPrev, next: pNext }}
        openHref={it.source_url}
        openLabel={openLabel(it)}
        footer={it.source === "missive" ? (
          <MissiveFoot key={it.id} loopId={it.id} t={mThreads[it.id] ?? null} draft={askText[it.id] ?? it.draft_text} dock={dockFor(it)} kept={mvKept.current[it.id]} canWrite={canWrite}
            onKeep={(k) => { mvKept.current[it.id] = k; }} onDone={sent} onFailed={(e) => notSent(it, e)}>{w ? (w.back ? waitPop : null) : laterPop}{morePop}</MissiveFoot>
        ) : docked && it.source === "slack" ? (
          <SlackComposer key={`${it.id}|${askText[it.id] ?? ""}`} loopId={it.id} dock={dockFor(it, extra)} draft={askText[it.id] ?? it.draft_text} kept={slackKept.current[it.id]} dm={slackInfo[it.id]?.dm ?? false} channelName={slackInfo[it.id]?.channelName ?? null} canWrite={canWrite}
            onKeep={(t) => { slackKept.current[it.id] = t; }} onClose={closeReply} onSent={sent} onFailed={(e) => notSent(it, e)} />
        ) : docked ? (
          <MailComposer
            key={it.id} loopId={it.id} dock={dockFor(it, extra)} draft={askText[it.id] ?? it.draft_text} restore={mailKept.current[it.id]} canWrite={canWrite} later={laterPrefs}
            onKeep={(m) => { mailKept.current[it.id] = m; }} onFailed={(e) => notSent(it, e)}
            onClose={closeReply}
            onSent={(msg, undo) => {
              sentOnce.current.add(it.id);
              if (!undo && !msg.startsWith("Forwarded")) backAfter(it.id);
              foldAway(it.id, () => setGone((g) => ({ ...g, [it.id]: "sent" })), { sent: true });
              setOpen((o) => {
                if (o !== it.id) return o;
                const at = items.findIndex((i) => i.id === it.id);
                return items.find((i, n) => n > at && !gone[i.id])?.id ?? null;
              });
              closeReply();
              delete mailKept.current[it.id];
              setUndo(undo ? () => {
                setGone((g) => { const n = { ...g }; delete n[it.id]; return n; });
                sentOnce.current.delete(it.id);
                setToast("Not scheduled. It's still in your Gmail drafts."); setTimeout(() => setToast(null), 2600);
                start(async () => { await undo(); router.refresh(); });
              } : null);
              setToast(undo ? `${msg} Z to undo.` : msg); setTimeout(() => setToast(null), undo ? 5000 : 2600);
            }}
          />
        ) : replying === it.id ? null : w ? (
          <>
            {prim === "send" ? <button type="button" className="primary" onClick={() => quickSend(it)} disabled={pend?.id === it.id}>{sendLabel(it)}</button>
              : copyOnly(it, canSend) ? <><button type="button" className="primary" onClick={() => copyDraft(it)}>Copy it</button><button type="button" onClick={() => act(it, "approve_draft")}>Sent it</button></>
              : it.counterparty ? <button type="button" disabled={chasing === it.id} onClick={() => followUp(it)}>{chasing === it.id ? "Writing…" : "Follow up now"}</button> : null}
            {prim === "send" ? <button type="button" className="ghost" onClick={() => openReply(it)}>Edit</button> : null}
            {w.back ? waitPop : w.deadline ? <button type="button" className="ghost" onClick={() => start(async () => { await moveBackAction(it.id, { deadline: null }); router.refresh(); })}>No deadline</button> : null}
            <button type="button" className="ghost" onClick={() => act(it, "dismiss")}>Let it go</button>
            <button type="button" className="ghost" onClick={() => act(it, "done")}>Done</button>
            {morePop}
            <span className="sp" />
            {pend?.id === it.id ? <span className="hint" role="status">Sending in {pend.left}s · <button type="button" className="link" onClick={undoSend}>Undo</button></span> : null}
          </>
        ) : (
          <>
            {prim === "send" ? <button type="button" className="primary" onClick={() => quickSend(it)} disabled={pend?.id === it.id}>{sendLabel(it)}</button>
              : prim === "mac" ? null
              : <button type="button" className="primary" onClick={() => act(it, it.draft_text ? "approve_draft" : "done")}>{it.draft_text ? "Sent it" : "Done"}</button>}
            {prim === "send" ? <button type="button" onClick={() => act(it, "done")}>Done</button> : null}
            {!otp && !macOnly(it) && it.context?.mac_ask?.kind !== "permission" && (it.draft_text || replyable(it)) ? <button type="button" className="ghost" onClick={() => openReply(it)}>{it.draft_text ? "Edit" : "Reply"}</button> : null}
            {laterPop}
            {morePop}
            <span className="sp" />
            {pend?.id === it.id ? <span className="hint" role="status">Sending in {pend.left}s · <button type="button" className="link" onClick={undoSend}>Undo</button></span>
              : prim === "send" && it.source === "gmail" ? <span className="hint">10s to undo</span> : null}
          </>
        )}
      >
        <BackNow it={it} />
        {working ? <AgentWork it={it} onOpen={() => setHandoff(it.id)} onDone={(m) => { setToast(m); setTimeout(() => setToast(null), 1800); }} /> : null}
        {working?.plan?.steps.length ? (
          <PanelSection label="What it will do" rule>
            <ul className="agent-steps">{working.plan.steps.map((s, i) => <li key={i} className={working.steps_done != null && i < working.steps_done ? "ok" : ""}>{s}</li>)}</ul>
          </PanelSection>
        ) : null}
        {w && !w.back ? <ComesBack key={it.id} id={it.id} wait={w} onClosed={() => moved(it, "", true)} /> : null}
        {w?.back && it.draft_text ? <AfterSend w={w} /> : null}
        {w ? null : hasFacts ? <PanelFacts rows={facts} /> : (otp || (it.why && it.summary) ? null : <Quote it={it} />)}
        <Card it={it} />
        <MacAsk it={it} />
        {macOnly(it) ? <p className="ip-note">On your Mac{it.context?.cwd ? ` · ${it.context.cwd.replace(/^\/Users\/[^/]+/, "~")}` : ""}. Answer it there.</p> : null}
        {chipFor(it) && !it.draft_text ? <p className="ip-note" data-delivering={delivering(it) || undefined}>{chipFor(it)}</p> : null}
        <PanelEmail it={it} plain={docked} />
        {it.source === "missive" ? <MissiveConvo key={it.id} loopId={it.id} onThread={(t) => setMThreads((m) => ({ ...m, [it.id]: t }))} /> : null}
        {it.source === "slack" ? <SlackConvo key={`${it.id}|${it.context?.live_reply?.at ?? ""}`} loopId={it.id} since={justReplied(it) ? it.context?.slack_ts : undefined} onDone={() => act(it, "done")} onInfo={(i) => setSlackInfo((s) => ({ ...s, [it.id]: i }))} /> : null}
        {it.context?.move ? <MoveCard key={`${it.id}|move`} loopId={it.id} move={it.context.move} slack={it.source === "slack"} onAsk={it.source === "slack" ? (text) => { delete slackKept.current[it.id]; setAskText((a) => ({ ...a, [it.id]: text })); openReply(it); } : undefined} /> : null}
        {docked || (it.source === "missive" && (mThreads[it.id] === undefined || mThreads[it.id]?.reply)) ? null : replying === it.id ? (
          <Reply it={askText[it.id] ? { ...it, draft_text: askText[it.id] } : it} canWrite={canWrite} canSend={canSend} autoAsk={sendingId === it.id} onClose={() => { setReplying(null); setSendNow(null); }} onFinish={(a) => act(it, a === "waiting" && it.wait ? "approve_draft" : a)} />
        ) : it.draft_text ? (
          <PanelSection label={w ? "Follow-up" : "My draft"} aside={where(it) ?? undefined}>
            <button type="button" className="draft" onClick={() => openReply(it)}><pre>{it.draft_text}</pre></button>
            <p className="ip-note">Tap to edit</p>
          </PanelSection>
        ) : null}
        <Linked it={it} />
      </ItemPanel>
    );
  };

  if (!live.length) {
    // Triage keeps this mounted when the page refreshes to an empty queue, so the end card stays. Nothing to say here.
    if (keepMounted && !items.length) return null;
    return <p className="sub" style={{ marginTop: 8 }}>{items.length ? `All clear. ${Object.keys(gone).length} done.` : "Nothing needs you. Go do something else."}</p>;
  }

  return (
    <>
    {triageable && live.length > 1 ? <button className="tri-go" onClick={() => setTriage(true)}>Triage one by one →</button> : null}
    <ul className="rows needs">
      {live.map((it) => {
        const isOpen = open === it.id;
        return (
          <li key={it.id} data-row={it.id} data-kr={it.id} className={`need ${brief ? "lite" : ""} ${isOpen ? "sel" : ""}`}>
            <button className="cbx" aria-label={`Mark "${it.title}" done`} title="Mark done" onClick={() => act(it, doneAs(it))} />
            <div className="body">
              <button className="head" data-k="open" onClick={() => { setOpen(isOpen ? null : it.id); setMenu(null); setReplying(null); }} aria-haspopup="dialog" aria-expanded={isOpen}>
                <span className="t">{it.badge === "new" || it.badge === "updated" ? <em className={`badge ${it.badge}`}>{it.badge === "new" ? "New" : "Updated"}</em> : null}{it.title}</span>
                {justReplied(it) ? <span className="when live">replied {justReplied(it)}</span> : <span className={`when ${it.wait ? "now" : it.urgency === "now" || it.due ? "now" : ""}`}>{when(it)}</span>}
              </button>
              {brief && aheadTag(it) ? <p className={`ahead-tag ${it.context?.ahead}`}>{aheadTag(it)}</p> : null}
              {brief && it.change ? <p className="chg">{it.change}</p> : null}
              <BackNow it={it} />
              <AgentWork it={it} onOpen={() => setHandoff(it.id)} onRead={() => { setOpen(it.id); setMenu(null); setReplying(null); }} onDone={(m) => { setToast(m); setTimeout(() => setToast(null), 1800); if (it.dispatch?.status === "done") setGone((g) => ({ ...g, [it.id]: "agent" })); }} />
              {it.wait?.back ? <p className="peek">{backLine(it.wait, !!it.draft_text)}</p> : brief && !it.dispatch?.brief && (it.summary || it.why) ? <p className="peek">{it.summary || it.why}</p> : null}
              {brief && it.context?.sched?.kind === "read" ? (
                <div className="agentw"><div className="btns"><button type="button" className="primary" onClick={() => { setOpen(it.id); setMenu(null); setReplying(null); }}>Read it</button>{it.context.mins ? <span className="bt-mins">About {it.context.mins} {it.context.mins === 1 ? "minute" : "minutes"}</span> : null}</div></div>
              ) : null}
              {brief ? <Chips it={it} goals={goals} /> : <div className="prov">{prov(it)}</div>}
              {chipFor(it) ? <span className="chip" data-delivering={delivering(it) || undefined}>{chipFor(it)}</span> : null}
              {pend?.id === it.id ? <p className="pend" role="status">Sending {it.source === "claude" ? `"${short(it.draft_text ?? "")}" to Claude` : pend.to.includes("@") ? `to ${pend.to}` : pend.to} in {pend.left}s · <button type="button" className="link" onClick={undoSend}>Undo</button></p> : null}
            </div>
          </li>
        );
      })}
      {outToast}
      {toast ? <div className="toast" role="status">{toast}{/follow that|Not yours|like this one/.test(toast) ? <a className="toast-a" href="/learn">See what I learned</a> : null}</div> : null}
    </ul>
    {panelIt && !delegate ? renderPanel(panelIt) : null}
    {handoff ? createPortal(<HandoffPanel loopId={handoff} onClose={() => setHandoff(null)} onStarted={(m) => { setToast(m); setTimeout(() => setToast(null), 3200); router.refresh(); }} />, document.body) : null}
        {delegate ? createPortal(<DelegatePanel loopId={delegate} onClose={() => setDelegate(null)} />, document.body) : null}
    </>
  );
}

/** "Did I get it right?" from the original artboard 04: one tap per call. */
export function Calls({ calls }: { calls: RowCall[] }) {
  const [done, setDone] = useState<Record<string, true>>({});
  const [, start] = useTransition();
  const live = calls.filter((c) => !done[c.id]);
  if (!live.length) return null;
  return (
    <>
      <div className="label">Did I get it right?</div>
      {live.map((c) => (
        <div className="call" key={c.id}>
          <div className="prov">{c.type === "notified" ? "Interrupted you" : c.type === "draft" ? "Drafted" : "Would have interrupted"} · {c.when}</div>
          <div className="t">{c.summary}</div>
          {c.reason ? <p className="why">{c.reason}</p> : null}
          <div className="btns">
            <button onClick={() => { setDone((d) => ({ ...d, [c.id]: true })); start(async () => { await grade(c.id, "right"); }); }}>Right call</button>
            <button onClick={() => { setDone((d) => ({ ...d, [c.id]: true })); start(async () => { await grade(c.id, "wrong"); }); }}>{c.type === "draft" ? "Not my voice" : "Didn't need me"}</button>
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Footer for an agent's result in the brief's panel, the same as Focus results (TaskResultPanel, Paper Pa1C E):
 * a reply box with a few suggested replies, then the quiet buttons (Done, Later). A reply starts the next round
 * on the same hand-off right away; the answer comes back in the brief.
 */
function AgentReply({ dispatchId, who, canReply, outline, onSent, children }: { dispatchId: string; who: string; canReply: boolean; /** Replying to an outline asks for a change to it. */ outline?: boolean; onSent: () => void; children: React.ReactNode }) {
  const [text, setText] = useState("");
  const [ideas, setIdeas] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (!canReply) return;
    let on = true;
    replyIdeasAction(dispatchId).then((x) => { if (on) setIdeas(x); }).catch(() => {});
    return () => { on = false; };
  }, [dispatchId, canReply]);
  const send = (words: string) => {
    if (!words.trim() || busy) return;
    setErr(null);
    start(async () => {
      const r = await replyToClaudeAction(dispatchId, words);
      if (!r.ok) { setErr(r.error); return; }
      setText(""); onSent();
    });
  };
  return (
    <div className="th-foot-col">
      {canReply ? (
        <form className="th-reply" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          {ideas.length && !text ? (
            <div className="th-ideas">{ideas.map((x) => <button key={x} type="button" disabled={busy} onClick={() => send(x)}>{x}</button>)}</div>
          ) : null}
          <div className="th-box">
            <textarea rows={1} value={text} placeholder={outline ? "Tell Claude what to change…" : `Reply to ${who}…`} aria-label={`Reply to ${who}`} disabled={busy}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
            <button type="submit" aria-label={`Send to ${who}`} disabled={busy || !text.trim()}>↑</button>
          </div>
          {err ? <p className="ip-note th-err">{err}</p> : null}
        </form>
      ) : null}
      <div className="th-verdicts">{children}</div>
    </div>
  );
}
