import { z } from "zod";

const Env = z.object({
  API_URL: z.string().url().default("http://localhost:3000"),
  /** The team's API key. Read only on the server: pages and server actions call the API, the browser never does. */
  WEB_API_KEY: z.string().min(1).optional(),
});
const env = () => Env.parse({ API_URL: process.env.API_URL || undefined, WEB_API_KEY: process.env.WEB_API_KEY || undefined });

export const Id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const Verdict = z.enum(["correct", "partial", "incorrect"]);
export type Verdict = z.infer<typeof Verdict>;

export const EvalSetSchema = z.object({
  id: z.number(),
  name: z.string(),
  practiceArea: z.string(),
  description: z.string(),
  items: z.number(),
  createdAt: z.string(),
});
export const SetListSchema = z.object({ evalSets: z.array(EvalSetSchema) });

export const ItemListSchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      question: z.string(),
      context: z.string(),
      goldAnswer: z.string(),
      keyPoints: z.array(z.string()),
      citations: z.array(z.string()),
      tags: z.array(z.string()),
    }),
  ),
});

export const VendorSchema = z.object({ id: z.number(), name: z.string(), url: z.string().nullable(), createdAt: z.string() });
export const VendorListSchema = z.object({ vendors: z.array(VendorSchema) });

const RunBase = z.object({
  id: z.number(),
  setId: z.number(),
  setName: z.string(),
  vendorId: z.number(),
  vendorName: z.string(),
  label: z.string(),
  status: z.enum(["queued", "done"]),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export const RunListSchema = z.object({ runs: z.array(RunBase) });

export const SummarySchema = z.object({
  items: z.number(),
  pending: z.number(),
  errors: z.number(),
  ruled: z.number(),
  accuracy: z.number().nullable(),
  verdicts: z.object({ correct: z.number(), partial: z.number(), incorrect: z.number() }),
  citationRecall: z.number().nullable(),
  fabricatedAuthority: z.number(),
  reviewed: z.number(),
  awaitingReview: z.number(),
  judgeAgreement: z.number().nullable(),
  judgeAgreementOn: z.number(),
  p50LatencyMs: z.number().nullable(),
  byTag: z.array(z.object({ tag: z.string(), items: z.number(), accuracy: z.number() })),
});
export const RunSchema = RunBase.extend({ summary: SummarySchema });
export type Run = z.infer<typeof RunSchema>;

const RunItem = z.object({
  id: z.number(),
  itemId: z.number(),
  status: z.enum(["queued", "running", "done", "failed"]),
  question: z.string(),
  goldAnswer: z.string(),
  keyPoints: z.array(z.string()),
  citations: z.array(z.string()),
  tags: z.array(z.string()),
  answer: z.string().nullable(),
  answerCitations: z.array(z.string()),
  latencyMs: z.number().nullable(),
  citationRecall: z.number().nullable(),
  judge: z.object({ verdict: Verdict, keyPoints: z.array(z.boolean()), fabricatedAuthority: z.boolean(), reason: z.string() }).nullable(),
  judgeVerdict: Verdict.nullable(),
  flags: z.array(z.string()),
  reviewVerdict: Verdict.nullable(),
  reviewNote: z.string(),
  reviewedBy: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  error: z.string().nullable(),
});
export type RunItem = z.infer<typeof RunItem>;
export const RunItemsSchema = z.object({ items: z.array(RunItem) });
export const ReviewQueueSchema = z.object({ items: z.array(RunItem.extend({ runId: z.number(), vendorName: z.string() })) });

export const CompareSchema = z.object({
  runs: z.array(RunSchema),
  items: z.array(z.object({ itemId: z.number(), question: z.string(), verdicts: z.record(z.string(), z.string().nullable()) })),
});

const ErrorBody = z.object({
  error: z.string(),
  issues: z.object({ formErrors: z.array(z.string()), fieldErrors: z.record(z.string(), z.array(z.string())) }).optional(),
});

export class NotConfigured extends Error {}
export const configured = () => Boolean(env().WEB_API_KEY);

async function call(path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  const { API_URL, WEB_API_KEY } = env();
  if (!WEB_API_KEY) throw new NotConfigured("WEB_API_KEY is not set");
  return fetchImpl(new URL(path, API_URL), {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
    headers: { authorization: `Bearer ${WEB_API_KEY}`, "content-type": "application/json", ...init.headers },
  });
}

/** Server-side GET validated against the contract above, so API drift fails here, not as a broken page. Null on 404. */
export async function apiGet<T>(path: string, schema: z.ZodType<T>, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  const res = await call(path, {}, fetchImpl);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

/** Server-side POST for server actions. A 4xx comes back as its message so the form can show it; 5xx throws. */
export async function apiPost(
  path: string,
  body: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const res = await call(path, { method: "POST", body: JSON.stringify(body) }, fetchImpl);
  if (res.ok) return { ok: true, data: res.status === 204 ? null : await res.json() };
  if (res.status >= 500) throw new Error(`API ${res.status} for ${path}`);
  const parsed = ErrorBody.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return { ok: false, error: `Request failed (${res.status})` };
  // A validation 400 names the fields at fault, e.g. "items.0.question: Too small".
  const { error, issues } = parsed.data;
  const details = [...(issues?.formErrors ?? []), ...Object.entries(issues?.fieldErrors ?? {}).map(([f, ms]) => `${f}: ${ms.join(", ")}`)];
  return { ok: false, error: details.length ? details.join("; ") : error };
}
