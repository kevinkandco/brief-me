/**
 * Keep a slow answer (a live check against another service) for a while on this server instance, so a
 * page doesn't wait on it every time. Failures aren't kept.
 */
export function remember<T>(ms: number, fn: () => Promise<T>): () => Promise<T> {
  let hit: { at: number; p: Promise<T> } | null = null;
  return () => {
    if (hit && Date.now() - hit.at < ms) return hit.p;
    const p = fn();
    hit = { at: Date.now(), p };
    p.catch(() => { if (hit?.p === p) hit = null; });
    return p;
  };
}
