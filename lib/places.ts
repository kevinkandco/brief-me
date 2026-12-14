import { getIntegration, saveIntegration } from "./realtime";
import { baseName, folderOf, type Env, type Machine, type Place, type Places, type PlaceUse } from "./placeline";
export * from "./placeline";

/**
 * Where Claude works (Paper Pa1A, F and G). Kevin, Dec 11: "notice how claude is attempting to work on 'aunt
 * marge gift shortlist' in the brief me folder? this is the issue we're trying to avoid."
 *
 * Each project says where its hand-offs run (the plain cloud, or a folder on the Mac through a Remote Control
 * environment), which repo code goes to (or none), and which connectors Claude may read. A hand-off takes the
 * first project whose words match the task's project/channel, topic or title. Anything that matches nothing
 * runs in the plain cloud and only opens a repo the item itself links to. Stored in integrations
 * ('claude_places'), so there's no migration. The check-in reports the environments and connectors it can see
 * (MCP places_seen), which is where the connector choices come from.
 *
 * Dec 14 (Paper "Run on your Mac" Pb1J): a project can also run on one of Kevin's Macs (runs "mac" + machine +
 * folder), where the Brief Me app runs Claude Code itself with his own sign-in, plus a model (Sonnet or Opus) and
 * what to do when that Mac is off (wait, or use the cloud). Macs report themselves in integrations 'claude_machines'.
 */

export const SEED: Place[] = [
  { id: "personal", name: "Personal", match: ["admin", "home", "family", "personal", "errands", "gift", "birthday", "kids"], runs: "cloud", repo: null, reads: null },
  { id: "brief-me", name: "Brief Me", match: ["brief me", "brief-me"], runs: "cloud", repo: "kevinkandco/brief-me", reads: null },
];

export async function getPlaces(): Promise<Places> {
  const [saved, macs] = await Promise.all([
    getIntegration<Places>("claude_places").catch(() => null),
    getIntegration<{ machines?: Machine[] }>("claude_machines").catch(() => null),
  ]);
  return { projects: saved?.projects?.length ? saved.projects : SEED, seen: saved?.seen ?? null, machines: macs?.machines ?? [] };
}

export async function savePlaces(projects: Place[]) {
  const clean = projects.slice(0, 30).map((p, i) => ({
    id: (p.id || `p${Date.now().toString(36)}${i}`).slice(0, 40),
    name: String(p.name || "Untitled").trim().slice(0, 60),
    match: [...new Set((p.match ?? []).map((m) => String(m).trim().toLowerCase()).filter(Boolean))].slice(0, 20),
    runs: p.runs || "cloud",
    repo: p.repo && /^[\w.-]+\/[\w.-]+$/.test(p.repo.trim()) ? p.repo.trim() : null,
    reads: Array.isArray(p.reads) ? p.reads.map(String).slice(0, 30) : null,
    machine: p.runs === "mac" && p.machine ? String(p.machine).slice(0, 60) : null,
    folder: p.runs === "mac" && p.folder?.trim() ? p.folder.trim().slice(0, 300) : null,
    model: p.model === "opus" ? "opus" as const : "sonnet" as const,
    offline: p.offline === "cloud" ? "cloud" as const : "wait" as const,
  }));
  await saveIntegration("claude_places", { projects: clean });
  return clean;
}

export async function saveSeen(envs: Env[], connectors: string[]) {
  await saveIntegration("claude_places", { seen: {
    envs: envs.slice(0, 30).map((e) => ({ id: String(e.id), name: String(e.name ?? e.id).slice(0, 80), kind: String(e.kind ?? "") })),
    connectors: [...new Set(connectors.map(String))].slice(0, 40),
    at: new Date().toISOString(),
  } });
}

const has = (hay: string, word: string) => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(hay);

/** The project a hand-off belongs to: the task's project/channel first, then its topic, then its title. */
export function matchPlace(places: Place[], item: { project?: string | null; topic?: string | null; title?: string | null }): Place | null {
  for (const field of [item.project, item.topic, item.title]) {
    const hay = (field ?? "").toLowerCase();
    if (!hay) continue;
    const hit = places.find((p) => p.match.some((m) => has(hay, m)));
    if (hit) return hit;
  }
  return null;
}

export function useOf(p: Place | null, envs: Env[] | undefined, linked: string | null, from?: PlaceUse["from"], machines?: Machine[]): PlaceUse {
  if (!p) return { id: null, name: "Not in a project", runs: "cloud", env_id: cloudEnv(envs), env_name: null, repo: linked, reads: null, from: from ?? "default", model: "sonnet" };
  const model = p.model === "opus" ? "opus" : "sonnet";
  if (p.runs === "mac") {
    // A Mac running the Brief Me app: it picks the job up itself (lib/macjobs.ts), so there's no environment.
    const m = machines?.find((x) => x.id === p.machine) ?? null;
    if (m && p.folder) {
      return {
        id: p.id, name: p.name, runs: "mac", env_id: null, env_name: baseName(p.folder), repo: p.repo, reads: p.reads, from: from ?? "project",
        machine_id: m.id, machine_name: m.name, folder: p.folder, model, offline: p.offline === "cloud" ? "cloud" : "wait",
      };
    }
  }
  const env = p.runs === "cloud" || p.runs === "mac" ? null : envs?.find((e) => e.id === p.runs) ?? null;
  return {
    id: p.id, name: p.name, runs: env ? "mac" : "cloud", env_id: env?.id ?? cloudEnv(envs), env_name: env ? folderOf(env) : null,
    repo: p.repo, reads: p.reads, from: from ?? "project", model,
  };
}
const cloudEnv = (envs: Env[] | undefined) => envs?.find((e) => e.kind === "anthropic_cloud")?.id ?? null;

export async function placeFor(item: { project?: string | null; topic?: string | null; title?: string | null }, linkedRepo: string | null): Promise<PlaceUse> {
  const { projects, seen, machines } = await getPlaces();
  return useOf(matchPlace(projects, item), seen?.envs, linkedRepo, undefined, machines);
}

