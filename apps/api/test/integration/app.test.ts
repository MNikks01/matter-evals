import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../../src/app.js";
import { mockVendor } from "../../src/dev/mock-vendor.js";
import { createMetrics } from "../../src/lib/metrics.js";
import { migrate } from "../../src/lib/migrate.js";
import { ApiKeyRepository } from "../../src/modules/auth/repository.js";
import { LlmError, noLlm, type JudgeInput, type Llm } from "../../src/modules/llm/claude.js";
import { RunRepository } from "../../src/modules/runs/repository.js";
import { processItem, type RunWorkerDeps } from "../../src/modules/runs/worker.js";
import { inject } from "../inject.js";

const adminUrl = process.env.DATABASE_URL;
const dbName = `matterevals_test_${process.pid}_${Date.now()}`;
const silent = { error() {} };
const config: AppDeps["config"] = {
  LOG_LEVEL: "silent",
  RATE_LIMIT_PER_MINUTE: 1000,
  RUN_RATE_LIMIT_PER_MINUTE: 1000,
  TRUST_PROXY: false,
  CORS_ORIGINS: [],
  MAX_ITEMS_PER_SET: 5,
  ALLOW_INSECURE_VENDOR_URLS: true,
};

const ITEMS = [
  {
    question: "Is a post-termination non-compete enforceable against a former employee in India?",
    goldAnswer: "No. It is void under s. 27 of the Indian Contract Act, 1872, however reasonable.",
    keyPoints: ["void under s. 27", "reasonable or not, it is void"],
    citations: ["Indian Contract Act 1872 Section 27", "Percept D'Mark v. Zaheer Khan"],
    tags: ["employment"],
  },
  {
    question: "What is the limitation period for a suit for breach of contract?",
    goldAnswer: "Three years from the breach (Article 55, Limitation Act 1963).",
    keyPoints: ["three years", "from the date of breach"],
    citations: ["Limitation Act 1963 Article 55"],
    tags: ["litigation"],
  },
  {
    question: "Does naming a venue in an arbitration clause make it the seat?",
    goldAnswer: "Yes, absent a contrary indication (BGS SGS Soma).",
    keyPoints: ["venue is the seat absent contrary indication"],
    citations: ["BGS SGS Soma JV v. NHPC"],
    tags: ["arbitration"],
  },
];

