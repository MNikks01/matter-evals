import type pg from "pg";
import type { PageQuery } from "../../lib/params.js";
import { transaction } from "../../lib/tx.js";
import type { Flag, Judgement, ScoredItem, Verdict } from "./scoring.js";

export interface Run {
  id: number;
  setId: number;
  setName: string;
  vendorId: number;
  vendorName: string;
  label: string;
  status: "queued" | "done";
  createdAt: string;
  finishedAt: string | null;
}

export interface RunItem extends ScoredItem {
  id: number;
  itemId: number;
  question: string;
  goldAnswer: string;
  keyPoints: string[];
  citations: string[];
  answer: string | null;
  answerCitations: string[];
  judge: Judgement | null;
  reviewNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  error: string | null;
}

export interface ClaimedItem {
  id: number;
  runId: number;
  attempts: number;
  submitted: boolean;
  answer: string | null;
  answerCitations: string[];
  question: string;
  context: string;
  goldAnswer: string;
  keyPoints: string[];
  citations: string[];
  url: string | null;
  secret: string | null;
}

interface RunRow {
  id: string;
  set_id: string;
  set_name: string;
  vendor_id: string;
  vendor_name: string;
  label: string;
  status: Run["status"];
  created_at: Date;
  finished_at: Date | null;
}

interface ItemRow {
  id: string;
  item_id: string;
  status: RunItem["status"];
  question: string;
  gold_answer: string;
  key_points: string[];
  citations: string[];
  tags: string[];
  answer: string | null;
  answer_citations: string[] | null;
  latency_ms: number | null;
  citation_recall: number | null;
  judge: Judgement | null;
  judge_verdict: Verdict | null;
  flags: Flag[];
  review_verdict: Verdict | null;
  review_note: string;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  error: string | null;
}

interface ClaimRow {
  id: string;
  run_id: string;
  attempts: number;
  submitted: boolean;
  answer: string | null;
  answer_citations: string[] | null;
  question: string;
  context: string;
  gold_answer: string;
  key_points: string[];
  citations: string[];
  url: string | null;
  signing_secret: string | null;
}

const toRun = (r: RunRow): Run => ({
  id: Number(r.id),
  setId: Number(r.set_id),
  setName: r.set_name,
  vendorId: Number(r.vendor_id),
  vendorName: r.vendor_name,
  label: r.label,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  finishedAt: r.finished_at && r.finished_at.toISOString(),
});

const toItem = (r: ItemRow): RunItem => ({
  id: Number(r.id),
  itemId: Number(r.item_id),
  status: r.status,
  question: r.question,
  goldAnswer: r.gold_answer,
  keyPoints: r.key_points,
  citations: r.citations,
  tags: r.tags,
  answer: r.answer,
  answerCitations: r.answer_citations ?? [],
  latencyMs: r.latency_ms,
  citationRecall: r.citation_recall,
  judge: r.judge,
  judgeVerdict: r.judge_verdict,
  flags: r.flags,
  reviewVerdict: r.review_verdict,
  reviewNote: r.review_note,
  reviewedBy: r.reviewed_by,
  reviewedAt: r.reviewed_at && r.reviewed_at.toISOString(),
  error: r.error,
});

const RUN_COLS = `r.id, r.set_id, s.name AS set_name, r.vendor_id, v.name AS vendor_name, r.label, r.status, r.created_at, r.finished_at`;
const RUN_FROM = "runs r JOIN eval_sets s ON s.id = r.set_id JOIN vendors v ON v.id = r.vendor_id";
const ITEM_COLS = `ri.id, ri.item_id, ri.status, i.question, i.gold_answer, i.key_points, i.citations, i.tags, ri.answer, ri.answer_citations,
  ri.latency_ms, ri.citation_recall, ri.judge, ri.judge_verdict, ri.flags, ri.review_verdict, ri.review_note, ri.reviewed_by, ri.reviewed_at, ri.error`;
// Finished items still waiting on a person: no judge verdict, or the judge ruled but something needs checking.
const NEEDS_REVIEW = "ri.status = 'done' AND ri.review_verdict IS NULL AND (ri.judge_verdict IS NULL OR ri.flags <> '[]'::jsonb)";

export type StartResult = { run: Run; items: number } | { error: "empty_set" };

export class RunRepository {
  constructor(private readonly pool: pg.Pool) {}

