"use server";

import { revalidatePath } from "next/cache";
import { plainError } from "@/lib/plainerror";
import * as reading from "@/lib/reading";
import * as more from "@/lib/readmore";
import type { ReadRef, WasRead } from "@/lib/reading";

/** Reading (newsletters): what the page, the reader and Read later do. The work is in lib/reading.ts. */

const run = async <T,>(f: () => Promise<T>, fresh = true) => {
  try { const r = await f(); if (fresh) { revalidatePath("/read"); revalidatePath("/"); } return { ok: true as const, ...(r as T & object) }; }
  catch (e) { return { ok: false as const, error: plainError(e, "Couldn't do that. Try again in a minute.") }; }
};
const good = (thread: string) => { if (!reading.validThread(thread)) throw new Error("That one is gone"); return thread; };

/** Read later. Comes back with what to offer next: always this sender, or today's block. */
export async function readLaterAction(ref: ReadRef) {
  return run(async () => {
    const item = await reading.addToReading(ref);
    if (ref.loop) await reading.leaveNeeds(ref.loop);
    const [always, block, issue] = await Promise.all([reading.alwaysList(), reading.nextReadingBlock(), reading.fromNewsletter(item)]);
    return { thread: item.thread, title: item.title, from: item.from, sender: item.sender, always: always.some((a) => a.sender === item.sender), issue, block };
  });
}
/** Undo of Read later. Something that came out of Needs you goes back there. */
export async function undoReadLater(thread: string, loop?: string | null) {
  return run(async () => {
    await reading.setReadState(good(thread), "new");
    if (loop) { const { applyAction } = await import("@/lib/triage"); await applyAction(loop, "reopen", "app", {}); }
    return {};
  });
}
export async function readStateAction(thread: string, state: "new" | "next" | "hidden") {
  return run(async () => { if (state === "next") await reading.addToReading({ thread: good(thread) }); else await reading.setReadState(good(thread), state); return {}; });
}
/** The circle on a row: read here and in Gmail. The list keeps the row until it settles, so this doesn't refresh the page. */
export async function markReadAction(thread: string) {
  return run(() => reading.markRead(good(thread)), false);
}
export async function undoMarkReadAction(thread: string, was: WasRead) {
  return run(() => {
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return reading.undoMarkRead(good(thread), {
      state: was.state === "next" ? "next" : "new", by: was.by === "you" || was.by === "always" ? was.by : null,
      position: n(was.position), progress: n(was.progress), unread: (Array.isArray(was.unread) ? was.unread : []).filter(reading.validThread).slice(0, 50),
    });
  }, false);
}
export async function alwaysAction(sender: string, name: string, account: string | null, on: boolean) {
  return run(async () => { if (!/^\S+@\S+$/.test(sender)) throw new Error("No sender on this one"); await reading.setAlways({ sender, name, account }, on); return {}; });
}
export async function readingBlockAdd(thread: string, block: string) {
  return run(async () => { const r = await reading.addToBlock(good(thread), block); if (!r.ok) throw new Error("error" in r && r.error ? r.error : "That block is gone"); return {}; });
}
/** Start reading: a Focus with these in it, so pings are held. */
export async function startReadingAction(threads: string[]) {
  return run(async () => ({ thread: await reading.startSitting(threads) }));
}
/** Done, or Keep for later: the next one in this sitting. */
export async function moveOnAction(thread: string, how: "done" | "later") {
  return run(() => reading.moveOn(good(thread), how === "done" ? "done" : "later"));
}
export async function readingOnAction(thread: string, add = false) {
  return run(async () => { await reading.readingOn(good(thread), add); return {}; }, add);
}
export async function progressAction(thread: string, p: number) {
  if (reading.validThread(thread) && Number.isFinite(p)) await reading.saveProgress(thread, p);
}
export async function forwardReadAction(thread: string) {
  return run(async () => ({ loop: await reading.forwardItem(good(thread)) }), false);
}

/** More to read (Dec 22). These don't refresh the page themselves: several taps in a row settle into one refresh. */
/** + on any issue, however old: it's in Up next until you read it. */
export async function addIssueAction(i: { thread: string; account: string | null }) {
  return run(async () => { await more.ensureIssue(good(i.thread), i.account); await reading.addToReading({ thread: i.thread }); return {}; }, false);
}
export async function dropIssueAction(thread: string) { return run(async () => { await reading.setReadState(good(thread), "new"); return {}; }, false); }
/** Opening an old issue to read it now. It isn't picked, only here so the reader can show it. */
export async function openIssueAction(i: { thread: string; account: string | null }) {
  return run(async () => { await more.ensureIssue(good(i.thread), i.account); return {}; }, false);
}
export async function alwaysQuietAction(sender: string, name: string, on: boolean) {
  return run(async () => { if (!more.validSender(sender)) throw new Error("No sender on this one"); await reading.setAlways({ sender, name, account: null }, on); return {}; }, false);
}
