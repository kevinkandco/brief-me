/**
 * Claude's own words on an item, kept in loops.context.ask as { at, text } (Kevin, Dec 23: "I'd like to see the full
 * context of what it's asking"). Saved by the check-in (project threads, cloud), the Mac hooks and report_work.
 */
export type SavedAsk = { at: string; text: string };
export const ASK_TEXT_MAX = 12_000;

/** Claude's message as it was written, line breaks and lists included, ready to save. Null when there's nothing in it. */
export function keepAsk(text: string | null | undefined, at: string): SavedAsk | null {
  const t = (text ?? "").replace(/\r\n/g, "\n").trim();
  if (!t) return null;
  return { at, text: t.length > ASK_TEXT_MAX ? `${t.slice(0, ASK_TEXT_MAX).trimEnd()}…` : t };
}

/** The item's context without the long message, for lists and prompts that only need the short facts. */
export function lightContext<T>(ctx: T): T {
  if (!ctx || typeof ctx !== "object" || !("ask" in ctx || "ask_read" in ctx)) return ctx;
  const { ask: _a, ask_read: _r, ...rest } = ctx as Record<string, unknown>;
  return rest as T;
}
