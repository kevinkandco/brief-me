import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Sign-in for the web app. Google proves who you are; only allowlisted emails get in.
 * Sessions are signed cookies (no table): `bm_session` = base64url(json).hmac.
 * The MCP connector, widget, Mac poll, cron and push routes keep their own keys and never need this.
 */
export const SESSION_COOKIE = "bm_session";
export const NONCE_COOKIE = "bm_signin";
export const SESSION_DAYS = 365;

const secret = () => {
  const s = process.env.SESSION_SECRET || (process.env.BRIEFME_KEY ? createHmac("sha256", process.env.BRIEFME_KEY).update("bm-session-v1").digest("hex") : "");
  if (!s) throw new Error("SESSION_SECRET (or BRIEFME_KEY) is not set");
  return s;
};

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const mac = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");

/** Sign a small payload. `k` names its kind so a ticket can't be replayed as a session. */
export function sign(k: string, data: Record<string, unknown>, ttlSec: number): string {
  const body = b64(JSON.stringify({ ...data, k, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  return `${body}.${mac(body)}`;
}

export function verify<T = Record<string, unknown>>(k: string, token: string | null | undefined): (T & { exp: number }) | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(mac(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as T & { k: string; exp: number };
    if (p.k !== k || p.exp < Date.now() / 1000) return null;
    return p;
  } catch {
    return null;
  }
}

export const readSession = (cookie: string | undefined) => verify<{ e: string }>("session", cookie);

export const sessionCookie = (email: string) => ({
  name: SESSION_COOKIE,
  value: sign("session", { e: email.toLowerCase() }, SESSION_DAYS * 86400),
  options: { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: SESSION_DAYS * 86400 },
});

/** Hosts we'll hand a sign-in back to (stops the shared Google callback being an open redirect). */
export function trustedOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol !== "https:" && u.hostname !== "localhost") return false;
    const hosts = new Set(["hey.brief-me.app", "brief-me-beige.vercel.app", "localhost"]);
    for (const v of [process.env.PUBLIC_BASE_URL, process.env.CANONICAL_URL]) if (v) hosts.add(new URL(v).hostname);
    return hosts.has(u.hostname) || /^brief-me-[a-z0-9-]+-kevin-6511s-projects\.vercel\.app$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** Only paths on this site, never `//evil.com`. */
export const safeNext = (n: string | null | undefined) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/");
