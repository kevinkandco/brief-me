"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { chooseWork, setMode } from "./actions";
import { HandOffMenu, TaskHandLine } from "./taskhand";
import type { TaskHand } from "@/lib/taskhand";
import { BlockList, HandLink, TakeBack, blockRows, claudeState, type BlockRow, type BlockT } from "./focusblock";
import { ListPeek, PickedChips } from "./listpeek";
import { ClaudeInPlace } from "./claudenow";
import { FocusContext } from "./focusctx";
import type { ClaudeNow } from "@/lib/claudeline";
import type { ModeReading } from "@/lib/reading";
import { ForGoal, GoalIdeas } from "./focusgoal";
import { GoalMark } from "./goaltag";
import type { GoalTagT, IdeaRow } from "@/lib/goalline";

export type PickT = { key: string; title: string; why: string | null; source: string | null; url: string | null; minutes?: number | null; rank?: number | null; own?: boolean; /** Marked for this focus in triage (Paper Pb1U): it leads, and isn't one of your picks. */ marked?: boolean; /** The goal it moves (lib/goalweek tagsFor). */ goal?: GoalTagT | null };
export type WorkingT = { title: string; key?: string | null; source?: string | null; url?: string | null; none?: boolean; own?: boolean; done?: string[]; at?: string; goalTag?: GoalTagT | null } | null;
/** Goals in Focus: the ones to choose from, tags for tasks you typed, and what you kept for each. */
export type FocusGoals = { all: (GoalTagT & { thisWeek: string | null; draft: string | null })[]; owns: Record<string, GoalTagT | null>; ideas: IdeaRow[] };

export const Hidden = ({ p }: { p: PickT }) => (
  <>
    <input type="hidden" name="title" value={p.title} />
    <input type="hidden" name="key" value={p.key} />
    <input type="hidden" name="source" value={p.source ?? ""} />
    <input type="hidden" name="url" value={p.url ?? ""} />
    {p.own ? <input type="hidden" name="own" value="1" /> : null}
  </>
);

