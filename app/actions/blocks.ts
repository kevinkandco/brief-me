"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { cancelBlock, endBlockNow, holdBlock, moveBlock, setBlockTasks, startBlockNow, switchBlockMode, type BlockMode, type BlockTask } from "@/lib/blocks";
import { setEventMark } from "@/lib/eventmarks";

const fresh = () => { revalidatePath("/"); revalidatePath("/calendar"); };

/**
 * "Block it": hold a stretch as Focus or Away, with no task, one task or several. A busy event goes on the
 * calendar; the mode starts on time. `replace` swaps an existing block (Edit ▾ › Change tasks).
 */
export async function blockTime(b: { mode: BlockMode; start: string; end: string; title?: string | null; task_key?: string | null; task_url?: string | null; tasks?: BlockTask[] | null; replace?: string | null }) {
  try {
    if (b.replace) await cancelBlock(b.replace);
    const r = await holdBlock({ ...b, start: new Date(b.start), end: new Date(b.end) });
    fresh();
    return r;
  } catch (e) { return { ok: false as const, error: (e as Error).message.slice(0, 160) }; }
}

/** Take a block back off the calendar. */
export async function unblock(id: string) {
  const r = await cancelBlock(id).catch(() => ({ ok: false }));
  fresh();
  return r;
}

/** Edit ▾ › Start now. */
export async function startNow(id: string) {
  const r = await startBlockNow(id).catch((e) => ({ ok: false as const, error: (e as Error).message.slice(0, 160) }));
  fresh();
  return r;
}

/** ··· on a calendar row: "Doesn't block me", "Hide it", or back to normal (how = null). */
export async function markEvent(m: { title: string; start: number; how: "free" | "hide" | null; every: boolean }) {
  const r = await setEventMark(m).catch(() => ({ ok: false as const }));
  fresh();
  return r;
}

/** Keep the left nav open (pinned) or let it fold back to icons. */
export async function pinRail(pinned: boolean) {
  (await cookies()).set("bm_rail", pinned ? "pinned" : "", { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
}

const safe = async <T,>(f: () => Promise<T>) => {
  try { const r = await f(); fresh(); return r; } catch (e) { return { ok: false as const, error: (e as Error).message.slice(0, 160) }; }
};

/** Block panel › Change time ▾ (and +15 min while it runs). */
export async function moveBlockAction(id: string, start: number, end: number) { return safe(() => moveBlock(id, new Date(start), new Date(end))); }

/** Block panel › ··· › Make it Away / Make it Focus. */
export async function switchBlockAction(id: string) { return safe(() => switchBlockMode(id)); }

/** Block panel: drag to reorder, ✕ to take a task out. */
export async function blockTasksAction(id: string, keys: string[]) { return safe(() => setBlockTasks(id, keys.slice(0, 12))); }

/** Block panel › End now: the block ends here and on the calendar, then the mode ends as usual (opens the brief). */
export async function endBlockAction(id: string) {
  await endBlockNow(id).catch(() => null);
  const { setMode } = await import("./index");
  const f = new FormData(); f.set("mode", "");
  await setMode(f);
}
