"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

/**
 * End focus ▾ (Paper Pa1E E): leave straight to Away, with or without Claude keeping going.
 * "Back to my brief" stays the plain setMode("") form.
 */
export async function stepAwayNow(formData: FormData) {
  const keepGoing = formData.get("keep") === "1";
  const { stepAway } = await import("@/lib/leave");
  await stepAway({ keepGoing, how: "menu" });
  revalidatePath("/");
  revalidatePath("/away");
  redirect("/");
}

/** "Where you were" › Pick up here: Focus again on the same task, for the time that was left. */
export async function pickUpHere(formData: FormData) {
  const sessionId = String(formData.get("session") ?? "");
  const { resumeOffer, closeResume } = await import("@/lib/leave");
  const r = await resumeOffer();
  if (r && r.sessionId === sessionId) {
    await closeResume(sessionId, "resumed");
    const { startAway } = await import("@/lib/away");
    const { sql, USER_ID } = await import("@/lib/db");
    const until = new Date(Date.now() + r.left * 60_000);
    await sql()`update profiles set mode = 'focus', mode_until = ${until} where user_id = ${USER_ID}`;
    await startAway("focus", until);
    const { setWorking } = await import("@/lib/modes");
    await setWorking({ title: r.place.title, key: r.place.key ?? null, source: r.place.source ?? null, url: r.place.url ?? null, ...(r.place.key?.startsWith("own:") ? { own: true } : {}) });
  }
  revalidatePath("/");
  redirect("/");
}

/** "Where you were" › Brief: set the offer aside and open the brief. */
export async function skipResume(formData: FormData) {
  const sessionId = String(formData.get("session") ?? "");
  const { closeResume } = await import("@/lib/leave");
  if (sessionId) await closeResume(sessionId, "dismissed");
  revalidatePath("/");
  redirect("/brief?back");
}
