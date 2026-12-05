/**
 * Slack status + Do Not Disturb that follow Brief Me's modes.
 * Needs SLACK_USER_TOKEN (a user token with users.profile:write and dnd:write) in Vercel.
 * Without it, everything here is a quiet no-op.
 */
const STATUS: Record<string, { text: string; emoji: string }> = {
  focus: { text: "Focusing · Brief Me is watching my messages", emoji: ":dart:" },
  away: { text: "Away · back soon", emoji: ":crescent_moon:" },
  offline: { text: "Offline · Brief Me will reach me if it's urgent", emoji: ":no_bell:" },
  vacation: { text: "On vacation · Brief Me is watching my messages", emoji: ":palm_tree:" },
};

export const slackStatusReady = () => !!process.env.SLACK_USER_TOKEN;

async function call(method: string, body: Record<string, unknown>) {
  const token = process.env.SLACK_USER_TOKEN;
  if (!token) return { ok: false, error: "no_token" };
  const r = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!j?.ok) console.error("slack", method, j?.error ?? r?.status);
  return j ?? { ok: false };
}

/** Set status and snooze notifications until the mode ends (or for 12 hours when it has no end). */
export async function slackGoQuiet(mode: string, until: Date | null) {
  if (!slackStatusReady()) return;
  const s = STATUS[mode] ?? STATUS.focus;
  const end = until ?? new Date(Date.now() + 12 * 3600_000);
  const minutes = Math.max(1, Math.round((end.getTime() - Date.now()) / 60_000));
  await Promise.all([
    call("users.profile.set", { profile: { status_text: s.text, status_emoji: s.emoji, status_expiration: Math.floor(end.getTime() / 1000) } }),
    call("dnd.setSnooze", { num_minutes: minutes }),
  ]);
}

/** Clear status and end the snooze. */
export async function slackBack() {
  if (!slackStatusReady()) return;
  await Promise.all([
    call("users.profile.set", { profile: { status_text: "", status_emoji: "", status_expiration: 0 } }),
    call("dnd.endSnooze", {}),
  ]);
}

/** Whether the token can actually set status and DND (Slack lists granted scopes in a response header). */
export async function slackStatusCheck(): Promise<"ok" | "no_token" | "missing_scopes"> {
  const token = process.env.SLACK_USER_TOKEN;
  if (!token) return "no_token";
  const r = await fetch("https://slack.com/api/auth.test", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  const scopes = r?.headers.get("x-oauth-scopes") ?? "";
  return scopes.includes("users.profile:write") && scopes.includes("dnd:write") ? "ok" : "missing_scopes";
}