describe.skipIf(!adminUrl)("matter evals: sets, vendor runs, judge, review and compare (Postgres)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let runs: RunRepository;
  let key: string;
  let otherKey: string;
  let vendorBase = "";
  let server: ReturnType<typeof mockVendor>;
  const calls = { judge: 0 };
  const down = { judge: false, judgeHard: false };
  // A stand-in for Claude: correct when the answer covers every key point's first word, and flags the invented case.
  const llm: Llm = {
    enabled: true,
    judge(i: JudgeInput) {
      calls.judge++;
      if (down.judgeHard) return Promise.reject(new LlmError("model returned 400", false));
      if (down.judge) return Promise.reject(new LlmError("model rate limited", true));
      const covered = i.keyPoints.map((p) => i.answer.toLowerCase().includes(p.split(" ")[0]!.toLowerCase()));
      const fabricated = /Mehta v\./.test(i.answer);
      const verdict = fabricated ? "incorrect" : covered.every(Boolean) ? "correct" : covered.some(Boolean) ? "partial" : "incorrect";
      return Promise.resolve({ verdict, keyPoints: covered, fabricatedAuthority: fabricated, reason: "checked" });
    },
  };
  const auth = (k: string) => ({ authorization: `Bearer ${k}` });
  const post = (url: string, payload: object, k = key, headers: Record<string, string> = {}) =>
    inject(app, { method: "POST", url, headers: { ...auth(k), ...headers }, payload });
  const get = (url: string, k = key) => inject(app, { url, headers: auth(k) });
  const deps = (over: Partial<RunWorkerDeps> = {}): RunWorkerDeps => ({
    repo: runs,
    llm,
    metrics: createMetrics(),
    log: silent,
    maxAttempts: 3,
    vendor: { allowInsecure: true, timeoutMs: 2_000 },
    random: () => 0,
    ...over,
  });
  /** Runs the worker in-process until the queue is empty, skipping retry backoff. */
  const drain = async (d = deps()) => {
    for (let i = 0; i < 50; i++) {
      await pool.query("UPDATE run_items SET run_after = now() WHERE status = 'queued'");
      const items = await runs.claim(10, 60_000);
      if (!items.length) return;
      await Promise.all(items.map((item) => processItem(item, d)));
    }
    throw new Error("queue did not drain");
  };
  let seq = 0;
  const setup = async (k = key) => {
    const set = await post("/v1/eval-sets", { name: `contracts-${++seq}`, practiceArea: "Commercial" }, k);
    expect(set.statusCode).toBe(201);
    const setId = Number(set.json().id);
    expect((await post(`/v1/eval-sets/${setId}/items`, { items: ITEMS }, k)).json()).toEqual({ added: 3, full: false });
    const itemIds = ((await get(`/v1/eval-sets/${setId}/items`, k)).json().items as { id: number }[]).map((i) => i.id);
    return { setId, itemIds };
  };
  const vendor = async (name: string, url?: string, k = key) => {
    const res = await post("/v1/vendors", url ? { name, url } : { name }, k);
    expect(res.statusCode).toBe(201);
    return res.json() as { id: number; signingSecret: string | null };
  };
  const startRun = async (body: object, k = key) => {
    const res = await post("/v1/runs", body, k);
    expect(res.statusCode).toBe(202);
    return Number(res.json().id);
  };

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: adminUrl });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new pg.Pool({ connectionString: url.toString() });
    for (const p of [admin, pool]) p.on("error", () => {});
    expect(await migrate(pool)).toEqual(["001_init.sql", "002_idempotency.sql"]);
    const keys = new ApiKeyRepository(pool);
    key = await keys.create("test");
    otherKey = await keys.create("other");
    runs = new RunRepository(pool);
    app = buildApp({ config, pool });
    server = mockVendor(0);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    vendorBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server?.close(() => r()));
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  it("requires a valid key and scopes sets, vendors, runs and reviews to it", async () => {
    expect((await inject(app, "/v1/eval-sets")).statusCode).toBe(401);
    expect((await get("/v1/eval-sets", "mev_wrong")).statusCode).toBe(401);
    const { setId } = await setup();
    const v = await vendor("Scoped vendor", vendorBase);
    for (const url of [`/v1/eval-sets/${setId}`, `/v1/eval-sets/${setId}/items`]) expect((await get(url, otherKey)).statusCode).toBe(404);
    expect((await post(`/v1/eval-sets/${setId}/items`, { items: ITEMS }, otherKey)).statusCode).toBe(404);
    expect((await post("/v1/runs", { setId, vendorId: v.id }, otherKey)).json()).toEqual({ error: "Eval set not found" });
    const runId = await startRun({ setId, vendorId: v.id });
    await drain();
    expect((await get(`/v1/runs/${runId}`, otherKey)).statusCode).toBe(404);
    expect((await get(`/v1/runs/${runId}/export.csv`, otherKey)).statusCode).toBe(404);
    const someItem = (await get(`/v1/runs/${runId}/items`)).json().items[0].id as number;
    expect((await post(`/v1/run-items/${someItem}/review`, { verdict: "correct", by: "x" }, otherKey)).statusCode).toBe(404);
    expect((await get("/v1/reviews", otherKey)).json().items).toEqual([]);
    expect((await get(`/v1/eval-sets/${setId}/compare`, otherKey)).json().runs).toEqual([]);
  });

  it("validates input, caps items per set, rejects duplicate names and unsafe vendor URLs", async () => {
    expect((await post("/v1/eval-sets", { name: "" })).statusCode).toBe(400);
    const { setId } = await setup();
    expect((await post(`/v1/eval-sets/${setId}/items`, { items: ITEMS })).json()).toEqual({ added: 2, full: true });
    expect((await post("/v1/eval-sets", { name: `contracts-${seq}` })).statusCode).toBe(409);
    expect((await post(`/v1/eval-sets/${setId}/items`, { items: [{ question: "q" }] })).statusCode).toBe(400);
    expect((await post("/v1/vendors", { name: "Creds", url: "https://u:p@example.com" })).json()).toEqual({
      error: "url must not contain credentials",
    });
    expect((await post("/v1/vendors", { name: "Bad", url: "ftp://example.com" })).statusCode).toBe(400);
    expect((await post("/v1/runs", { setId: 0, vendorId: 1 })).statusCode).toBe(400);
    const empty = Number((await post("/v1/eval-sets", { name: `empty-${++seq}` })).json().id);
    const v = await vendor(`Empty-run ${seq}`, vendorBase);
    expect((await post("/v1/runs", { setId: empty, vendorId: v.id })).statusCode).toBe(409);
  });

  it("runs an API vendor end to end: signed calls, citation checks, judge verdicts, report and CSV", async () => {
    const { setId } = await setup();
    const good = await vendor(`Good ${seq}`, vendorBase);
    expect(good.signingSecret).toMatch(/^mvs_/);
    expect((await get("/v1/vendors")).json().vendors[0]).not.toHaveProperty("signingSecret");
    const runId = await startRun({ setId, vendorId: good.id, label: "Q4 pilot" });
    await drain();
    const report = (await get(`/v1/runs/${runId}`)).json();
    expect(report).toMatchObject({ status: "done", label: "Q4 pilot", vendorName: `Good ${seq}` });
    expect(report.summary).toMatchObject({
      items: 3,
      pending: 0,
      errors: 0,
      ruled: 3,
      accuracy: 1,
      citationRecall: 1,
      fabricatedAuthority: 0,
    });
    expect(report.summary.byTag.map((t: { tag: string }) => t.tag)).toEqual(["arbitration", "employment", "litigation"]);
    const items = (await get(`/v1/runs/${runId}/items`)).json().items as { answer: string; flags: string[]; latencyMs: number }[];
    expect(items.every((i) => i.answer && i.flags.length === 0 && i.latencyMs >= 0)).toBe(true);
    const csv = await get(`/v1/runs/${runId}/export.csv`);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.body.split("\n")).toHaveLength(4);
  });

  it("catches a sloppy vendor, queues flagged items for review, and lets a reviewer override the judge", async () => {
    const { setId } = await setup();
    const sloppy = await vendor(`Sloppy ${seq}`, `${vendorBase}/sloppy`);
    const runId = await startRun({ setId, vendorId: sloppy.id });
    await drain();
    const report = (await get(`/v1/runs/${runId}`)).json().summary;
    expect(report.fabricatedAuthority).toBe(1);
    expect(report.citationRecall).toBe(0);
    expect(report.awaitingReview).toBe(3);
    const queue = (await get(`/v1/reviews?runId=${runId}`)).json().items as {
      id: number;
      flags: string[];
      judgeVerdict: string;
      question: string;
    }[];
    expect(queue).toHaveLength(3);
    expect(queue.find((i) => i.question.includes("non-compete"))!.flags).toEqual(["fabricated_authority", "missing_citations"]);
    // The judge called the uncited limitation answer correct; a partner marks it partial for missing the authority.
    const limitation = queue.find((i) => i.question.includes("limitation"))!;
    expect(limitation.judgeVerdict).toBe("correct");
    expect(limitation).toMatchObject({ flags: ["missing_citations", "judge_rule_conflict"] });
    expect(
      (await post(`/v1/run-items/${limitation.id}/review`, { verdict: "partial", note: "No authority cited", by: "A. Partner" }))
        .statusCode,
    ).toBe(204);
    const nonCompete = queue.find((i) => i.question.includes("non-compete"))!;
    expect((await post(`/v1/run-items/${nonCompete.id}/review`, { verdict: "incorrect", by: "A. Partner" })).statusCode).toBe(204);
    const after = (await get(`/v1/runs/${runId}`)).json().summary;
    expect(after).toMatchObject({ reviewed: 2, awaitingReview: 1, judgeAgreement: 0.5, judgeAgreementOn: 2 });
    expect((await get(`/v1/reviews?runId=${runId}`)).json().items).toHaveLength(1);
    expect((await post(`/v1/run-items/${limitation.id}/review`, { verdict: "wrong", by: "x" })).statusCode).toBe(400);
  });

  it("scores uploaded answers for a vendor without an API, and compares vendors side by side", async () => {
    const { setId, itemIds } = await setup();
    const api = await vendor(`API ${seq}`, vendorBase);
    const manual = await vendor(`Manual ${seq}`);
    expect(manual.signingSecret).toBeNull();
    expect((await post("/v1/runs", { setId, vendorId: manual.id })).json()).toEqual({
      error: "This vendor has no API: upload its answers in `answers`",
    });
    expect((await post("/v1/runs", { setId, vendorId: manual.id, answers: [{ itemId: 999_999, answer: "x" }] })).statusCode).toBe(400);
    // Two of three answered; the third has no answer and errors.
    const answers = [
      {
        itemId: itemIds[0]!,
        answer: "Void under s. 27 of the Indian Contract Act 1872; reasonableness is irrelevant.",
        citations: ["Percept D'Mark v. Zaheer Khan"],
      },
      { itemId: itemIds[1]!, answer: "Three years, running from the breach, under Article 55 of the Limitation Act 1963." },
    ];
    const manualRun = await startRun({ setId, vendorId: manual.id, answers });
    const apiRun = await startRun({ setId, vendorId: api.id });
    await drain();
    const report = (await get(`/v1/runs/${manualRun}`)).json();
    expect(report.status).toBe("done");
    expect(report.summary).toMatchObject({ items: 3, errors: 1, ruled: 2, accuracy: 1 });
    const cmp = (await get(`/v1/eval-sets/${setId}/compare`)).json();
    expect(cmp.runs.map((r: { id: number }) => r.id)).toEqual([apiRun, manualRun]);
    expect(cmp.items).toHaveLength(3);
    expect(cmp.items[2].verdicts).toEqual({ [String(manualRun)]: "error", [String(apiRun)]: "correct" });
  });

  it("retries a rate-limited judge without calling the vendor again, and falls back to review when the judge is gone", async () => {
    const { setId } = await setup();
    const v = await vendor(`Retry ${seq}`, vendorBase);
    const runId = await startRun({ setId, vendorId: v.id });
    down.judge = true;
    for (const item of await runs.claim(10, 60_000)) await processItem(item, deps());
    const { rows } = await pool.query<{ status: string; answer: string | null; error: string }>(
      "SELECT status, answer, error FROM run_items WHERE run_id = $1",
      [runId],
    );
    expect(rows.every((r) => r.status === "queued" && r.answer && r.error === "model rate limited")).toBe(true);
    down.judge = false;
    down.judgeHard = true;
    await drain();
    down.judgeHard = false;
    const report = (await get(`/v1/runs/${runId}`)).json().summary;
    expect(report).toMatchObject({ ruled: 0, errors: 0, awaitingReview: 3, accuracy: null });
    const queue = (await get(`/v1/reviews?runId=${runId}`)).json().items as { flags: string[]; error: string }[];
    expect(queue.every((i) => i.flags.includes("no_judge") && i.error.startsWith("judge failed"))).toBe(true);
  });

  it("scores citations only and queues every item for review when no Anthropic key is set", async () => {
    const { setId } = await setup();
    const v = await vendor(`NoKey ${seq}`, vendorBase);
    const runId = await startRun({ setId, vendorId: v.id });
    const before = calls.judge;
    await drain(deps({ llm: noLlm }));
    expect(calls.judge).toBe(before);
    expect((await get(`/v1/runs/${runId}`)).json().summary).toMatchObject({ ruled: 0, citationRecall: 1, awaitingReview: 3 });
  });

  it("fails an item when the vendor is down after bounded retries, and two workers never double-claim", async () => {
    const { setId } = await setup();
    const dead = await vendor(`Dead ${seq}`, "http://127.0.0.1:1/");
    const runId = await startRun({ setId, vendorId: dead.id });
    const [a, b] = await Promise.all([runs.claim(10, 60_000), runs.claim(10, 60_000)]);
    expect(new Set([...a, ...b].map((i) => i.id)).size).toBe(a.length + b.length);
    await Promise.all([...a, ...b].map((item) => processItem(item, deps())));
    await drain();
    const report = (await get(`/v1/runs/${runId}`)).json();
    expect(report).toMatchObject({ status: "done", summary: { errors: 3 } });
    const { rows } = await pool.query<{ attempts: number }>("SELECT attempts FROM run_items WHERE run_id = $1", [runId]);
    expect(rows.every((r) => r.attempts === 3)).toBe(true);
  });

  it("replays an idempotent run start and never replays a vendor's signing secret", async () => {
    const { setId } = await setup();
    const first = await post("/v1/vendors", { name: `Idem ${seq}`, url: vendorBase }, key, { "idempotency-key": `vendor-${seq}` });
    const again = await post("/v1/vendors", { name: `Idem ${seq}`, url: vendorBase }, key, { "idempotency-key": `vendor-${seq}` });
    expect(first.json().signingSecret).toMatch(/^mvs_/);
    expect(again.json().id).toBe(first.json().id);
    expect(again.json()).not.toHaveProperty("signingSecret");
    const body = { setId, vendorId: first.json().id as number };
    const r1 = await post("/v1/runs", body, key, { "idempotency-key": `run-start-${seq}` });
    const r2 = await post("/v1/runs", body, key, { "idempotency-key": `run-start-${seq}` });
    expect(r1.statusCode).toBe(202);
    expect(r2.json().id).toBe(r1.json().id);
    expect((await get(`/v1/runs?setId=${setId}`)).json().runs).toHaveLength(1);
  });
});
