/**
 * Agents sometimes save Markdown with its line breaks escaped: a literal backslash-n instead of a new line (Dec 15
 * 2026: the K+K 1:1 plan showed as one bold wall of "\n\n## 2." text). That happens when the body goes through
 * a SQL string or gets JSON-encoded twice. If a text has escaped breaks and hardly any real ones, turn them back
 * into real breaks and unescape the quotes that came with them. Safe to run on good Markdown: it leaves it alone.
 */
export function unescapeMd(s: string): string;
export function unescapeMd(s: string | null | undefined): string | null | undefined;
export function unescapeMd(s: string | null | undefined) {
  if (!s) return s;
  const escaped = (s.match(/(?<!\\)\\n/g) ?? []).length;
  if (escaped < 2) return s;
  const real = (s.match(/\n/g) ?? []).length;
  if (real * 2 >= escaped) return s;
  return s
    .replace(/(?<!\\)\\r\\n/g, "\n")
    .replace(/(?<!\\)\\n/g, "\n")
    .replace(/(?<!\\)\\t/g, "  ")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}
