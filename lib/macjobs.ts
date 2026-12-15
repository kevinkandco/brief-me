import { sql, USER_ID } from "./db";
import { unescapeMd } from "./unescape";
import { getIntegration, saveIntegration } from "./realtime";
import { isOnline, macName, type Machine, type PlaceUse } from "./placeline";
import type { Plan } from "./handoff";

/**
 * Hand-offs that run on one of Kevin's Macs (Paper "Run on your Mac (Dec 14)" Pb1J). Kevin said yes to Sunsama's idea
 * of a machine + folder + model per agent setup, without its harness words (Mode, Effort, Fast mode, Ultracode).
 *
 * The Brief Me Mac app does the work itself: it says hello every few minutes (its name and the folders Claude Code has
 * worked in on it, from ~/.claude/projects), asks for a job every 20 seconds, runs `claude -p` in the chosen folder with
 * Kevin's own sign-in and the chosen model, and reports the steps and the final result back here. No Remote Control
 * session has to be open per folder, and the run uses his Claude plan rather than Brief Me's API budget.
 * Macs are stored in integrations 'claude_machines'; the job is the dispatch itself (plan.place.runs = 'mac').
 */

type Folder = { path: string; at: string };

export async function machines(): Promise<Machine[]> {
  return (await getIntegration<{ machines?: Machine[] }>("claude_machines").catch(() => null))?.machines ?? [];
}

async function touch(id: string, patch: Partial<Machine> = {}) {
  const all = await machines();
  const prev = all.find((m) => m.id === id);
  const next: Machine = {
    id,
    name: String(patch.name ?? prev?.name ?? "Mac").slice(0, 80),
    folders: patch.folders ?? prev?.folders ?? [],
    seen_at: new Date().toISOString(),
    runs: patch.runs ?? prev?.runs ?? true,
  };
  await saveIntegration("claude_machines", { machines: [next, ...all.filter((m) => m.id !== id)].slice(0, 10) });
  return next;
}

const cleanId = (s: unknown) => (typeof s === "string" && /^[\w-]{8,64}$/.test(s) ? s : null);

/** The Mac app says who it is and where Claude Code has worked on it. */
export async function hello(body: { id?: unknown; name?: unknown; folders?: unknown; runs?: unknown }) {
  const id = cleanId(body.id);
  if (!id) return { ok: false as const, error: "bad id" };
  const folders = (Array.isArray(body.folders) ? body.folders : [])
    .map((f) => (f && typeof f === "object" ? (f as Folder) : null))
    .filter((f): f is Folder => !!f && typeof f.path === "string" && f.path.startsWith("/"))
    .map((f) => ({ path: f.path.slice(0, 300), at: typeof f.at === "string" ? f.at : new Date().toISOString() }))
    .slice(0, 40);
  const m = await touch(id, { name: typeof body.name === "string" ? body.name : undefined, folders, runs: body.runs !== false });
  // A Mac that's back picks up whatever waited for it; tell the rows it's starting.
  await sql()`update dispatches set progress = ${`Starting on ${macName(m.name)}`}, plan = plan #- '{place,waiting}'
    where user_id = ${USER_ID} and status = 'queued' and plan->'place'->>'runs' = 'mac' and plan->'place'->>'machine_id' = ${id}
    and plan->'place' ? 'waiting'`.catch(() => null);
  return { ok: true as const };
}