const Arrow = ({ dir }: { dir: "l" | "r" }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d={dir === "l" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** The last task you checked off in this focus session, and whether its task tool has it yet. */
export type CheckedT = { title: string; source: string; id: string | null; at: string; state: "pending" | "written" | "failed" | "local" };

export type RestT = { rest: PickT[]; more: number; source: string | null };

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/**
 * Focus: one task at a time, big, with quiet arrows outside it to flip through your picks and the rest of
 * today's list. No start button: whatever is showing is what you're on. "Your list" (or L) opens the whole list on
 * the left (Paper Pa1Q); the chips under the title are the set you picked for this stretch, + Add brings in more.
 */
export function FocusTask({ picks, rest, working, owns = [], checked = null, hands = {}, block = null, cnow = null, until = null, reading = null, readAsk = 0, goals = null }: { goals?: FocusGoals | null; reading?: ModeReading | null; /** Goes up each time "Read something" is asked for. */ readAsk?: number; picks: PickT[]; rest: RestT; working: WorkingT; owns?: string[]; checked?: CheckedT | null; hands?: Record<string, TaskHand>; block?: BlockT | null; cnow?: ClaudeNow | null; until?: string | null }) {
  // Tasks you typed come first and stay until you mark them done.
  const mine: PickT[] = owns.map((t) => ({ key: `own:${t}`, title: t, why: null, source: null, url: null, own: true, goal: goals?.owns[t] ?? null }));
  // A focus block with several tasks (Paper Pa1D): its tasks are what this focus is about. The ones Claude (or a person)
  // has, and the ones you've done, leave the arrows; the arrows step through what's still yours in the block.
  // Anything you type during the block joins it, under Yours, and can be handed off like the rest.
  const rows = block ? blockRows({ ...block, tasks: [...block.tasks, ...mine.filter((m) => !block.tasks.some((t) => t.title === m.title))] }, hands, new Set([...(block?.done ?? []), ...(working?.done ?? [])]), cnow?.needs ?? []) : [];
  const inBlock = new Set(rows.flatMap((r) => [r.task.key, r.task.title.toLowerCase()]));
  const yoursOpen = rows.filter((r) => r.who === "you" && !r.done).map((r) => r.task);
  const others = picks.filter((p) => !inBlock.has(p.key) && !inBlock.has(p.title.toLowerCase()));
  const list: (PickT & { pick?: boolean })[] = block
    ? [...yoursOpen, ...others.map((p) => ({ ...p, pick: true })), ...rest.rest]
    : [...mine, ...picks.map((p) => ({ ...p, pick: true })), ...rest.rest];
  // In a block the arrows only go round your part of it (typed tasks included); Something else still has the whole day.
  const ring = block && yoursOpen.length > 0 ? yoursOpen.length : list.length;
  // A block task you were on that's now done, or handed to Claude, doesn't hold the screen.
  const gone = !!block && !!working?.title && rows.some((r) => (r.task.key === working.key || r.task.title === working.title) && (r.done || r.who !== "you"));
  const kept = working?.title && !gone ? list.findIndex((p) => (working.key && p.key === working.key) || p.title === working.title) : -1;
  const [local, setLocal] = useState(0);
  const [lp, setLp] = useState(false);
  useEffect(() => { if (readAsk) setLp(true); }, [readAsk]);
  const [own, setOwn] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);
  const saved = !!working?.title && !gone; // you chose it (from the list, an arrow or your own words)
  // After a Done the list is one shorter: stay at the same spot, which now shows the next task.
  const at = Math.max(0, Math.min(local, ring - 1));
  const i = saved ? kept : at;
  // Your part of the block is done: nothing of yours left in it, and you haven't picked something else.
  const blockDone = !!block && !saved && !working?.none && yoursOpen.length === 0;
  const cur = blockDone ? null : saved ? (kept >= 0 ? list[kept] : null) : list[at] ?? null;
  const title = saved && kept < 0 ? working!.title : cur?.title ?? null;
  const total = ring;
  const peekRow = peek ? rows.find((r) => r.task.key === peek && r.who === "claude" && !r.done) ?? null : null;
  const curInBlock = !!cur && inBlock.has(cur.key);

  // Arrows: before you've chosen, flip in place; once you're on something, an arrow switches what you're on.
  const flip = (dir: "l" | "r") => {
    // Wraps around, so both arrows show whenever there's anything else to go to (your own task included).
    // In a block, the arrows go round your part of it; from a task outside the block they lead back into it.
    const outside = i >= total;
    const others = total - (i >= 0 && !outside ? 1 : 0);
    const to = others < 1 ? null : i < 0 || outside ? (dir === "l" ? total - 1 : 0) : (i + (dir === "l" ? -1 : 1) + total) % total;
    const p = to == null ? null : list[to];
    if (!p) return <span className="ft-arrow off" aria-hidden />;
    return saved ? (
      <form action={chooseWork}><input type="hidden" name="op" value="pick" /><Hidden p={p} /><button type="submit" className="ft-arrow" data-k={dir === "l" ? "ft-prev" : "ft-next"} aria-label={`Switch to ${p.title}`} title={p.title}><Arrow dir={dir} /></button></form>
    ) : <button type="button" className="ft-arrow" data-k={dir === "l" ? "ft-prev" : "ft-next"} aria-label={dir === "l" ? "Previous (←)" : "Next (→)"} title={p.title} onClick={() => setLocal(to!)}><Arrow dir={dir} /></button>;
  };

  // Tasks from a task tool are marked done there too; your own typed tasks only leave this list.
  const doneIn = cur && !cur.own && cur.source && cur.key.startsWith("task:") ? cur.source : null;
  const recent = isRecent(checked);
  const yoursN = rows.filter((r) => r.who === "you").length;
  const word = block?.id ? "This block" : "This focus";
  const blockLabel = `${word} · ${rows.length} things · ${yoursN === 0 ? "Claude has them all" : `${yoursN} ${yoursN === 1 ? "is" : "are"} yours`}`;
  const label = peekRow ? `${word} · ${rows.indexOf(peekRow) + 1} of ${rows.length} · Claude has this one`
    : blockDone ? `${word} · ${rows.length} things · ${yoursN ? "yours are done" : "all with Claude"}`
    : block && (curInBlock || cur?.own) && !working?.none ? blockLabel
    : block && saved ? `Something else · your block has ${rows.length} things`
    : working?.none ? "No task, just focus" : saved ? "You're working on" : total ? `What's first?${total > 1 ? ` · ${i + 1} of ${total}` : ""}` : "What are you working on?";
  const why = !saved && cur?.why ? cur.why.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]$/, "") : null;
  // Hand off: any task from a task tool, or a pick that is already an item. Tasks you typed too.
  const handTask = title && !working?.none && cur && (cur.key.startsWith("task:") || cur.key.startsWith("loop:") || !!cur.own)
    ? { key: cur.key, title: cur.title, source: cur.source, url: cur.url, minutes: cur.minutes ?? null } : null;
  const handId = cur?.key.startsWith("task:") ? cur.key.slice(5) : null;
  const hand = handTask ? (handId ? hands[`id:${handId}`] : null) ?? hands[`t:${handTask.title.trim().toLowerCase()}`] ?? null : null;
  // Already in Claude: handing it to Claude says nothing, and its own panel is where you answer (Paper Pa2D).
  const inClaude = !!(cur?.key ?? working?.key)?.startsWith("loop:") && /^claude/i.test(cur?.source ?? working?.source ?? "");
  const meta = saved ? [cur?.source ? `From ${cur.source}` : null]
    : [cur?.source ? `From ${cur.source}` : null, why ? why.charAt(0).toLowerCase() + why.slice(1) : cur?.minutes ? `${cur.minutes} min` : null];

  // The goal this moves, in place of the label (goals design, screen 5). Tap it to change a wrong match.
  const tag = (saved ? working?.goalTag : undefined) !== undefined && saved ? working!.goalTag ?? null : cur?.goal ?? null;
  const goal = tag ? goals?.all.find((g) => g.id === tag.id) ?? null : null;
  const forGoal = goals?.all.length && title && !working?.none && (goal || (saved && !block))
    ? <ForGoal goal={goal} all={goals.all} work={{ key: cur?.key ?? working?.key ?? null, title }} none={label} after={!saved && total > 1 ? `${i + 1} of ${total}` : null} /> : null;
  const ideas = goal ? goals!.ideas.filter((x) => x.goalId === goal.id) : [];

  const claudeRows = rows.filter((r) => r.who === "claude" && !r.done);
  const firstYours = yoursOpen[0] ?? null;
  const outside: ClaudeNow | null = block && cnow ? (() => {
    const loops = new Set(rows.map((r) => r.hand?.loop_id).filter(Boolean));
    return { needs: cnow.needs.filter((x) => !x.loop_id || !loops.has(x.loop_id)), moving: cnow.moving.filter((x) => !x.loop_id || !loops.has(x.loop_id)), done: cnow.done };
  })() : null;
  // The set you're working on: the block's tasks, or just the one you're on until you add more.
  const chipRows: BlockRow[] = block ? rows : cur && title && !working?.none ? [{ task: cur, who: "you", done: false, hand: null, ask: null }] : [];
  // Two or more in the set: the Dec 11 list under the title (Yours, then Claude is on N), Kevin's pick of the options.
  // Just the one you're on: a chip and + Add, so adding more is one tap.
  const setList = chipRows.length > 1;
  const chips = title && !working?.none && !own && !setList ? <PickedChips rows={chipRows} curKey={cur?.key ?? null} block={block?.id ?? null} until={until} onAdd={() => setLp(true)} onPeek={setPeek} /> : null;
  const setListEl = setList ? <BlockList rows={chipRows} curKey={cur?.key ?? null} peek={peekRow ? peek : null} onPeek={setPeek} checked={checked && recent ? checked : null} setId={block?.id ?? null} until={until} /> : null;
  const tail = (
    <>
      {outside && outside.needs.length + outside.moving.length > 0 ? <ClaudeInPlace now={outside} where="focus" outside /> : null}
      <ListPeek reading={reading} readAsk={readAsk} open={lp} setOpen={setLp} rows={chipRows} list={list} more={rest.more} source={rest.source} hands={hands} cnow={cnow} block={block?.id ?? null} curKey={cur?.key ?? null} onOwn={() => setOwn(true)} />
    </>
  );

  // B: one of Claude's block tasks, opened from the list. It says Claude has it, and how to see it, take it back or go back.
  if (peekRow?.hand) {
    const s = claudeState(peekRow);
    return (
      <div className="ft">
        <div className="ft-label">{label}</div>
        <div className="ft-row"><span className="ft-arrow off" aria-hidden /><h1 className="fb-claude">{peekRow.task.title}</h1><span className="ft-arrow off" aria-hidden /></div>
        <div className="fb-say">
          <p><b>✦ {s.head}</b>{s.sub.includes(" · ") ? ` · ${s.sub.split(" · ").slice(1).join(" · ")}` : ""}</p>
          <div className="fb-acts">
            <HandLink hand={peekRow.hand} task={peekRow.task} label={s.tone === "working" ? "Watch it work" : `${s.act ?? "Open"} it`.replace("See why it", "See why").replace("Answer it", "Answer")} className="fp-link" />
            <TakeBack hand={peekRow.hand} />
            <button type="button" className="fb-back" onClick={() => setPeek(null)}>{firstYours ? `Back to ${firstYours.title.length > 32 ? `${firstYours.title.slice(0, 31)}…` : firstYours.title} ›` : "Back ›"}</button>
          </div>
        </div>
        {setListEl}
        {tail}
      </div>
    );
  }

  // C: your part of the block is done. Claude may still be on its part; focus doesn't end because of this.
  if (blockDone) {
    const ready = claudeRows.filter((r) => { const t = claudeState(r).tone; return t === "ready" || t === "question"; });
    const going = claudeRows.filter((r) => claudeState(r).tone === "working").length;
    const say = !claudeRows.length ? "Nothing left here. Pick something else, or end focus early."
      : [going ? `Claude still has ${going === 1 ? "one" : going} going.` : null,
        ready.length ? `${ready.length === 1 ? "Its draft" : `Its ${ready.length} drafts`} can wait until focus ends, or read ${ready.length === 1 ? "it" : "them"} now.` : null].filter(Boolean).join(" ") || "Claude's part is back too.";
    return (
      <div className="ft">
        <div className="ft-label">{label}</div>
        <div className="ft-row"><span className="ft-arrow off" aria-hidden /><h1>{yoursN ? (claudeRows.length ? `Your part of ${word.toLowerCase()} is done` : `Everything in ${word.toLowerCase()} is done`) : `Claude has ${word === "This block" ? "this whole block" : "all of this"}`}</h1><span className="ft-arrow off" aria-hidden /></div>
        <div className="fb-say">
          <p>{say}</p>
          <div className="fb-acts">
            {ready[0]?.hand ? <HandLink hand={ready[0].hand} task={ready[0].task} label={ready.length === 1 ? "Read it ›" : `Read the ${ready.length} drafts ›`} /> : null}
            <button type="button" className="fp-link" aria-expanded={lp} onClick={() => setLp(true)}>Your list</button>
            <form action={setMode} className="fb-inline"><input type="hidden" name="mode" value="" /><button type="submit" className="fp-link q">End focus early</button></form>
          </div>
        </div>
        {setListEl}
        {checked && recent && !inBlock.has(checked.title.toLowerCase()) ? <CheckedLine checked={checked} /> : null}
        {own ? <OwnForm cancel={() => setOwn(false)} /> : null}
        {tail}
      </div>
    );
  }

  const after = inClaude && list.length > 1 ? list[(Math.max(0, i) + 1) % ring] ?? null : null;
  const context = title && !working?.none && !own && !hand ? (
    <FocusContext taskKey={cur?.key ?? working?.key ?? null} title={title} next={after && after.key !== cur?.key ? (
      <form action={chooseWork} className="ca-next"><input type="hidden" name="op" value="pick" /><Hidden p={after} /><button type="submit">Next: {after.title}</button></form>
    ) : null} />
  ) : null;
  return (
    <div className="ft">
      {forGoal && !own ? forGoal : <div className="ft-label">{label}</div>}
      {title && !working?.none && !own ? (
        <div className="ft-row">
          {flip("l")}
          <h1>{(cur?.url ?? working?.url) ? <a href={(cur?.url ?? working?.url)!} target="_blank" rel="noreferrer">{title}</a> : title}</h1>
          {flip("r")}
        </div>
      ) : null}
      {(title || working?.none) && !own ? (
        <div className="ft-meta">
          {title && !working?.none ? (
            <form action={chooseWork} className="ft-done">
              <input type="hidden" name="op" value="done" />
              {cur ? <input type="hidden" name="key" value={cur.key} /> : null}
              <input type="hidden" name="title" value={title} />
              <button type="submit" aria-label={`Mark done${doneIn ? ` in ${doneIn}` : ""}`} title={`Mark done${doneIn ? ` in ${doneIn}` : ""}`}><Check /></button>
            </form>
          ) : null}
          {meta.filter(Boolean).map((m, k) => <span key={k}>{m}</span>)}
          {handTask && !hand && !inClaude ? <HandOffMenu task={handTask} /> : null}
          {ideas.length ? <GoalIdeas ideas={ideas} /> : null}
          {goal?.draft ? <a className="fp-link ft-draft" href={goal.draft} target="_blank" rel="noreferrer"><span className="fp-u">Open the draft</span> ↗</a> : null}
          <button type="button" className="fp-link" aria-expanded={lp} onClick={() => setLp(true)}><span className="fp-u">{working?.none ? "Pick something" : "Your list"}</span></button>
        </div>
      ) : null}
      {inClaude ? context : null}
      {chips}
      {!own ? setListEl : null}
      {inClaude ? null : context}
      {hand && handTask && !own ? <TaskHandLine hand={hand} task={handTask} variant="row" /> : null}
      {checked && recent && !own && !(block && inBlock.has(checked.title.toLowerCase())) ? <CheckedLine checked={checked} /> : null}
      {own || (!title && !working?.none) ? <OwnForm cancel={title ? () => setOwn(false) : null} /> : null}
      {tail}
    </div>
  );
}

