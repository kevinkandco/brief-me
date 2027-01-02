import { after, NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { pollAll } from "@/lib/gmail";
import { pollMissive, assignedSummary } from "@/lib/missive";
import { sendDue } from "@/lib/mail";
import { handleIncoming } from "@/lib/realtime";
import { gate } from "@/lib/gate";
import { delegateThreads, watchDelegates } from "@/lib/delegate";
import { tickWaiting } from "@/lib/checkback";
import { tickBack } from "@/lib/backwork";
import { pipeline } from "@/lib/pipeline";
import { syncCalendar } from "@/lib/calsync";
import { runJudge } from "@/lib/judge";
import { compileRules } from "@/lib/rules";
import { getIntegration, saveIntegration } from "@/lib/realtime";
import { syncProjectPRs } from "@/lib/projectprs";
import { noticeFlows } from "@/lib/workflows";
import { syncReading } from "@/lib/reading";
import { tickTasks } from "@/lib/sched";

export const dynamic = "force-dynamic";
// The jobs after the response read whole threads and write replies, which can take a couple of minutes.
export const maxDuration = 300;

// Notification emails from tools are pointers, not items. The hourly check-in folds them into the tool's item.
const POINTER = /notion\.so|notifications@github\.com|linear\.app|asana\.com/i;

/** Called every minute by pg_cron in Supabase with a token that only the database and the app know. */
export async function POST(req: NextRequest) {
  const got = req.headers.get("x-poll-token") ?? "";
  const [row] = await sql()<{ value: string }[]>`select value from app_secrets where key = 'poll_token'`;
  const ok = !!row && got.length === row.value.length && timingSafeEqual(Buffer.from(got), Buffer.from(row.value));
  if (!ok) return new NextResponse("forbidden", { status: 403 });
  const items = await pollAll();
  // Missive: mail that only lands there, teammates' comments, and new assignments (lib/missive.ts).
  items.push(...(await pollMissive().catch((e) => { console.error("missive", (e as Error).message); return []; })));
  let handled = 0;
  // Replies on a thread Kevin handed to someone are read by watchDelegates, not treated as new items.
  const handedOff = await delegateThreads().catch(() => new Set<string>());
  for (const it of items) {
    if (POINTER.test(it.from) || handedOff.has(it.dedupeKey)) continue;
    const r = await handleIncoming(it).catch((e) => { console.error("live", (e as Error).message); return null; });
    if (r) handled++;
  }
  // Hand-offs to people: read what came back and sort it (looks done / asked you / quiet).
  // Send later: emails Kevin scheduled from the composer go out at their minute.
  const scheduled = await sendDue().catch((e) => { console.error("scheduled", (e as Error).message); return 0; });
  const handoffs = await watchDelegates().catch((e) => { console.error("handoffs", (e as Error).message); return 0; });
  // Things you're waiting on: a date for each, a follow-up written before it comes back (lib/checkback.ts).
  after(() => tickWaiting().then(() => undefined).catch((e) => console.error("waiting", (e as Error).message)));
  // Claude's work with a date: outlines he didn't get to, and the alerts that go with one (lib/backwork.ts).
  after(() => tickBack().then(() => undefined).catch((e) => console.error("back to you", (e as Error).message)));
  // Your task list: edits you made there, and anything still to send (lib/tasklist.ts; itself every 3 minutes).
  after(() => import("@/lib/tasklist").then((m) => m.tickTaskList()).catch((e) => console.error("task list", (e as Error).message)));
  // Scheduled tasks: runs left waiting count as stopped, and the one alert a task can send (lib/sched.ts).
  after(() => tickTasks().catch((e) => console.error("scheduled tasks", (e as Error).message)));
  // Fire the check-in only when there's a reason (lib/gate.ts). Never let it break the poll.
  // Keep the "Assigned to you in Missive" count fresh (at most every 15 minutes, after the response).
  after(() => assignedSummary(true).then(() => undefined).catch((e) => console.error("missive assigned", (e as Error).message)));
  // PRs from threads in Kevin's other Claude projects (lib/projectprs.ts; itself throttled to every 10 minutes).
  after(() => syncProjectPRs().then(() => undefined).catch((e) => console.error("project prs", (e as Error).message)));
  // Newsletters for the Reading page (lib/reading.ts; itself throttled to every 5 minutes).
  after(() => syncReading().then(() => undefined).catch((e) => console.error("reading", (e as Error).message)));
  // Ways he keeps answering the same kind of email, offered as workflows (lib/workflows.ts; itself once a week).
  after(() => noticeFlows().then(() => undefined).catch((e) => console.error("workflows", (e as Error).message)));
  const checkin = await gate().catch((e) => ({ fire: false, why: `gate error: ${(e as Error).message.slice(0, 120)}` }));
  // Code-first pipeline (lib/pipeline.ts): calendar in code, rules refreshed a few times a day, and the batched
  // judge for whatever the sorter escalated. After the response, so the poll stays fast.
  const mode = await pipeline().catch(() => "agent" as const);
  if (mode !== "agent") {
    after(async () => {
      const r = (await getIntegration<{ at?: number }>("rules").catch(() => null)) ?? {};
      if (mode === "code" && (!r.at || Date.now() - r.at > 6 * 3600_000)) {
        await saveIntegration("rules", { at: Date.now() }).catch(() => {});
        await compileRules().catch((e) => console.error("rules", (e as Error).message));
      }
      await syncCalendar().catch((e) => console.error("calsync", (e as Error).message));
      await runJudge().catch((e) => console.error("judge", (e as Error).message));
    });
  }
  return NextResponse.json({ ok: true, seen: items.length, handled, scheduled, handoffs, checkin, pipeline: mode });
}
