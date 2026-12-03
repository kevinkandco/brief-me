import { timingSafeEqual } from "node:crypto";

export function keyMatches(candidate: string | undefined | null): boolean {
  const key = process.env.BRIEFME_KEY;
  if (!key || !candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const COOKIE = "bm_key";
