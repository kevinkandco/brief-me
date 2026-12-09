/**
 * Parse a single HTTP byte range ("bytes=0-1", "bytes=500-", "bytes=-500") against a file of `size` bytes.
 * Returns the inclusive [start, end], "none" when there's no usable Range header (send the whole file),
 * or "bad" when the range can't be satisfied (416).
 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "none" | "bad" {
  if (!header) return "none";
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "none"; // several ranges or junk: send it all
  let start: number, end: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return "bad";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return "bad";
  return { start, end };
}