  /** Creates the run and one job per item of the set, in one transaction. Uploaded answers are attached by item id. */
  async start(
    owner: number,
    setId: number,
    vendorId: number,
    label: string,
    answers: { itemId: number; answer: string; citations: string[] }[] | null,
  ): Promise<StartResult> {
    return transaction(this.pool, async (client) => {
      const run = await client.query<{ id: string }>(
        "INSERT INTO runs (api_key_id, set_id, vendor_id, label) VALUES ($1, $2, $3, $4) RETURNING id",
        [owner, setId, vendorId, label],
      );
      const runId = run.rows[0]!.id;
      const inserted = await client.query(
        `INSERT INTO run_items (run_id, item_id, submitted, answer, answer_citations)
         SELECT $1, i.id, $3, a.answer, a.citations
         FROM items i LEFT JOIN jsonb_to_recordset($4::jsonb) AS a("itemId" bigint, answer text, citations jsonb) ON a."itemId" = i.id
         WHERE i.set_id = $2`,
        [runId, setId, answers !== null, JSON.stringify(answers ?? [])],
      );
      if (!inserted.rowCount) throw new EmptySet();
      const { rows } = await client.query<RunRow>(`SELECT ${RUN_COLS} FROM ${RUN_FROM} WHERE r.id = $1`, [runId]);
      return { run: toRun(rows[0]!), items: inserted.rowCount };
    }).catch((err: unknown) => {
      if (err instanceof EmptySet) return { error: "empty_set" as const };
      throw err;
    });
  }

  async get(owner: number, id: number): Promise<Run | undefined> {
    const { rows } = await this.pool.query<RunRow>(`SELECT ${RUN_COLS} FROM ${RUN_FROM} WHERE r.api_key_id = $1 AND r.id = $2`, [
      owner,
      id,
    ]);
    return rows[0] && toRun(rows[0]);
  }

  async list(owner: number, setId: number | undefined, page: PageQuery): Promise<Run[]> {
    const { rows } = await this.pool.query<RunRow>(
      `SELECT ${RUN_COLS} FROM ${RUN_FROM} WHERE r.api_key_id = $1 AND ($2::bigint IS NULL OR r.set_id = $2) ORDER BY r.id DESC LIMIT $3 OFFSET $4`,
      [owner, setId ?? null, page.limit, page.offset],
    );
    return rows.map(toRun);
  }

  /** Every item of a run (a set holds at most MAX_ITEMS_PER_SET), for the report and the export. */
  async items(runId: number): Promise<RunItem[]> {
    const { rows } = await this.pool.query<ItemRow>(
      `SELECT ${ITEM_COLS} FROM run_items ri JOIN items i ON i.id = ri.item_id WHERE ri.run_id = $1 ORDER BY ri.item_id`,
      [runId],
    );
    return rows.map(toItem);
  }

  /** The latest finished run per vendor on a set, for the side-by-side comparison. */
  async latestPerVendor(owner: number, setId: number): Promise<Run[]> {
    const { rows } = await this.pool.query<RunRow>(
      `SELECT DISTINCT ON (r.vendor_id) ${RUN_COLS} FROM ${RUN_FROM}
       WHERE r.api_key_id = $1 AND r.set_id = $2 AND r.status = 'done' ORDER BY r.vendor_id, r.id DESC`,
      [owner, setId],
    );
    return rows.map(toRun);
  }

  async reviewQueue(
    owner: number,
    runId: number | undefined,
    page: PageQuery,
  ): Promise<(RunItem & { runId: number; vendorName: string })[]> {
    const { rows } = await this.pool.query<ItemRow & { run_id: string; vendor_name: string }>(
      `SELECT ${ITEM_COLS}, ri.run_id, v.name AS vendor_name
       FROM run_items ri JOIN items i ON i.id = ri.item_id JOIN runs r ON r.id = ri.run_id JOIN vendors v ON v.id = r.vendor_id
       WHERE r.api_key_id = $1 AND ($2::bigint IS NULL OR ri.run_id = $2) AND ${NEEDS_REVIEW}
       ORDER BY ri.run_id DESC, ri.id LIMIT $3 OFFSET $4`,
      [owner, runId ?? null, page.limit, page.offset],
    );
    return rows.map((r) => ({ ...toItem(r), runId: Number(r.run_id), vendorName: r.vendor_name }));
  }

