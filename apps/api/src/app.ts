import express from "express";
import type pg from "pg";
import type { Config } from "./config.js";
import { bearerAuth, createBaseApp, finish, perMinute } from "./lib/http.js";
import { idempotency } from "./lib/idempotency.js";
import { createMetrics, type Metrics } from "./lib/metrics.js";
import { ApiKeyRepository } from "./modules/auth/repository.js";
import { EvalSetRepository } from "./modules/evalsets/repository.js";
import { evalSetRoutes } from "./modules/evalsets/routes.js";
import { healthRoutes } from "./modules/health/routes.js";
import { RunRepository } from "./modules/runs/repository.js";
import { runRoutes } from "./modules/runs/routes.js";
import { RunService } from "./modules/runs/service.js";
import { VendorRepository } from "./modules/vendors/repository.js";
import { vendorRoutes } from "./modules/vendors/routes.js";

export interface AppDeps {
  config: Pick<
    Config,
    | "LOG_LEVEL"
    | "RATE_LIMIT_PER_MINUTE"
    | "RUN_RATE_LIMIT_PER_MINUTE"
    | "TRUST_PROXY"
    | "CORS_ORIGINS"
    | "MAX_ITEMS_PER_SET"
    | "ALLOW_INSECURE_VENDOR_URLS"
  >;
  pool: pg.Pool;
  metrics?: Metrics;
  /** True once shutdown has begun, so readiness fails while in-flight requests drain. */
  isShuttingDown?: () => boolean;
}

/** Composition root: wires modules together. HTTP lives in routes, logic in services and scoring, SQL in repositories. */
export function buildApp({ config, pool, metrics = createMetrics(), isShuttingDown = () => false }: AppDeps) {
  const app = createBaseApp({
    logLevel: config.LOG_LEVEL,
    trustProxy: config.TRUST_PROXY,
    corsOrigins: config.CORS_ORIGINS,
    httpDuration: metrics.httpDuration,
  });
  const keys = new ApiKeyRepository(pool);
  const authenticate = bearerAuth((k) => keys.findActiveId(k));
  const idem = idempotency(pool);
  const sets = new EvalSetRepository(pool, config.MAX_ITEMS_PER_SET);
  const vendors = new VendorRepository(pool);
  const runs = new RunRepository(pool);

  app.use(healthRoutes({ metrics, isShuttingDown, ping: () => pool.query("SELECT 1") }));
  app.use(perMinute(config.RATE_LIMIT_PER_MINUTE));
  // The largest bodies are a batch of 100 items, or a run with up to 500 uploaded answers.
  app.use(express.json({ limit: "4mb" }));
  app.use(evalSetRoutes({ repo: sets, authenticate, idempotency: idem }));
  // A replayed create must not hand out the signing secret a second time.
  app.use(
    vendorRoutes({
      repo: vendors,
      authenticate,
      idempotency: idempotency(pool, { omit: ["signingSecret"] }),
      allowInsecure: config.ALLOW_INSECURE_VENDOR_URLS,
    }),
  );
  app.use(
    runRoutes({
      repo: runs,
      service: new RunService(pool, runs, sets, vendors),
      authenticate,
      idempotency: idem,
      runLimit: perMinute(config.RUN_RATE_LIMIT_PER_MINUTE, (_req, res) => `key:${res.locals.apiKeyId}`),
    }),
  );
  return finish(app);
}
