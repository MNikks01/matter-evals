import { Router, type RequestHandler } from "express";
import { IdParams, PageQuery } from "../../lib/params.js";
import type { RunRepository } from "./repository.js";
import { NewRun, Review, ReviewQuery, RunListQuery } from "./schemas.js";
import type { RunService, StartError } from "./service.js";

export interface RunRouteDeps {
  repo: RunRepository;
  service: RunService;
  authenticate: RequestHandler;
  idempotency: RequestHandler;
  runLimit: RequestHandler;
}

const START_ERRORS: Record<StartError, [number, string]> = {
  set_not_found: [404, "Eval set not found"],
  vendor_not_found: [404, "Vendor not found"],
  answers_required: [400, "This vendor has no API: upload its answers in `answers`"],
  unknown_items: [400, "Some answers are for items that are not in this eval set"],
  empty_set: [409, "The eval set has no items yet"],
};

/** CSV cell: quoted, with formula-leading characters neutralised so a spreadsheet does not execute vendor text. */
const cell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
};

/** Runs of a vendor on a set, their reports and export, the review queue, and the vendor comparison. */
export function runRoutes({ repo, service, authenticate, idempotency, runLimit }: RunRouteDeps): Router {
  const router = Router();

  router.post("/v1/runs", authenticate, runLimit, idempotency, async (req, res) => {
    const result = await service.start(res.locals.apiKeyId!, NewRun.parse(req.body));
    if ("error" in result) {
      const [status, error] = START_ERRORS[result.error];
      return void res.status(status).json({ error });
    }
    res.status(202).json({ ...result.run, items: result.items });
  });

  router.get("/v1/runs", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    const { setId } = RunListQuery.parse(req.query);
    res.json({ ...page, runs: await repo.list(res.locals.apiKeyId!, setId, page) });
  });

  router.get("/v1/runs/:id", authenticate, async (req, res) => {
    const report = await service.report(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!report) return void res.status(404).json({ error: "Not found" });
    res.json(report);
  });

  router.get("/v1/runs/:id/items", authenticate, async (req, res) => {
    const run = await repo.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!run) return void res.status(404).json({ error: "Not found" });
    res.json({ items: await repo.items(run.id) });
  });

  router.get("/v1/runs/:id/export.csv", authenticate, async (req, res) => {
    const run = await repo.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!run) return void res.status(404).json({ error: "Not found" });
    const head = [
      "item_id",
      "question",
      "status",
      "final_verdict",
      "judge_verdict",
      "review_verdict",
      "reviewed_by",
      "citation_recall",
      "flags",
      "answer",
      "review_note",
      "error",
    ];
    const lines = (await repo.items(run.id)).map((i) =>
      [
        i.itemId,
        i.question,
        i.status,
        i.reviewVerdict ?? i.judgeVerdict,
        i.judgeVerdict,
        i.reviewVerdict,
        i.reviewedBy,
        i.citationRecall,
        i.flags.join(" "),
        i.answer,
        i.reviewNote,
        i.error,
      ]
        .map(cell)
        .join(","),
    );
    res.attachment(`run-${run.id}.csv`);
    res.type("text/csv").send([head.join(","), ...lines].join("\n"));
  });

  router.get("/v1/reviews", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    const { runId } = ReviewQuery.parse(req.query);
    res.json({ ...page, items: await repo.reviewQueue(res.locals.apiKeyId!, runId, page) });
  });

  router.post("/v1/run-items/:id/review", authenticate, async (req, res) => {
    const { id } = IdParams.parse(req.params);
    if (!(await repo.review(res.locals.apiKeyId!, id, Review.parse(req.body))))
      return void res.status(404).json({ error: "Not found or not finished" });
    res.status(204).end();
  });

  router.get("/v1/eval-sets/:id/compare", authenticate, async (req, res) => {
    res.json(await service.compare(res.locals.apiKeyId!, IdParams.parse(req.params).id));
  });

  return router;
}