  /** Records a reviewer's verdict on a finished item of one of this key's runs. Re-reviewing replaces the earlier verdict. */
  async review(owner: number, runItemId: number, r: { verdict: Verdict; note: string; by: string }): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE run_items ri SET review_verdict = $3, review_note = $4, reviewed_by = $5, reviewed_at = now()
       FROM runs r WHERE ri.id = $2 AND r.id = ri.run_id AND r.api_key_id = $1 AND ri.status = 'done'`,
      [owner, runItemId, r.verdict, r.note, r.by],
    );
    return rowCount === 1;
  }

  /** Leases due items, plus any whose lease expired (a worker died); SKIP LOCKED keeps workers from double-claiming. */
  async claim(limit: number, leaseMs: number): Promise<ClaimedItem[]> {
    const { rows } = await this.pool.query<ClaimRow>(
      `WITH due AS (
         SELECT id FROM run_items
         WHERE (status = 'queued' AND run_after <= now()) OR (status = 'running' AND locked_until < now())
         ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       UPDATE run_items ri SET status = 'running', attempts = ri.attempts + 1, locked_until = now() + make_interval(secs => $2::float8 / 1000)
       FROM due, runs r, items i, vendors v
       WHERE ri.id = due.id AND r.id = ri.run_id AND i.id = ri.item_id AND v.id = r.vendor_id
       RETURNING ri.id, ri.run_id, ri.attempts, ri.submitted, ri.answer, ri.answer_citations, i.question, i.context, i.gold_answer,
         i.key_points, i.citations, v.url, v.signing_secret`,
      [limit, leaseMs],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      runId: Number(r.run_id),
      attempts: r.attempts,
      submitted: r.submitted,
      answer: r.answer,
      answerCitations: r.answer_citations ?? [],
      question: r.question,
      context: r.context,
      goldAnswer: r.gold_answer,
      keyPoints: r.key_points,
      citations: r.citations,
      url: r.url,
      secret: r.signing_secret,
    }));
  }

  /** Saves the vendor's answer before judging, so a retry after a judge failure does not call the vendor again. */
  async saveAnswer(id: number, answer: string, citations: string[], latencyMs: number): Promise<void> {
    await this.pool.query("UPDATE run_items SET answer = $2, answer_citations = $3, latency_ms = $4 WHERE id = $1 AND status = 'running'", [
      id,
      answer,
      JSON.stringify(citations),
      latencyMs,
    ]);
  }

  async retry(id: number, delayMs: number, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE run_items SET status = 'queued', locked_until = NULL, error = $3, run_after = now() + make_interval(secs => $2::float8 / 1000)
       WHERE id = $1 AND status = 'running'`,
      [id, delayMs, error],
    );
  }

  async complete(
    item: ClaimedItem,
    r: { recall: number | null; judge: Judgement | null; flags: Flag[]; error: string | null },
  ): Promise<void> {
    await this.finish(item, (client) =>
      client.query(
        `UPDATE run_items SET status = 'done', locked_until = NULL, citation_recall = $2, judge = $3, judge_verdict = $4, flags = $5, error = $6,
         finished_at = now() WHERE id = $1 AND status = 'running'`,
        [item.id, r.recall, r.judge && JSON.stringify(r.judge), r.judge?.verdict ?? null, JSON.stringify(r.flags), r.error],
      ),
    );
  }

  async fail(item: ClaimedItem, error: string): Promise<void> {
    await this.finish(item, (client) =>
      client.query(
        "UPDATE run_items SET status = 'failed', locked_until = NULL, error = $2, finished_at = now() WHERE id = $1 AND status = 'running'",
        [item.id, error],
      ),
    );
  }

  async backlog(): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM run_items WHERE status IN ('queued', 'running')");
    return rows[0]!.n;
  }

  async reviewBacklog(): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM run_items ri WHERE ${NEEDS_REVIEW}`);
    return rows[0]!.n;
  }

  /**
   * Records an item's final state and closes the run when it was the last one. The run row is locked first so two
   * workers finishing the last two items at once cannot both miss the other's update.
   */
  private async finish(item: ClaimedItem, update: (client: pg.PoolClient) => Promise<unknown>) {
    await transaction(this.pool, async (client) => {
      await client.query("SELECT 1 FROM runs WHERE id = $1 FOR UPDATE", [item.runId]);
      await update(client);
      await client.query(
        `UPDATE runs SET status = 'done', finished_at = now() WHERE id = $1 AND status = 'queued'
         AND NOT EXISTS (SELECT 1 FROM run_items WHERE run_id = $1 AND status IN ('queued', 'running'))`,
        [item.runId],
      );
    });
  }
}

class EmptySet extends Error {}
