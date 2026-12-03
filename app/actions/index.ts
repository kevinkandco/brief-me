"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sql, USER_ID } from "@/lib/db";
import { COOKIE, keyMatches } from "@/lib/auth";

export async function login(formData: FormData) {
  const key = String(formData.get("key") ?? "");
  if (!keyMatches(key)) redirect("/login?error=1");
  (await cookies()).set(COOKIE, key, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 180, path: "/" });
  redirect("/");
}

export async function gradeEvent(formData: FormData) {
  const id = String(formData.get("id"));
  const grade = String(formData.get("grade"));
  if (grade !== "right" && grade !== "wrong") return;
  const note = String(formData.get("note") ?? "").trim() || null;
  await sql()`update events set grade = ${grade}, grade_note = ${note}, graded_at = now() where id = ${id} and user_id = ${USER_ID}`;
  revalidatePath("/away");
  revalidatePath("/");
}

export async function closeLoop(formData: FormData) {
  const id = String(formData.get("id"));
  await sql()`update loops set status = 'closed', closed_reason = 'Marked done by you', closed_at = now() where id = ${id} and user_id = ${USER_ID}`;
  revalidatePath("/");
}

export async function reportMissed(formData: FormData) {
  const summary = String(formData.get("summary") ?? "").trim();
  if (!summary) return;
  await sql()`insert into events (user_id, type, summary, reason, grade, graded_at)
              values (${USER_ID}, 'missed', ${summary}, 'Reported by you', 'wrong', now())`;
  revalidatePath("/away");
}

export async function setMode(formData: FormData) {
  const mode = String(formData.get("mode") ?? "");
  const minutes = Number(formData.get("minutes") ?? 0);
  if (["focus", "away", "offline", "vacation"].includes(mode)) {
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null;
    await sql()`update profiles set mode = ${mode}, mode_until = ${until} where user_id = ${USER_ID}`;
  } else {
    await sql()`update profiles set mode = null, mode_until = null where user_id = ${USER_ID}`;
  }
  revalidatePath("/away");
  revalidatePath("/");
}

export async function saveProfile(formData: FormData) {
  const judgment = String(formData.get("judgment_md") ?? "");
  const shadow = formData.get("shadow_mode") === "on";
  const cooldown = Math.max(5, Number(formData.get("cooldown_minutes") ?? 30) || 30);
  await sql()`update profiles set judgment_md = ${judgment}, shadow_mode = ${shadow}, cooldown_minutes = ${cooldown} where user_id = ${USER_ID}`;
  revalidatePath("/settings");
  revalidatePath("/");
}
