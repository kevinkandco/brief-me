"use server";

import { revalidatePath } from "next/cache";
import { sql, USER_ID } from "@/lib/db";
import { calendars, calKey, saveChoice, saveTargets, type Choice } from "@/lib/calprefs";

/** Settings › Calendars: busy, show or off for one calendar. Applies everywhere on the next page load. */
export async function setCalendarChoice(key: string, choice: Choice) {
  if (!["busy", "show", "off"].includes(choice)) return { ok: false as const };
  const { cals } = await calendars();
  const cal = cals.find((c) => calKey(c) === key);
  if (!cal) return { ok: false as const };
  await saveChoice(key, choice);
  // A calendar that no longer counts takes its open meeting prep with it. The calendar listener writes it
  // again on its next read if you turn the calendar back to busy.
  if (choice !== "busy") {
    await sql()`update loops set status = 'closed', closed_reason = 'Calendar no longer counts as busy', closed_at = now()
      where user_id = ${USER_ID} and dedupe_key like 'cal:%' and kind = 'prep' and status in ('open','snoozed') and context->>'cal' = ${cal.id}`.catch(() => {});
    await sql()`insert into integrations (user_id, provider, data) values (${USER_ID}, 'calsync', '{"at":0}'::jsonb)
      on conflict (user_id, provider) do update set data = integrations.data || '{"at":0,"hash":""}'::jsonb`.catch(() => {});
  } else {
    await sql()`update integrations set data = data || '{"at":0,"hash":""}'::jsonb where user_id = ${USER_ID} and provider = 'calsync'`.catch(() => {});
  }
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/** Settings › Calendars › Block it puts busy time on. Blocks already held stay where they are. */
export async function setBlockTargets(keys: string[]) {
  const { cals } = await calendars();
  const ok = new Set(cals.filter((c) => c.canWrite && c.choice !== "off").map(calKey));
  await saveTargets(keys.filter((k) => ok.has(k)));
  revalidatePath("/settings");
  return { ok: true as const };
}
