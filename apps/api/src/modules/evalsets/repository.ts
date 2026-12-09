import type pg from "pg";
import { isUniqueViolation, type PageQuery } from "../../lib/params.js";
import { transaction } from "../../lib/tx.js";
import type { NewItem } from "./schemas.js";

export interface EvalSet {
  id: number;
  name: string;
  practiceArea: string;
  description: string;
  items: number;
  createdAt: string;
}

export interface Item {
  id: number;
  question: string;
  context: string;
  goldAnswer: string;
  keyPoints: string[];
  citations: string[];
  tags: string[];
}

interface SetRow {
  id: string;
  name: string;
  practice_area: string;
  description: string;
  items: number;
  created_at: Date;
}

export interface ItemRow {
  id: string;
  question: string;
  context: string;
  gold_answer: string;
  key_points: string[];
  citations: string[];
  tags: string[];
}

const toSet = (r: SetRow): EvalSet => ({
  id: Number(r.id),
  name: r.name,
  practiceArea: r.practice_area,
  description: r.description,
  items: r.items,
  createdAt: r.created_at.toISOString(),
});
export const toItem = (r: ItemRow): Item => ({
  id: Number(r.id),
  question: r.question,
  context: r.context,
  goldAnswer: r.gold_answer,
  keyPoints: r.key_points,
  citations: r.citations,
  tags: r.tags,
});

const SET_COLS =
  "s.id, s.name, s.practice_area, s.description, s.created_at, (SELECT count(*)::int FROM items i WHERE i.set_id = s.id) AS items";
export const ITEM_COLS = "id, question, context, gold_answer, key_points, citations, tags";

export class EvalSetRepository {
  constructor(
    private readonly pool: pg.Pool,
    private readonly maxItems: number,
  ) {}

  async create(owner: number, s: { name: string; practiceArea: string; description: string }): Promise<EvalSet | null> {
    try {
      const { rows } = await this.pool.query<{ id: string }>(
        "INSERT INTO eval_sets (api_key_id, name, practice_area, description) VALUES ($1, $2, $3, $4) RETURNING id",
        [owner, s.name, s.practiceArea, s.description],
      );
      return (await this.get(owner, Number(rows[0]!.id)))!;
    } catch (err) {
      if (isUniqueViolation(err)) return null;
      throw err;
    }
  }

  async get(owner: number, id: number): Promise<EvalSet | undefined> {
    const { rows } = await this.pool.query<SetRow>(`SELECT ${SET_COLS} FROM eval_sets s WHERE s.api_key_id = $1 AND s.id = $2`, [
      owner,
      id,
    ]);
    return rows[0] && toSet(rows[0]);
  }

  async list(owner: number, page: PageQuery): Promise<EvalSet[]> {
    const { rows } = await this.pool.query<SetRow>(
      `SELECT ${SET_COLS} FROM eval_sets s WHERE s.api_key_id = $1 ORDER BY s.id DESC LIMIT $2 OFFSET $3`,
      [owner, page.limit, page.offset],
    );
    return rows.map(toSet);
  }

  /** Adds items up to the per-set cap; the set row is locked so two batches cannot both slip past it. */
  async addItems(setId: number, items: NewItem[]): Promise<{ added: number; full: boolean }> {
    return transaction(this.pool, async (client) => {
      await client.query("SELECT 1 FROM eval_sets WHERE id = $1 FOR UPDATE", [setId]);
      const { rows } = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM items WHERE set_id = $1", [setId]);
      const room = Math.max(0, this.maxItems - rows[0]!.n);
      const batch = items.slice(0, room);
      for (const i of batch)
        await client.query(
          "INSERT INTO items (set_id, question, context, gold_answer, key_points, citations, tags) VALUES ($1, $2, $3, $4, $5, $6, $7)",
          [setId, i.question, i.context, i.goldAnswer, JSON.stringify(i.keyPoints), JSON.stringify(i.citations), JSON.stringify(i.tags)],
        );
      return { added: batch.length, full: batch.length < items.length };
    });
  }

  async items(setId: number, page: PageQuery): Promise<Item[]> {
    const { rows } = await this.pool.query<ItemRow>(`SELECT ${ITEM_COLS} FROM items WHERE set_id = $1 ORDER BY id LIMIT $2 OFFSET $3`, [
      setId,
      page.limit,
      page.offset,
    ]);
    return rows.map(toItem);
  }
}
