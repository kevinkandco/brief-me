import { getVercelOidcToken } from "@vercel/oidc";

/**
 * First-pass sorting with a decision model (Jev by default) on Vercel AI Gateway.
 * Cheap, fast and calibrated: it returns probabilities, not prose. Claude still makes the
 * final call on anything urgent or uncertain, and writes the drafts and the brief.
 * Swap DECISION_MODEL to try a newer decision model without touching code.
 */
export const DECISION_MODEL = process.env.DECISION_MODEL ?? "typesafe-ai/jev";
const GATEWAY = "https://ai-gateway.vercel.sh/v1/decisions";

export const BUCKETS = [
  { value: "now", description: "A real person is blocked on the user, or money, legal or a customer is at risk today, or a meeting in the next 2 hours changed. Can't wait for the next brief." },
  { value: "today", description: "Needs a reply, decision, payment or action from the user soon, but nobody is hurt if it waits a few hours." },
  { value: "later", description: "Needs the user eventually (a bill due in weeks, a filing with lead time, a non-urgent request)." },
  { value: "fyi", description: "Real news from a real person or service worth knowing, with no action needed." },
  { value: "noise", description: "Newsletters, promotions, job alerts, social notifications, routine receipts and statements, automated notices that need nothing." },
] as const;

export type Bucket = (typeof BUCKETS)[number]["value"];

export const QUESTIONS = [
  { type: "choice", name: "bucket", instructions: "Given the user's profile and this item, how should a chief of staff file it?", choices: BUCKETS.map((b) => ({ ...b })) },
  { type: "predicate", name: "person_waiting", instructions: "Is a specific human (not an automated system) waiting on the user to reply, decide or act?" },
  { type: "predicate", name: "has_deadline", instructions: "Does the item state a real deadline or due date for the user?" },
];

export type ItemInput = { id: string; text: string };
export type Classification = {
  id: string;
  bucket: Bucket | null;
  confidence: number | null;
  probabilities: Record<string, number> | null;
  person_waiting: number | null;
  has_deadline: number | null;
  /** True when Claude should look closely: possibly urgent, or the model isn't sure. */
  escalate: boolean;
  cost_usd: number | null;
  error?: string;
};

async function authHeader() {
  const key = process.env.AI_GATEWAY_API_KEY;
  if (key) return `Bearer ${key}`;
  return `Bearer ${await getVercelOidcToken()}`;
}

type Answer = { type: string; name: string; choice?: string; confidence?: number; probabilities?: Record<string, number>; probability?: number };

export async function classifyOne(item: ItemInput, profile: string, auth: string, model = DECISION_MODEL): Promise<Classification> {
  const base: Classification = { id: item.id, bucket: null, confidence: null, probabilities: null, person_waiting: null, has_deadline: null, escalate: true, cost_usd: null };
  try {
    const res = await fetch(GATEWAY, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        input: `USER PROFILE\n${profile.slice(0, 6000)}\n\nITEM\n${item.text.slice(0, 20000)}`,
        questions: QUESTIONS,
        // Jev's only provider already has zero data retention and no training. Enforcing it at the
        // gateway needs a paid Vercel plan, so it is opt-in (DECISION_ZDR=1).
        ...(process.env.DECISION_ZDR === "1" ? { providerOptions: { gateway: { zeroDataRetention: true } } } : {}),
      }),
    });
    if (!res.ok) return { ...base, error: `${res.status} ${(await res.text()).slice(0, 200)}` };
    const data = (await res.json()) as { answers: Answer[]; provider_metadata?: { gateway?: { cost?: string } } };
    const by = Object.fromEntries(data.answers.map((a) => [a.name, a]));
    const bucket = (by.bucket?.choice as Bucket) ?? null;
    const confidence = by.bucket?.confidence ?? null;
    const pNowOrToday = (by.bucket?.probabilities?.now ?? 0) + (by.bucket?.probabilities?.today ?? 0);
    return {
      ...base,
      bucket,
      confidence,
      probabilities: by.bucket?.probabilities ?? null,
      person_waiting: by.person_waiting?.probability ?? null,
      has_deadline: by.has_deadline?.probability ?? null,
      escalate: bucket === "now" || (confidence ?? 0) < 0.7 || (bucket !== "noise" && pNowOrToday > 0.3),
      cost_usd: data.provider_metadata?.gateway?.cost ? Number(data.provider_metadata.gateway.cost) : null,
    };
  } catch (e) {
    return { ...base, error: (e as Error).message };
  }
}

export async function classifyItems(items: ItemInput[], profile: string, model = DECISION_MODEL): Promise<Classification[]> {
  const auth = await authHeader();
  const out: Classification[] = [];
  // Small batches keep us well inside gateway rate limits.
  for (let i = 0; i < items.length; i += 8) {
    out.push(...(await Promise.all(items.slice(i, i + 8).map((it) => classifyOne(it, profile, auth, model)))));
  }
  return out;
}
