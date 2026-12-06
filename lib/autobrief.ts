import { after } from "next/server";
import { sql, USER_ID, activeMode, getProfile } from "./db";
import { endAway } from "./away";
import { composeBriefIfChanged } from "./compose";

/**
 * Auto-refresh the brief whenever Kevin comes back online:
 *  - "back":  he ended Away/Focus/Offline/Vacation ("I'm back", "End focus", ...)
 *  - "open":  he opened the app, or came back to it after it sat in the background
 *  - "expired": a timed mode ran out while the app was open
 *  - "check": a check-in fired on open just landed with whatever came in
 * A new brief is only written (and voiced) when it would say something the latest one doesn't.
 */
export type AutoReason = "back" | "open" | "expired" | "check";
export type AutoResult = { state: "composed" | "unchanged" | "away" | "busy"; id?: string };

const CLAIM_SEC = 45; // two tabs, or open + check landing together, make one brief

export async function autoBrief(reason: AutoReason): Promise<AutoResult> {
  const db = sql();
  const p = await getProfile();
  if (p.mode && activeMode(p)) return { state: "away" };
  // A timed mode that ran out on its own: close it out the same way "I'm back" does.
  if (p.mode) await finishExpiredMode();

  const [claim] = await db<{ n: number }[]>`
    insert into events (user_id, type, summary) select ${USER_ID}, 'run', ${`auto-brief:${reason}`}
    where not exists (select 1 from events where user_id = ${USER_ID} and type = 'run' and summary like 'auto-brief:%'
                      and created_at > now() - make_interval(secs => ${CLAIM_SEC}))
    returning 1 as n`;
  // "I'm back" always gets its own look, even right after an open check.
  if (!claim && reason !== "back") return { state: "busy" };

  const id = await composeBriefIfChanged();
  if (!id) return { state: "unchanged" };
  after(async () => {
    const [b] = await sql()<{ spoken_text: string | null }[]>`select spoken_text from briefs where id = ${id}`;
    if (b?.spoken_text) {
      const { synthesize } = await import("./audio");
      await synthesize(id, b.spoken_text).catch((e) => console.error("auto brief audio", e));
    }
  });
  return { state: "composed", id };
}

/** Clear an expired mode and end its away session at the planned time. Slack's status and snooze already expired on their own. */
async function finishExpiredMode() {
  const db = sql();
  const [cleared] = await db<{ n: number }[]>`
    update profiles set mode = null, mode_until = null
    where user_id = ${USER_ID} and mode is not null and mode_until is not null and mode_until < now() returning 1 as n`;
  if (cleared) await endAway();
}
