/**
 * Replying to an address nobody reads (Paper "Replying to a no-reply address (Dec 22)", Pa28).
 * When an email comes from a no-reply address, the reply goes to the real one the email itself gives: its Reply-To,
 * or the address behind its own Reply button. When it gives neither, To stays empty and Kevin says who it's for.
 * Shared by the Gmail composer, the Missive reply box and one-tap Send.
 */

/** What the reply box says under To. addr is the one that doesn't take replies. */
export type NoReply = { addr: string; found: "header" | "button" | null; /** The address we put in To instead. */ to: string | null };

type Person = { name?: string | null; address?: string | null };
const low = (s?: string | null) => (s ?? "").trim().toLowerCase();
const EMAIL = /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/;

/** noreply@, mail-no-reply@, do_not_reply+123@, and octocat@users.noreply.github.com. */
export function isNoReply(address?: string | null) {
  const [local, domain] = low(address).split("@");
  return !!domain && (/no[._-]?reply|(do|does)[._-]?not[._-]?reply|dont[._-]?reply/.test(local) || /(^|\.)no-?reply\./.test(domain));
}

const decode = (s: string) => s.replace(/&nbsp;|&#160;/gi, " ").replace(/&#64;|&#x40;/gi, "@").replace(/&amp;/gi, "&").replace(/&#0?39;|&rsquo;|&#8217;/gi, "'");

/**
 * The address behind the email's own Reply button: a mailto link whose words say reply or respond. Other mailto links
 * (support, unsubscribe, a signature) are left alone, and two different answers count as none, so this never guesses.
 */
export function replyButton(html: string | null | undefined, own: string[] = []): string | null {
  const mine = new Set(own.map(low));
  const found = new Set<string>();
  for (const m of (html ?? "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const url = decode(href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim();
    if (!/^mailto:/i.test(url)) continue;
    const said = [...`${m[1]} ${m[2]}`.matchAll(/\b(?:alt|title|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((x) => x[1] ?? x[2]);
    const words = decode([m[2].replace(/<[^>]*>/g, " "), ...said].join(" "));
    if (!/\b(reply|respond)\b/i.test(words) || /\b(not|don't|unsubscribe)\b/i.test(words)) continue;
    let a = url.slice(7).split("?")[0];
    try { a = decodeURIComponent(a); } catch { /* as it is */ }
    a = low(a);
    if (EMAIL.test(a) && !isNoReply(a) && !mine.has(a)) found.add(a);
  }
  return found.size === 1 ? [...found][0] : null;
}

/** The sender's name goes with the button's address only when the address looks like theirs. */
const named = (name: string | null | undefined, address: string) =>
  (name && low(name).split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && address.split("@")[0].includes(w)) ? name : null);

/** Who a reply goes to. body is only asked for when both From and Reply-To are no-reply addresses. */
export async function replyTarget(m: { from: Person[]; replyTo: Person[]; body: () => Promise<string | null | undefined>; own?: string[] }): Promise<{ to: Person[]; noReply: NoReply | null }> {
  const asked = m.replyTo.filter((p) => p.address);
  const usual = asked.length ? asked : m.from;
  const dead = (list: Person[]) => list.find((p) => isNoReply(p.address))?.address ?? null;
  const live = usual.filter((p) => !isNoReply(p.address));
  const addr = dead(m.from) ?? dead(usual);
  if (!addr) return { to: usual, noReply: null };
  if (live.length) return { to: live, noReply: { addr, found: "header", to: low(live[0].address) } };
  const b = replyButton(await m.body().catch(() => null), m.own);
  if (b) return { to: [{ name: named(m.from[0]?.name, b), address: b }], noReply: { addr, found: "button", to: b } };
  return { to: [], noReply: { addr, found: null, to: null } };
}

/** The one line under To, for as long as it's true: it goes once Kevin picks someone else. */
export function noReplyLine(n: NoReply | null | undefined, to: string[]): string | null {
  if (!n) return null;
  if (!to.length) return `${n.addr} doesn't take replies. Add who this should go to.`;
  if (!n.to || !to.some((a) => low(a).includes(n.to!))) return null;
  return `${n.addr} doesn't take replies. ${n.found === "button" ? "This address is from the email's own Reply button." : "This is the reply address the email gives."}`;
}