/** The line about a checked-off task stays while its write is on the way (or failed), then for 10 minutes. */
export const isRecent = (c: CheckedT | null) => !!c && (c.state === "failed" || c.state === "pending" || Date.now() - new Date(c.at).getTime() < 10 * 60_000);

/** "Done in Sunsama." with Undo, under the task you just checked off. */
export function CheckedLine({ checked }: { checked: CheckedT }) {
  const tool = checked.source === "briefme" ? null : checked.source.charAt(0).toUpperCase() + checked.source.slice(1);
  return (
    <div className={`ft-checked s-${checked.state}`} role="status">
      <span className="ft-ck" aria-hidden><Check /></span>
      <span className="ft-ckt">{checked.title}</span>
      <span>{checked.source === "goal" ? "Done." : checked.state === "pending" ? `Done. Marking it done in ${tool}…` : checked.state === "failed" ? `Done here. Couldn't update ${tool}, so I'll try again next check-in.` : tool ? `Done in ${tool}.` : "Done."}</span>
      <form action={chooseWork}>
        <input type="hidden" name="op" value="undo" /><input type="hidden" name="source" value={checked.source} />
        <input type="hidden" name="id" value={checked.id ?? ""} /><input type="hidden" name="title" value={checked.title} />
        <button type="submit" className="fp-link">Undo</button>
      </form>
    </div>
  );
}

