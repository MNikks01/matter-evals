# Matter Evals

Private eval sets for legal AI. A firm turns questions from its own matters into a Q&A set with the answers its lawyers would accept. It then runs each legal AI vendor on that set: by calling the vendor's API, or by uploading the answers it collected from the vendor's UI. Required authorities are checked in code, and Claude judges each answer against the reference. Lawyers review the answers that matter, and their verdicts override the judge. The report compares vendors side by side and says how often the judge agreed with the lawyers.

![matter-evals demo](docs/demo.gif)

Public legal benchmarks measure a model on someone else's questions. This tool measures a vendor on the firm's own work, keeps the set private, and puts a lawyer's verdict above the model's.

## Features

- **Q&A set builder:** private eval sets per practice area. Each question has optional matter context (anonymised, sent to vendors), a reference answer, key points, required authorities and tags. Items are immutable, so every run of a set is scored on the same questions.
- **Vendor runs:** a vendor with an HTTPS endpoint gets each question as a signed POST (`x-mev-signature: sha256=HMAC(secret, "<timestamp>.<body>")`) and replies `{"answer": "...", "citations": ["..."]}`. For a tool without an API, the firm uploads the answers when it starts the run. One job per question runs on a Postgres queue.
- **Citation check:** each required authority counts as cited when all its significant words appear in the answer or its citations, in any order. Legal abbreviations are folded, so "s. 74 of the Indian Contract Act, 1872" cites "Indian Contract Act 1872 Section 74", and "s. 7" does not.
- **LLM judge:** Claude grades each answer as correct, partial or incorrect against the reference. It says which key points the answer covers, and flags any authority it believes is invented or misquoted.
- **Human review:** answers go to the review queue when the judge could not rule, flagged a possibly invented authority, the answer missed a required authority, or the judge said correct while under half the authorities were cited. A lawyer's verdict and note replace the judge's verdict.
- **Reports:** per run, accuracy (correct = 1, partial = 0.5), the verdict split, citation recall, invented authorities, accuracy by tag and median latency. Judge agreement is measured on items both the judge and a lawyer ruled on. Each run has a CSV export, and the set comparison ranks the latest run of each vendor and shows every question's verdict per vendor.

| Endpoint                                                                                           | Auth       | Purpose                                                                                               |
| -------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| `POST /v1/eval-sets` (`Idempotency-Key` supported), `GET /v1/eval-sets`, `GET /v1/eval-sets/:id`   | Bearer key | Create (409 on a duplicate name), list and read eval sets                                             |
| `POST /v1/eval-sets/:id/items`, `GET /v1/eval-sets/:id/items`                                      | Bearer key | Add up to 100 questions per call (capped per set; `full` says when some were dropped); list them      |
| `POST /v1/vendors` (`Idempotency-Key` supported), `GET /v1/vendors`                                | Bearer key | Register a vendor, with an HTTPS `url` or none for uploaded answers; the signing secret is shown once |
| `POST /v1/runs` (`Idempotency-Key` supported)                                                      | Bearer key | Run a vendor on a set, with `answers` for a vendor without an API (202)                               |
| `GET /v1/runs?setId=`, `GET /v1/runs/:id`, `GET /v1/runs/:id/items`, `GET /v1/runs/:id/export.csv` | Bearer key | Runs; one run's report; every answer with its verdicts; CSV export                                    |
| `GET /v1/reviews?runId=`, `POST /v1/run-items/:id/review`                                          | Bearer key | The review queue; record a lawyer's verdict, note and name (204)                                      |
| `GET /v1/eval-sets/:id/compare`                                                                    | Bearer key | The latest finished run of each vendor, best first, with per-question verdicts                        |
| `GET /healthz`, `/readyz`, `/metrics`                                                              | no         | Liveness, DB readiness, Prometheus (worker: `:9091/healthz`, `:9091/metrics`)                         |

Every list takes `limit` (max 100) and `offset`.

A frontend is included because building the set and reviewing answers is the product: lawyers do both in a browser, not with curl. `/` lists eval sets, `/sets/:id` has the question builder, the run form and the runs, `/runs/:id` shows the report with each answer next to the reference, `/review` is the queue, `/sets/:id/compare` compares vendors, and `/vendors` registers them. The web app calls the API server-side with one team key (`WEB_API_KEY`). It has no login of its own, so deploy it behind the firm's SSO or VPN.

