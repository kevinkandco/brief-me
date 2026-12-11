import type { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "./db";

/** The Mac's hook token (app_secrets 'claude_hook_token'), sent as x-hook-token. */
export async function hookAuthed(req: NextRequest): Promise<boolean> {
  const got = req.headers.get("x-hook-token") ?? "";
  const [row] = await sql()<{ value: string }[]>`select value from app_secrets where key = 'claude_hook_token'`.catch(() => []);
  return !!row && got.length === row.value.length && timingSafeEqual(Buffer.from(got), Buffer.from(row.value));
}
