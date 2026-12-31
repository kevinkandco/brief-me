// Client-safe types and wording for Claude on several things at once (lib/claudenow.ts reads the data).

export type ClaudeItem = {
  id: string;
  loop_id: string | null;
  title: string;
  kind: "question" | "ready" | "failed" | "moving";
  /** One plain line: the question, what's ready, or where it is. */
  line: string;
  /** When it comes back, only when that isn't the next brief. */
  when?: string | null;
};
export type ClaudeNow = { needs: ClaudeItem[]; moving: ClaudeItem[]; done: number };

/** One sentence for the Away screen and hold-to-peek. */
export function claudeSentence(n: ClaudeNow): string | null {
  const total = n.needs.length + n.moving.length;
  if (!total) return null;
  const q = n.needs.filter((x) => x.kind === "question").length;
  const bits = [
    n.moving.length ? `${n.moving.length} still going` : null,
    n.done ? `${n.done} done` : null,
    q ? `${q === 1 ? "one has a question" : `${q} have questions`} that can wait` : null,
  ].filter(Boolean);
  return `Claude: ${bits.join(", ")}.`;
}