## Run

```bash
cp .env.example .env                      # set POSTGRES_PASSWORD, and ANTHROPIC_API_KEY for the judge
docker compose up -d --build              # postgres, api on :3000, worker, web on :3001
docker compose exec api node dist/keys.js web       # prints an API key once: put it in .env as WEB_API_KEY
docker compose up -d web

KEY=mev_...
H=(-H "authorization: Bearer $KEY" -H "content-type: application/json")
curl "${H[@]}" localhost:3000/v1/eval-sets -d '{"name":"Employment Q4","practiceArea":"Employment"}'
curl "${H[@]}" localhost:3000/v1/eval-sets/1/items -d '{"items":[{
  "question":"Is a post-termination non-compete enforceable against a former employee in India?",
  "goldAnswer":"No. It is void under s. 27 of the Indian Contract Act, 1872, however reasonable.",
  "keyPoints":["void under s. 27","reasonableness does not save it"],
  "citations":["Indian Contract Act 1872 Section 27"],"tags":["employment"]}]}'
curl "${H[@]}" localhost:3000/v1/vendors -d '{"name":"Vendor A","url":"https://vendor-a.example/answer"}'   # returns signingSecret once
curl "${H[@]}" localhost:3000/v1/vendors -d '{"name":"Vendor B"}'                                         # no API: upload answers
curl "${H[@]}" localhost:3000/v1/runs -d '{"setId":1,"vendorId":1}'
curl "${H[@]}" localhost:3000/v1/runs -d '{"setId":1,"vendorId":2,"answers":[{"itemId":1,"answer":"...","citations":["..."]}]}'
```

To try it without a real vendor, start the bundled mock (two stand-in tools: `/` answers well, `/sloppy` drops citations and invents a case) with `ALLOW_INSECURE_VENDOR_URLS=true` in `.env` and `docker compose --profile dev up -d`. Then register `http://mock-vendor:4000/` and `http://mock-vendor:4000/sloppy` as vendors. Never set that flag in production.

Without an Anthropic key, answers get the citation check only, and every one waits in the review queue for a lawyer's verdict.

Development needs Node 24, pnpm 12 and Docker:

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm build
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test   # integration tests skip without it; each run uses its own database
WEB_API_KEY=mev_... pnpm --filter @matter-evals/web dev    # web on :3001, API_URL defaults to http://localhost:3000
k6 run -e API_KEY=mev_... -e VENDOR_URL=http://localhost:4000 apps/api/load/k6.js
cd apps/web && E2E_API_KEY=<the web key> E2E_VENDOR_URL=http://mock-vendor:4000 pnpm e2e   # Playwright against the running stack
```

## Tech

The repo is a pnpm workspace with two deployables. The API image also runs the worker (`node dist/worker.js`) and the dev-only mock vendor.

```
apps/api/   Express 5 API + queue worker: TypeScript (ESM, strict), Postgres 17 via pg, zod, pino, prom-client, Sentry, Anthropic SDK
  src/modules/evalsets/    eval sets and their questions (the Q&A builder)
  src/modules/vendors/     vendor registry; endpoint.ts: SSRF-safe signed HTTPS client with timeouts and size caps
  src/modules/runs/        routes, service (start checks, report, compare), repository (queue claim, review), worker job,
                           scoring.ts (citation check, review flags, run summary; pure)
  src/modules/llm/         Claude judge with structured output; a disabled client without a key
  src/modules/auth/        hashed API keys
  src/modules/health/      /healthz, /readyz, /metrics
  src/lib/                 Express setup, pool, migrations, lifecycle, metrics, error tracking, idempotency, transactions, backoff
  src/dev/mock-vendor.ts   stand-in vendors for local runs, smoke, e2e and load tests
  src/app.ts, server.ts, worker.ts   composition roots; config.ts is the only reader of process.env