/** Type what you're working on. Cancel goes back to the task; with no task, "No task, just focus". */
function OwnForm({ cancel }: { cancel: (() => void) | null }) {
  // The words you type take the title's place, at the title's size, so it reads like the task it becomes.
  // Focus without scrolling: the guard is a fixed full-screen layer and a scroll would shift the whole column.
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const [text, setText] = useState("");
  return (
    <form action={chooseWork} className="ft-ownwrap">
      <input ref={ref} name="title" className="ft-ownin" placeholder="What are you working on?" aria-label="What you're working on" maxLength={200}
        value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && cancel) cancel(); }} autoComplete="off" />
      <div className="ft-ownacts">
        <button type="submit" name="op" value="own" className="ft-set" disabled={!text.trim()}>Set it<span aria-hidden> ↵</span></button>
        {cancel ? <button type="button" className="fp-link" onClick={cancel}>Cancel</button> : <button type="submit" name="op" value="none" formNoValidate className="fp-link">No task, just focus</button>}
      </div>
    </form>
  );
}

/** The circle in front of Away's small thing. It fills the moment you tap, before the save comes back. */
export function DoneCircle({ title }: { title: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={`st-ck${pending ? " on" : ""}`} aria-label={`Mark ${title} done`} title="Mark done" disabled={pending}><i><Check /></i></button>;
}

/** Away: one small thing, if you asked for suggestions. The circle checks it off; × (not now) shows the next; after the last, nothing. */
export function SmallThing({ things, evening, checked = null }: { things: PickT[]; evening: boolean; checked?: CheckedT | null }) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const t = things.find((x) => !skipped.includes(x.key));
  return (
    <>
      {t ? (
        <div className="st" key={t.key}>
          <form action={chooseWork}>
            <input type="hidden" name="op" value="done" /><input type="hidden" name="key" value={t.key} /><input type="hidden" name="title" value={t.title} />
            <DoneCircle title={t.title} />
          </form>
          <span className="st-title">{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.title}</a> : t.title}{t.goal ? <GoalMark name={t.goal.name} icon={t.goal.icon} guess={t.goal.guess} className="st-goal" /> : null}</span>
          <button type="button" className="st-x" aria-label={evening ? `Not tonight: ${t.title}` : `Not now: ${t.title}`} title={evening ? "Not tonight" : "Not now"} onClick={() => setSkipped((s) => [...s, t.key])}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
        </div>
      ) : null}
      {checked && isRecent(checked) ? <div className="st-was"><CheckedLine checked={checked} /></div> : null}
    </>
  );
}
