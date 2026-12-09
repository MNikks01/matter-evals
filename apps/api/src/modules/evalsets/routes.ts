import { Router, type RequestHandler } from "express";
import { IdParams, PageQuery } from "../../lib/params.js";
import type { EvalSet, EvalSetRepository } from "./repository.js";
import { NewItems, NewSet } from "./schemas.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      /** Set by the eval-set ownership check. */
      evalSet?: EvalSet;
    }
  }
}

/** The firm's private eval sets and their items, scoped to the caller's API key. */
export function evalSetRoutes({
  repo,
  authenticate,
  idempotency,
}: {
  repo: EvalSetRepository;
  authenticate: RequestHandler;
  idempotency: RequestHandler;
}): Router {
  const router = Router();

  const owned: RequestHandler = async (req, res, next) => {
    const params = IdParams.safeParse(req.params);
    const set = params.success ? await repo.get(res.locals.apiKeyId!, params.data.id) : undefined;
    if (!set) return void res.status(404).json({ error: "Not found" });
    res.locals.evalSet = set;
    next();
  };

  router.post("/v1/eval-sets", authenticate, idempotency, async (req, res) => {
    const set = await repo.create(res.locals.apiKeyId!, NewSet.parse(req.body));
    if (!set) return void res.status(409).json({ error: "An eval set with this name already exists" });
    res.status(201).json(set);
  });

  router.get("/v1/eval-sets", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    res.json({ ...page, evalSets: await repo.list(res.locals.apiKeyId!, page) });
  });

  router.get("/v1/eval-sets/:id", authenticate, owned, (_req, res) => {
    res.json(res.locals.evalSet);
  });

  // Items past the per-set cap are dropped and `full` says so.
  router.post("/v1/eval-sets/:id/items", authenticate, owned, async (req, res) => {
    res.status(201).json(await repo.addItems(res.locals.evalSet!.id, NewItems.parse(req.body).items));
  });

  router.get("/v1/eval-sets/:id/items", authenticate, owned, async (req, res) => {
    const page = PageQuery.parse(req.query);
    res.json({ ...page, items: await repo.items(res.locals.evalSet!.id, page) });
  });

  return router;
}