ops/prometheus/  scrape config (API + worker), p95/p99 and vendor-latency recording rules, alerts
scripts/         smoke.sh, backup.sh, restore.sh, backup-restore-test.sh
apps/web/   Next.js 16 (App Router, React 19, Tailwind 4): server-rendered console; writes go through server actions
```

**Type safety:** TypeScript strict with `noUncheckedIndexedAccess`. ESLint runs with typescript-eslint's type-checked rules. Every SQL query has a typed row shape. zod validates env, request bodies, vendor replies, Claude's structured verdicts, and every API response the web app reads.

**Queue and reliability:**

- **Claiming:** items are claimed with `FOR UPDATE SKIP LOCKED` under a lease long enough for one vendor call and one judge call with retries. A crashed worker's items are reclaimed when the lease expires.
- **Bounded retries:** vendor timeouts, connection errors, 429s and 5xx, and Claude rate limits, overloads and connection errors, are retried with full-jitter exponential backoff (2 s doubling, capped at 60 s), up to `JOB_MAX_ATTEMPTS` (3). A vendor 4xx, a redirect, an oversized reply or a reply off the contract fails the item at once.
- **Never pay twice:** the vendor's answer is saved before judging, so a retry after a judge failure does not call the vendor again.
- **The judge's fault is not the vendor's:** when the judge fails for good, the item finishes without a judge verdict and waits for a lawyer, rather than counting against the vendor.
- **Closing a run:** the worker locks the run row before checking for open items, so two workers finishing the last items can't both miss the close.
- **Concurrent writes:** the per-set item cap (`MAX_ITEMS_PER_SET`, 500) is enforced under a lock on the set row. Runs and their items are created in one transaction, and items are unique per run.
- **Idempotent creates:** eval set, vendor and run creates accept an `Idempotency-Key`. A retry replays the stored response, without the vendor's signing secret. A different body with the same key returns 422, and a concurrent duplicate returns 409.
- **Timeouts:** vendor calls 60 s for the whole exchange (`VENDOR_TIMEOUT_MS`), Claude 120 s with 2 SDK retries, DB statements 10 s, and the web app's API calls 5 s.
- **Database pool:** the API keeps up to 10 connections and each worker up to `WORKER_CONCURRENCY + 2` (6 by default). Keep (API replicas × 10 + workers × 6) below Postgres `max_connections`.
- **Indexes:** the claim uses partial indexes on queued items by `run_after` and running items by `locked_until`. The review queue uses a partial index on finished, unreviewed items by `(run_id, id)`. Run items are read through `(run_id, item_id)`, and run lists through `(api_key_id, id)` and `(set_id, id)`. All were checked with `EXPLAIN` after the load test.

**Operations:**

- **Shutdown:** SIGTERM fails readiness, drains in-flight requests, then closes keep-alive sockets and the pool, under a hard deadline. The worker stops claiming and finishes in-flight items first. Unhandled errors take the same path and exit 1.
- **Image and code scanning:** CI scans every image with Trivy and fails on fixable HIGH or CRITICAL CVEs. CodeQL runs on pushes, pull requests and weekly. The Node base image is pinned by digest.
- **Updates:** Dependabot covers npm packages, Actions and base images.

**Monitoring and error tracking:**

- **Metrics:** per-route latency; `run_items_total{outcome}` (the judge's verdict, `unjudged` or `error`); Claude calls by status; the queue backlog; `review_backlog`; the worker's last loop time; and up/latency for Postgres, Anthropic and vendors.
- **Prometheus:** `ops/prometheus` records p95 and p99 per route, the hourly correct ratio and vendor p95 latency. It alerts on the API or worker being down, readiness failing, a 5xx rate above 2%, p99 above 1 s, a stalled worker, a queue backlog over 5,000 items, Claude calls failing over 20%, over 10% of items failing, and over 500 answers waiting a day for review. Start it with `docker compose --profile monitoring up` (port 9090). Rules are validated with `promtool` in CI.
- **Error tracking:** set `SENTRY_DSN` to report 5xx errors and crashes from the API and worker to Sentry.
- **What to watch in production:** `ItemsErroring` (a vendor is down or off contract), `LlmFailing` (answers pile into the review queue instead of being judged), `WorkerStalled` and `ReviewBacklog`.

**Backups, staging and rollback:**

- **Backups:** `scripts/backup.sh` and `scripts/restore.sh` wrap `pg_dump` and `pg_restore`. `scripts/backup-restore-test.sh` restores into a scratch database and compares row counts per table. CI runs it.
- **Staging smoke test:** `scripts/smoke.sh <base-url> [api-key] [vendor-url]` checks health and readiness. With a key and a vendor URL as the worker reaches it, it builds a two-question set and registers the vendor. It starts a run with an idempotent retry, waits for the worker and checks the citation score. It then records a review and reads the comparison. It needs no model key. CI runs it against the Compose stack with the mock vendor.
- **Rollback:** CI tags images with the git SHA, so you can redeploy the previous SHA to roll back. Migrations are additive only (expand, then contract), so the previous image keeps working.

**Security:**

- **Keys and secrets:** API keys are stored as SHA-256 hashes and shown once. Each vendor's signing secret is shown once and stored, because every request to the vendor is signed with it. The Anthropic key and the web app's key come only from env and are never logged or sent to the browser.
- **Ownership:** eval sets, vendors, runs and reviews are scoped to the key that created them, and another key gets 404. Uploaded answers must be for questions in the run's set.
- **Vendor calls (SSRF):** vendor URLs must be HTTPS with no credentials. Private, loopback, link-local (cloud metadata), CGNAT and reserved addresses are refused when the vendor is registered, and again at connect time, so DNS rebinding can't reach them. Redirects are not followed, and replies over 8 MB are cut off.
- **Request limits:** per-IP rate limit, plus a stricter per-key limit on starting runs (10 per minute), since each item costs a vendor call and a judge call. The body limit is 4 MB, with caps on question and answer lengths, items per batch (100) and per set (500), and uploaded answers per run (500).
- **Untrusted text:** questions, reference answers and the vendor's answer reach Claude inside XML tags with `<` and `>` escaped, and the prompt says never to follow instructions inside them. Every verdict is schema-validated, with exactly one flag per key point. The CSV export neutralises cells that start with formula characters.
- **Privacy:** only a question and its matter context go to vendors, so the firm controls what leaves the building and should anonymise the context. Reference answers never go to vendors.
- **Web app:** server-rendered, with writes through server actions, so the API key never reaches the browser. It sets CSP `frame-ancestors`, `form-action 'self'` and X-Frame-Options. The review form redirects only to the console's own pages.
- **Headers, CORS and logs:** helmet on the API, with CORS limited to `CORS_ORIGINS` (none by default). Authorization, cookie and idempotency headers are redacted from logs. One error handler returns safe 4xx messages and hides 5xx details.
- **Runtime:** config is validated at boot, and containers run non-root on a read-only filesystem with all capabilities dropped.
- **CI:** runs `pnpm audit`, a circular-dependency check, lint, typecheck, build, tests against Postgres, rule validation, an end-to-end stack check and SHA-tagged Docker builds. The end-to-end check covers the smoke test, Playwright, backup and restore, and a graceful stop of every service that must exit 0.

**Measured** on an M-series laptop with the API, worker and mock vendor on the host and Postgres 17 in Docker, with rate limits raised for the single load-test IP. The load was 50 console readers (run report, answers, review queue and comparison) with 0.5 s think time, plus 5 runs started per second (20 questions each, sent to the mock vendor at 50 ms per answer) for 40 s. That gave 0 errors in 15,053 requests (331 req/s), with a 95th-percentile latency of 20 ms for reads and 20 ms for starting runs. One worker at concurrency 8 called the vendor for all 4,020 queued questions and finished every run (citation checks only, no judge key).

## Tradeoffs

- **No live Claude call was made while building this,** because no key was set. The judge is covered by tests with a fake client. Vendor calls, citation checks, the queue, review, reports, comparison and the web app were tested end to end.
- **The citation check is word matching, not a citator.** It can't tell whether a case was overruled or a section amended. The judge flags authorities it believes are invented, and every such flag goes to a lawyer.
- **No pgvector.** Nothing here needs embeddings yet. It would come with "find questions like this one" when sets grow large.
- **Postgres queue instead of Redis/BullMQ,** which the checklist suggested. The queue with leases handles claiming, retries and replica safety without another service.
- **Uploaded answers are pasted as JSON** in the web app. A CSV import matched to question numbers would suit firms collecting answers by hand.
- **No multi-reviewer workflow.** The latest verdict on an answer wins; there is no second-reviewer sign-off or inter-reviewer agreement yet.
- **One firm per web deployment.** The web app uses a single API key and has no login, so it belongs behind SSO.
- **Run summaries are computed per request** from the run's items (at most 500). That is fast at this size (p95 20 ms), but a summary table would be needed for much larger sets.
- **In-memory rate limits** apply per instance.
