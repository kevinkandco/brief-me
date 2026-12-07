/**
 * Claude sessions sometimes receive machine-written prompts: a message relayed from another session,
 * a system reminder, a slash-command envelope. Those arrive wrapped in markup like
 * <relay from="coordinator" session="..."><note>...</note></relay>. Brief Me shows prompts as titles,
 * so turn that markup into the words a person would read, or nothing if there are none.
 */
const NOISE = /<(system-reminder|system-note|command-name|command-message|command-args|local-command-stdout|untrusted-[\w-]+|session-context)\b[^>]*>[\s\S]*?<\/\1>/gi;

export function readable(raw: string | null | undefined): { text: string; relayed: boolean } {
  let s = String(raw ?? "");
  const relayed = /<relay\b|<coordinator-relay\b|<cited\b/i.test(s);
  s = s.replace(NOISE, " ");
  // Prefer the sender's own note, then whatever the person said that was quoted along with it.
  const pick = s.match(/<note\b[^>]*>([\s\S]*?)<\/note>/i)?.[1] ?? s.match(/<cited\b[^>]*>([\s\S]*?)<\/cited>/i)?.[1];
  if (pick) s = pick;
  s = s
    .replace(/<\/?[a-z][\w:-]*(\s+[\w:-]+(=("[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>/gi, " ") // complete tags
    .replace(/<\/?[a-z][\w:-]*\b[^>]*$/i, " ") // a tag cut off by clipping
    .replace(/\bsession_[A-Za-z0-9]{8,}\b/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return { text: s, relayed };
}

/** A title fit to show: markup removed, and a plain label when only markup was there. */
export function readableTitle(raw: string | null | undefined, fallback = "A request from another Claude session"): string {
  const { text, relayed } = readable(raw);
  if (!text) return relayed ? fallback : String(raw ?? "").trim() || fallback;
  return text;
}
