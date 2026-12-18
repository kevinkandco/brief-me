import postgres from "postgres";

declare global {
  // eslint-disable-next-line no-var
  var __bmSql: ReturnType<typeof postgres> | undefined;
}

/** One pooled connection per server instance. DATABASE_URL points at the Supabase transaction pooler. */
export function sql() {
  if (!globalThis.__bmSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL must be set");
    globalThis.__bmSql = postgres(url, { ssl: process.env.DATABASE_SSL === "off" ? false : "require", prepare: false, max: 8, idle_timeout: 20, connect_timeout: 10 });
  }
  return globalThis.__bmSql;
}

export const USER_ID = "me";

export type Loop = {
  id: string;
  kind: "you_owe" | "they_owe" | "prep" | "fyi";
  title: string;
  why: string | null;
  counterparty: string | null;
  source: string | null;
  source_url: string | null;
  dedupe_key: string | null;
  status: "open" | "waiting" | "snoozed" | "closed" | "dropped";
  urgency: "now" | "today" | "later";
  due_at: Date | null;
  briefs_seen: number;
  first_seen_at: Date;
  last_seen_at: Date;
  closed_at: Date | null;
  closed_reason: string | null;
};

export type Brief = {
  id: string;
  kind: string;
  headline: string | null;
  body_md: string;
  spoken_text: string | null;
  has_audio: boolean;
  stats: Record<string, number>;
  created_at: Date;
};

export type EventRow = {
  id: string;
  type: "would_interrupt" | "notified" | "draft" | "handled" | "missed" | "run";
  loop_id: string | null;
  summary: string;
  reason: string | null;
  source: string | null;
  source_url: string | null;
  model: string | null;
  grade: "right" | "wrong" | null;
  grade_note: string | null;
  created_at: Date;
};

export type Profile = {
  user_id: string;
  display_name: string | null;
  judgment_md: string;
  mode: string | null;
  mode_until: Date | null;
  shadow_mode: boolean;
  shadow_started_at: Date;
  cooldown_minutes: number;
  last_notified_at: Date | null;
  last_run_at: Date | null;
  brief_schedule?: BriefSchedule | null;
  later_defaults?: Partial<import("./later").LaterDefaults> | null;
  /** Settings › Focus (migration 0028): what "next focus" means for things you mark in triage. */
  focus_prefs?: Partial<import("./nextfocus").FocusPrefs> | null;
  /** Minutes before a call with prep that Focus switches to the prep view; null = off (migration 0019). */
  prep_lead_min?: number | null;
};
export type BriefSchedule = { mode: "set" | "calendar"; morning: string; evening: string | null; weekends: boolean };

export async function getProfile(): Promise<Profile> {
  const [p] = await sql()<Profile[]>`select * from profiles where user_id = ${USER_ID}`;
  if (!p) throw new Error("profile missing");
  return p;
}

/** Mode with expiry applied: a mode whose end time has passed counts as available. */
export function activeMode(p: Profile): string | null {
  if (!p.mode) return null;
  if (p.mode_until && new Date(p.mode_until).getTime() < Date.now()) return null;
  return p.mode;
}

export const RANK = { now: 0, today: 1, later: 2 } as const;
