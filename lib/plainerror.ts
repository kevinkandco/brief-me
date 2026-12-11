/**
 * Turn a thrown error into a line Kevin can read. Our own messages ("Pick who it goes to") pass through;
 * database, network and API errors become a plain sentence, and the raw text goes to the server log.
 */
const TECH = /row-level security|violates|relation "|column "|syntax error|duplicate key|null value|constraint|permission denied|PostgresError|ECONN|ETIMEDOUT|ENOTFOUND|fetch failed|socket|timeout|\b[45]\d\d\b|Unexpected token|JSON|undefined|null|Cannot read|is not a function|\{|\}/i;

export function plainError(e: unknown, fallback = "Something went wrong on our side. Try again in a minute."): string {
  const err = e as { message?: unknown; code?: unknown; severity?: unknown } | null;
  const msg = typeof err?.message === "string" ? err.message : typeof e === "string" ? e : "";
  // postgres.js errors carry a SQLSTATE code and severity: never show those.
  const fromDb = typeof err?.code === "string" && typeof err?.severity === "string";
  if (!msg || fromDb || TECH.test(msg) || msg.length > 140) {
    console.error("[plainError]", msg || e);
    return fallback;
  }
  return msg;
}
