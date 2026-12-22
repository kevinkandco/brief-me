/**
 * Does this read like a note to Brief Me ("yes tue but not before 10, ask if mia can join") rather than
 * a reply someone could receive? Used to ask "Send this as is?" before a rough note goes out (Pb1W).
 * Errs on the side of not asking: a casual reply that starts lowercase is fine on its own.
 */
/** The first [blank] a draft still holds ("[which spot]"), so Send can ask before it goes. */
export function blankIn(text: string): string | null {
  return text.match(/\[[^\]\n]{1,80}\]/)?.[0] ?? null;
}

export function looksLikeNote(text: string, kind: "mail" | "slack" = "mail"): boolean {
  const t = text.trim();
  if (!t || t.length > 500) return false;
  const first = t.split("\n")[0];
  // Talking to Brief Me, not to them.
  if (/^(say|tell (him|her|them)|ask (him|her|them|if|whether)|reply|respond|answer|let (him|her|them) know|decline|accept|thank (him|her|them)|push back|propose|suggest|offer|confirm|write|draft|politely|nicely)\b/i.test(first)) return true;
  // The other person in the third person.
  if (/\b(ask|tell|thank|remind|let) (him|her|them)\b|\b(ask|see) if (he|she|they)\b|\b(his|her|their) (intro|email|note|offer|ask)\b/i.test(t)) return true;
  if (kind === "slack") return false;
  const greeted = /^(hi|hey|hello|dear|thanks|thank you|good (morning|afternoon)|yo)\b/i.test(t);
  const signed = /\n\s*[-–]?\s*\w{1,12}\s*$/.test(t) || /\b(best|thanks|cheers|talk soon|k)\s*[,.!]?\s*\n?\s*\w*\s*$/i.test(t);
  const lower = /^[a-z]/.test(t);
  const unfinished = !/[.!?)"']\s*$/.test(t);
  const shorthand = /\b(tue|thu|thur|thurs|wed|w\/|b\/c|pls|plz|thx|tmrw|ur|idk|fyi|asap)\b/i.test(t);
  let score = 0;
  if (lower) score++;
  if (unfinished) score++;
  if (shorthand) score++;
  if (!greeted && !signed) score++;
  return score >= 3;
}
