import type pg from "pg";
import type { NewRun } from "./schemas.js";
import type { RunRepository, StartResult } from "./repository.js";
import { summarize } from "./scoring.js";
import type { VendorRepository } from "../vendors/repository.js";
import type { EvalSetRepository } from "../evalsets/repository.js";

export type StartError = "set_not_found" | "vendor_not_found" | "answers_required" | "unknown_items" | "empty_set";

export class RunService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly runs: RunRepository,
    private readonly sets: EvalSetRepository,
    private readonly vendors: VendorRepository,
  ) {}

  /** Checks ownership and the answers before queueing: a vendor without an API needs uploaded answers, all for items of this set. */
  async start(owner: number, r: NewRun): Promise<Exclude<StartResult, { error: string }> | { error: StartError }> {
    const [set, vendor] = await Promise.all([this.sets.get(owner, r.setId), this.vendors.get(owner, r.vendorId)]);
    if (!set) return { error: "set_not_found" };
    if (!vendor) return { error: "vendor_not_found" };
    if (!r.answers && !vendor.url) return { error: "answers_required" };
    if (r.answers) {
      const { rows } = await this.pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM items WHERE set_id = $1 AND id = ANY($2::bigint[])",
        [set.id, [...new Set(r.answers.map((a) => a.itemId))]],
      );
      if (rows[0]!.n !== new Set(r.answers.map((a) => a.itemId)).size) return { error: "unknown_items" };
    }
    return this.runs.start(owner, set.id, vendor.id, r.label, r.answers ?? null);
  }

  async report(owner: number, runId: number) {
    const run = await this.runs.get(owner, runId);
    if (!run) return undefined;
    return { ...run, summary: summarize(await this.runs.items(run.id)) };
  }

  /** The latest finished run of each vendor on a set: summaries side by side, and each item's final verdict per vendor. */
  async compare(owner: number, setId: number) {
    const runs = await this.runs.latestPerVendor(owner, setId);
    const detail = await Promise.all(runs.map(async (run) => ({ run, items: await this.runs.items(run.id) })));
    const byItem = new Map<number, { itemId: number; question: string; verdicts: Record<string, string | null> }>();
    for (const { run, items } of detail)
      for (const i of items) {
        const row = byItem.get(i.itemId) ?? { itemId: i.itemId, question: i.question, verdicts: {} };
        row.verdicts[String(run.id)] = i.status === "failed" ? "error" : (i.reviewVerdict ?? i.judgeVerdict);
        byItem.set(i.itemId, row);
      }
    return {
      runs: detail
        .map(({ run, items }) => ({ ...run, summary: summarize(items) }))
        .sort((a, b) => (b.summary.accuracy ?? -1) - (a.summary.accuracy ?? -1)),
      items: [...byItem.values()].sort((a, b) => a.itemId - b.itemId),
    };
  }
}
