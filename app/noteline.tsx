"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { noteAction, noteBlockAction, noteUndoAction, noteWhenAction } from "./actions";
import { noteWhens, type NoteMeeting, type NoteWhen } from "@/lib/notewhen";
import "./noteline.css";
import { ideaUndo } from "./ideabar";
import { IDEA_RE } from "@/lib/goalline";

/**
 * Note something (Paper "Note something in Focus + Away (Dec 14)", Pb1K). One faint line at the bottom of Focus and
 * Away. Click it or press N, type, Enter. It saves through the same capture path as the widget and Siri, says when
 * it comes back, and goes quiet again. Nothing else on the screen moves, and there's no list of notes here.
 */
export function NoteLine({ mode, until, evening, meetings, onCount }: { mode: string; until: string | null; evening: boolean; meetings: NoteMeeting[]; onCount?: (d: number) => void }) {
  const [stage, setStage] = useState<"idle" | "typing" | "saved">("idle");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ /** An "Idea:": kept with a goal, nothing comes back at a time. */ idea?: { goal: string | null } | null; id: string; whens: NoteWhen[]; pick: NoteWhen } | null>(null);
  const [menu, setMenu] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [lift, setLift] = useState(0);

  // N opens it from anywhere on the guard (before the global N, which goes to Needs you).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "n") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (document.querySelector(".guard.peeking")) return;
      e.preventDefault(); e.stopPropagation();
      setStage("typing"); setMenu(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => { if (stage === "typing") input.current?.focus({ preventScroll: true }); }, [stage]);

  // Phone: sit right above the keyboard while typing.
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv || stage !== "typing") { setLift(0); return; }
    const fit = () => setLift(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    fit();
    vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit);
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); };
  }, [stage]);

  // The saved line fades back to the quiet line unless you're changing when.
  useEffect(() => {
    if (stage !== "saved" || menu) return;
    const t = setTimeout(() => { setStage("idle"); setSaved(null); }, 10_000);
    return () => clearTimeout(t);
  }, [stage, menu, saved]);

  const now = Date.now();
  const guess = text.trim() ? noteWhens(text, { now, mode, until: until ? Date.parse(until) : null, evening, meetings })[0] : null;
  const idea = IDEA_RE.test(text);
  const hint = idea ? "No date and no task. It goes with one of your goals." : guess?.key === "said" || guess?.key === "person" ? `${guess.line.replace(/^Back/, "Comes back")}` : "Goes to your task list. I'll bring it back when it fits, not now.";

  const save = async () => {
    const said = text.trim();
    if (!said || busy) return;
    const whens = noteWhens(said, { now: Date.now(), mode, until: until ? Date.parse(until) : null, evening, meetings });
    const pick = whens[0];
    setBusy(true); setErr(null);
    const r = await noteAction({ text: said, via: mode, at: pick.at, line: pick.line }).catch(() => ({ ok: false as const, error: "Couldn't save it. Try again." }));
    setBusy(false);
    if (!r.ok) { setErr(r.error ?? "Couldn't save it. Try again."); return; }
    setSaved({ id: r.id, whens, pick, idea: r.idea });
    setText(""); setStage("saved"); setMenu(false);
    input.current?.blur();
    onCount?.(1);
  };
  const choose = async (w: NoteWhen) => {
    if (!saved) return;
    setMenu(false);
    if (w.block) {
      setSaved({ ...saved, pick: w });
      await noteBlockAction(saved.id).catch(() => null);
      router.refresh();
      return;
    }
    setSaved({ ...saved, pick: w });
    await noteWhenAction(saved.id, w.at, w.line).catch(() => null);
  };
  const undo = async () => {
    if (!saved) return;
    const id = saved.id;
    setStage("idle"); setSaved(null); setMenu(false);
    onCount?.(-1);
    await (saved.idea ? ideaUndo(id) : noteUndoAction(id)).catch(() => null);
  };

  return (
    <div className={`nl m-${mode === "offline" ? "away" : mode}${stage !== "idle" ? " on" : ""}`} style={lift ? { bottom: lift + 12 } : undefined}>
      {stage === "saved" && saved && menu ? (
        <div className="nl-when" role="menu" aria-label="When it comes back">
          {saved.whens.map((w) => (
            <button type="button" role="menuitemradio" aria-checked={w.key === saved.pick.key} key={w.key} className={w.key === saved.pick.key ? "on" : ""} onClick={() => void choose(w)}>{w.pill}</button>
          ))}
        </div>
      ) : null}
      {stage === "idle" ? (
        <button type="button" className="nl-row nl-idle" onClick={() => setStage("typing")}>
          <Plus /><span className="nl-t">Note something for later…</span><kbd>N</kbd>
        </button>
      ) : stage === "typing" ? (
        <>
          <form className="nl-row nl-typing" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <Plus />
            <input ref={input} value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} maxLength={400} enterKeyHint="done" autoComplete="off"
              placeholder="Note something for later…" aria-label="Note something for later"
              onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setStage("idle"); setText(""); } }}
              onBlur={() => { if (!text.trim()) setStage("idle"); }} />
            <button type="submit" className="nl-save" disabled={!text.trim() || busy}>{busy ? "Saving…" : <>Save <span className="nl-ret">↵</span></>}</button>
          </form>
          <p className="nl-hint">{err ?? `${hint} Esc to cancel.`}</p>
        </>
      ) : saved ? (
        <div className="nl-row nl-saved" role="status">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="nl-t">{saved.idea ? (saved.idea.goal ? `Kept with ${saved.idea.goal}.` : "Kept. It waits on Goals.") : saved.pick.block ? "Added to this block, under Yours." : `Noted. ${saved.pick.line}`}</span>
          {saved.pick.block || saved.idea ? null : <button type="button" className="nl-a" aria-expanded={menu} onClick={() => setMenu(!menu)}>When <span aria-hidden>{menu ? "⌄" : "⌃"}</span></button>}
          {saved.pick.block ? null : <button type="button" className="nl-a dim" onClick={() => void undo()}>Undo</button>}
        </div>
      ) : null}
    </div>
  );
}

function Plus() {
  return <svg className="nl-p" width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}

/** "and you noted 2" for the footer, kept per session so it survives a refresh. */
export function useNotedCount(startedAt: string) {
  const key = `bm-noted-${startedAt}`;
  const [n, setN] = useState(0);
  useEffect(() => { setN(Number(sessionStorage.getItem(key) ?? 0) || 0); }, [key]);
  const bump = (d: number) => setN((x) => { const v = Math.max(0, x + d); sessionStorage.setItem(key, String(v)); return v; });
  return [n, bump] as const;
}
