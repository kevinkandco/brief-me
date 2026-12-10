"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { cancelBlock, holdBlock, type BlockMode } from "@/lib/blocks";

/** "Block it": hold a stretch as Focus or Away. A busy event goes on the calendar; the mode starts on time. */
export async function blockTime(b: { mode: BlockMode; start: string; end: string; title?: string | null; task_key?: string | null; task_url?: string | null }) {
  try {
    const r = await holdBlock({ ...b, start: new Date(b.start), end: new Date(b.end) });
    revalidatePath("/"); revalidatePath("/calendar");
    return r;
  } catch (e) { return { ok: false as const, error: (e as Error).message.slice(0, 160) }; }
}

/** Take a block back off the calendar. */
export async function unblock(id: string) {
  const r = await cancelBlock(id).catch(() => ({ ok: false }));
  revalidatePath("/"); revalidatePath("/calendar");
  return r;
}

/** Keep the left nav open (pinned) or let it fold back to icons. */
export async function pinRail(pinned: boolean) {
  (await cookies()).set("bm_rail", pinned ? "pinned" : "", { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
}
