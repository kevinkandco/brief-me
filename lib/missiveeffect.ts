/** What a Brief Me triage choice does to the Missive conversation. Shown on screen before Kevin picks, and done after. */
export type MissiveEffect = "close" | "unassign" | "none";

/**
 * Done, Dismiss and Not important close the conversation, unless a teammate is also on it: then Kevin just comes off
 * it, so it doesn't close for them. Not mine takes him off it. Later, Waiting and everything else leave Missive alone.
 */
export function effectFor(action: string, t: { meAssigned: boolean; others: number }): MissiveEffect {
  if (action === "done" || action === "dismiss" || action === "not_important") return t.others ? (t.meAssigned ? "unassign" : "none") : "close";
  if (action === "not_mine") return t.meAssigned ? "unassign" : "none";
  return "none";
}
