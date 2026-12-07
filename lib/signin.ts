import { GOOGLE_REDIRECT, gmailAccounts } from "@/lib/gmail";

/** Who may sign in: ALLOWED_EMAILS (comma-separated), plus every Gmail account already connected to Brief Me. */
export async function isAllowed(email: string): Promise<boolean> {
  const e = email.trim().toLowerCase();
  const env = (process.env.ALLOWED_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (env.includes(e)) return true;
  const accts = await gmailAccounts().catch(() => []);
  return accts.some((a) => a.email?.toLowerCase() === e);
}

/** Identity-only Google sign-in. Reuses the Gmail OAuth client and its registered callback. */
export function googleSignInUrl(state: string, hint?: string | null) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: GOOGLE_REDIRECT,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    state,
  });
  if (hint) p.set("login_hint", hint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

/** Trade the code for an ID token and return the verified email. The token comes straight from Google over TLS. */
export async function googleEmail(code: string): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: GOOGLE_REDIRECT, grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`token exchange ${res.status}`);
  const t = (await res.json()) as { id_token?: string };
  if (!t.id_token) throw new Error("no id_token");
  const p = JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url").toString()) as { email?: string; email_verified?: boolean; aud?: string; iss?: string };
  if (p.aud !== process.env.GOOGLE_CLIENT_ID || !/accounts\.google\.com$/.test(p.iss ?? "") || !p.email || !p.email_verified) throw new Error("unverified Google account");
  return p.email.toLowerCase();
}
