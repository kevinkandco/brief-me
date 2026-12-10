/**
 * Sign-in, verification and one-time codes. These are the one kind of automated mail that always
 * needs Kevin right away: he just asked for it, he's waiting on it, and it expires in minutes.
 * Spotted by pattern here (no model call, so it's fast and can't be talked out of it), with the
 * fast classifier as a backstop for wording this misses. Works for any sender; nothing is per-service.
 */

export type Otp = { code: string | null; service: string; kind: "code" | "link" | "reset" };

/** Codes older than this are useless, so they don't interrupt (the brief drops them too). */
export const OTP_FRESH_MS = 15 * 60_000;

const CODE_WORD = /\b(code|passcode|pass code|otp|one[- ]time (?:password|pin)|security pin|pin)\b/i;
const CONTEXT = /\b(verif\w*|sign[- ]?in|log[- ]?in|login|one[- ]time|2fa|mfa|two[- ]?(?:step|factor)|multi[- ]?factor|authenticat\w*|confirm\w*|security|access|passcode|otp)\b/i;
// Password resets are the same kind of thing: he just asked for it, and the link expires. The Nuheat reset
// on Dec 9 was filed as an FYI "security notice" and never reached him. "Your password was changed" is a
// notice, not a request, so it isn't matched here.
const RESET = /\b(password reset|reset (?:your |the )?(?:\w+ )?password|reset your account|account recovery|recover your account|forgot (?:your )?password)\b/i;
const LINK = /\b(magic link|sign[- ]?in link|log[- ]?in link|login link|verify your email|confirm your email(?: address)?|verify your email address)\b/i;
// Things that mention codes but aren't one: promos, gift cards, shipping, tax, zip, error codes.
const NOT_OTP = /\b(promo|coupon|discount|gift card|referral|tracking|zip|postal|area code|dress code|tax code|source code|error code|qr code|code review|% off)\b/i;

function looksLikeCode(s: string): boolean {
  const bare = s.replace(/[\s-]/g, "");
  if (bare.length < 4 || bare.length > 10) return false;
  if (!/\d/.test(bare)) return false; // codes nearly always contain a digit; avoids grabbing words
  if (/^(19|20)\d{2}$/.test(bare)) return false; // a year
  return true;
}

function extractCode(s: string): string | null {
  // "code: 442-873", "code is 123456", "verification code 8F3K2Q", "Your code - 1234"
  const near = s.match(/\b(?:code|passcode|otp|pin)\b(?:\s+(?:is|was))?\s*[:#\-–—]?\s*([A-Z0-9]{3,5}[- ][A-Z0-9]{3,5}|[A-Z0-9]{4,10})\b/i);
  if (near && looksLikeCode(near[1])) return near[1];
  // "123456 is your verification code"
  const before = s.match(/\b([A-Z0-9]{3,5}[- ][A-Z0-9]{3,5}|\d{4,8})\b\s+is\s+your\b/i);
  if (before && looksLikeCode(before[1])) return before[1];
  // A lone 3-3 / 6-digit number in a message that's clearly about a code.
  const lone = s.match(/\b(\d{3}[- ]\d{3}|\d{6})\b/);
  if (lone && looksLikeCode(lone[1])) return lone[1];
  return null;
}

/** "Hover <help@hover.com>" -> "Hover"; "noreply@accounts.example.com" -> "Example". */
export function senderName(from: string): string {
  const name = from.replace(/<[^>]*>/g, "").replace(/["']/g, "").trim();
  if (name && !name.includes("@")) return name.slice(0, 40);
  const domain = (from.match(/@([^>\s]+)/)?.[1] ?? "").toLowerCase().split(".");
  const core = domain.length >= 2 ? domain[domain.length - 2] : domain[0] ?? "";
  return core ? core[0].toUpperCase() + core.slice(1) : "A service";
}

export function detectOtp(item: { from: string; subject?: string; text: string }): Otp | null {
  const subject = item.subject ?? "";
  const all = `${subject}\n${item.text}`;
  if (NOT_OTP.test(subject)) return null;
  const service = senderName(item.from);
  if (CODE_WORD.test(all) && CONTEXT.test(all)) {
    const code = extractCode(subject) ?? extractCode(item.text);
    // Without a code we need the subject itself to say it's a code, so "security alert" mail doesn't slip in.
    if (code || (CODE_WORD.test(subject) && CONTEXT.test(subject))) return { code, service, kind: "code" };
  }
  if (LINK.test(subject)) return { code: null, service, kind: "link" };
  if (RESET.test(subject) || (RESET.test(item.text.slice(0, 400)) && /\breset\b/i.test(subject))) return { code: null, service, kind: "reset" };
  return null;
}

/** The alert line. Shows the code so Kevin can type it straight from the lock screen. */
export function otpLine(o: Otp): string {
  if (o.kind === "link") return `${o.service} sign-in link is in your inbox`;
  if (o.kind === "reset") return `${o.service} password reset link is in your inbox`;
  return o.code ? `${o.service} code: ${o.code}` : `${o.service} sent a sign-in code`;
}