/** The Mac app asks for work: claim the oldest queued job for this Mac. */
export async function claim(machineId: string) {
  const id = cleanId(machineId);
  if (!id) return null;
  const m = await touch(id);
  if (!m.runs) return null;
  const db = sql();
  const [d] = await db<{ id: string; task: string; plan: Plan }[]>`
    update dispatches set status = 'running', started_at = now(), progress = ${`Started on ${macName(m.name)}`}, plan = plan #- '{place,waiting}'
    where id = (
      select id from dispatches where user_id = ${USER_ID} and status = 'queued'
        and plan->'place'->>'runs' = 'mac' and plan->'place'->>'machine_id' = ${id}
      order by created_at limit 1 for update skip locked)
    returning id, task, plan`;
  if (!d) return null;
  const place = d.plan.place!;
  // A reply to an earlier round on this same Mac continues that Claude Code session.
  let resume: string | null = null;
  if (d.plan.follow_of) {
    const [prev] = await db<{ s: string | null }[]>`
      select plan->'mac'->>'session' as s from dispatches where id = ${d.plan.follow_of} and user_id = ${USER_ID} and plan->'mac'->>'machine' = ${id}`;
    resume = prev?.s ?? null;
  }
  const session = resume ?? d.id;
  await db`update dispatches set session_id = ${session}, plan = plan || ${db.json({ mac: { machine: id, session, folder: place.folder } } as never)} where id = ${d.id}`;
  return { id: d.id, prompt: d.task, folder: place.folder, model: place.model === "opus" ? "opus" : "sonnet", session: resume ? null : d.id, resume };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Reads the final message the Mac prompt asks for (lib/handoff.ts MAC WHEN DONE). Anything missing falls back to the plain text. */
export function readFinal(text: string) {
  const [head, ...rest] = text.split(/^---\s*$/m);
  const field = (k: string) => head.match(new RegExp(`^${k}:\\s*(.+)$`, "mi"))?.[1]?.trim() || null;
  const link = field("LINK");
  const body = rest.join("---").trim();
  return {
    result: field("RESULT") ?? clip(text.trim().split("\n").find((l) => l.trim()) ?? "Finished.", 400),
    url: link && /^https?:\/\//.test(link) ? link : null,
    user_part: field("YOUR PART"),
    title: field("TITLE"),
    body: body || (field("RESULT") ? null : text.trim()) || null,
  };
}

/** Steps and the end of a Mac run. Claude may already have recorded its own result with dispatch_update; that wins. */
export async function report(dispatchId: string, ev: { event?: string; text?: string; step?: number; ok?: boolean; error?: string; session_id?: string }) {
  if (!/^[0-9a-f-]{36}$/.test(dispatchId)) return { ok: false };
  const db = sql();
  if (ev.event === "progress") {
    await db`update dispatches set progress = ${clip(String(ev.text ?? ""), 200)}, steps_done = coalesce(${typeof ev.step === "number" ? ev.step : null}, steps_done)
      where id = ${dispatchId} and user_id = ${USER_ID} and status = 'running'`;
    return { ok: true };
  }
  if (ev.event !== "done") return { ok: false };
  if (ev.session_id && /^[0-9a-f-]{36}$/.test(ev.session_id)) {
    await db`update dispatches set session_id = ${ev.session_id}, plan = jsonb_set(plan, '{mac,session}', to_jsonb(${ev.session_id}::text)) where id = ${dispatchId} and user_id = ${USER_ID} and plan ? 'mac'`.catch(() => null);
  }
  if (!ev.ok) {
    await db`update dispatches set status = 'failed', finished_at = now(), error = ${clip(ev.error || "Claude Code stopped on the Mac", 400)}
      where id = ${dispatchId} and user_id = ${USER_ID} and status = 'running'`;
    return { ok: true };
  }
  const f = readFinal(String(ev.text ?? ""));
  const [d] = await db<{ loop_id: string | null; steps: number }[]>`
    update dispatches set status = 'done', finished_at = now(), result = ${clip(f.result, 600)}, result_url = coalesce(${f.url}, result_url),
      result_title = coalesce(${f.title}, result_title), result_body = coalesce(${unescapeMd(f.body) ?? null}, result_body),
      result_body_at = case when ${f.body}::text is not null then now() else result_body_at end,
      user_part = coalesce(${f.user_part}, user_part), steps_done = coalesce(jsonb_array_length(plan->'steps'), steps_done)
    where id = ${dispatchId} and user_id = ${USER_ID} and status = 'running'
    returning loop_id, coalesce(jsonb_array_length(plan->'steps'), 0) as steps`;
  if (!d) return { ok: true }; // Claude already recorded it (or it was cancelled)
  await (await import("./taskhand")).queueAttach(dispatchId).catch(() => null);
  if (d.loop_id) {
    await db`update loops set status = 'open', snooze_until = null, urgency = case when urgency = 'later' then 'today' else urgency end,
      context = coalesce(context, '{}'::jsonb) || ${db.json({ change: `Claude Code finished: ${f.result}`, change_at: new Date().toISOString(), claude_question: /^\s*Question:/i.test(f.user_part ?? "") })}
      where id = ${d.loop_id}`;
  }
  return { ok: true };
}

/**
 * Starting a Mac job (from lib/opencheck.ts fireAgent). The Mac app picks it up within 20 seconds when that Mac is on.
 * When it's off: run in the cloud if the project says so, else wait and say so on the row (with another Mac that's on).
 * Returns "mac" (it'll run there, now or later) or "cloud" (switched; the caller starts it in the cloud).
 */
export async function routeMacJob(dispatchId: string): Promise<"mac" | "cloud"> {
  const db = sql();
  const [d] = await db<{ plan: Plan; loop_id: string | null }[]>`select plan, loop_id from dispatches where id = ${dispatchId} and user_id = ${USER_ID} and status = 'queued'`;
  const place = d?.plan?.place;
  if (!d || !place || place.runs !== "mac" || !place.machine_id) return "cloud";
  const all = await machines();
  const m = all.find((x) => x.id === place.machine_id);
  if (isOnline(m) && m!.runs) {
    await db`update dispatches set progress = ${`Starting on ${macName(m!.name)}`} where id = ${dispatchId}`;
    return "mac";
  }
  if (place.offline === "cloud") {
    await moveTo(dispatchId, "cloud", `${macName(place.machine_name)} was off, so this ran in the cloud`);
    return "cloud";
  }
  const alt = all.find((x) => x.id !== place.machine_id && isOnline(x) && x.runs) ?? null;
  const waiting = { since: new Date().toISOString(), alt: alt ? { id: alt.id, name: macName(alt.name) } : null };
  await db`update dispatches set progress = ${`Starts when your ${macName(place.machine_name)} is on`}, plan = jsonb_set(plan, '{place,waiting}', ${db.json(waiting as never)}) where id = ${dispatchId}`;
  return "mac";
}

/** "Run it on Mac Studio instead" / "Run it in the cloud instead" on a job waiting for an off Mac. */
export async function moveTo(dispatchId: string, to: string, note?: string): Promise<{ ok: boolean; where?: string }> {
  const db = sql();
  const [d] = await db<{ plan: Plan; loop_id: string | null }[]>`select plan, loop_id from dispatches where id = ${dispatchId} and user_id = ${USER_ID} and status = 'queued'`;
  if (!d?.plan?.place) return { ok: false };
  const prev = d.plan.place;
  let place: PlaceUse;
  if (to === "cloud") {
    const { getPlaces } = await import("./places");
    const { seen } = await getPlaces();
    place = { ...prev, runs: "cloud", env_id: seen?.envs?.find((e) => e.kind === "anthropic_cloud")?.id ?? null, env_name: null, machine_id: null, machine_name: null, waiting: null };
  } else {
    const m = (await machines()).find((x) => x.id === to);
    if (!m) return { ok: false };
    // Same folder name on the other Mac if Claude Code has worked there; otherwise the same path.
    const same = m.folders.find((f) => f.path.split("/").pop() === prev.folder?.split("/").pop())?.path ?? prev.folder ?? null;
    place = { ...prev, runs: "mac", machine_id: m.id, machine_name: m.name, folder: same, env_name: same?.split("/").pop() ?? null, waiting: null };
  }
  const { composePrompt } = await import("./handoff");
  const plan: Plan = { ...d.plan, place };
  await db`update dispatches set plan = ${db.json(plan as never)}, task = ${composePrompt(plan, dispatchId, d.loop_id)}, progress = ${note ?? null} where id = ${dispatchId}`;
  return { ok: true, where: to === "cloud" ? "cloud" : macName(place.machine_name) };
}

/** Is this Claude Code session one the Mac app started for a hand-off? Its hooks are the job's own, not a new item. */
export async function isJobSession(sessionId: string | null | undefined): Promise<boolean> {
  if (!sessionId) return false;
  const [r] = await sql()<{ id: string }[]>`select id from dispatches where user_id = ${USER_ID} and plan->'mac'->>'session' = ${sessionId} limit 1`.catch(() => []);
  return !!r;
}
