import { randomBytes } from "node:crypto";
import type pg from "pg";
import { isUniqueViolation, type PageQuery } from "../../lib/params.js";

export interface Vendor {
  id: number;
  name: string;
  /** Null for a vendor whose answers the firm uploads (most legal AI tools have no API). */
  url: string | null;
  createdAt: string;
}

interface Row {
  id: string;
  name: string;
  url: string | null;
  created_at: Date;
}

const toVendor = (r: Row): Vendor => ({ id: Number(r.id), name: r.name, url: r.url, createdAt: r.created_at.toISOString() });

export class VendorRepository {
  constructor(private readonly pool: pg.Pool) {}

  /** The signing secret is returned here once; it is stored because every request to the vendor is signed with it. */
  async create(owner: number, v: { name: string; url?: string | undefined }): Promise<(Vendor & { signingSecret: string | null }) | null> {
    const secret = v.url ? `mvs_${randomBytes(24).toString("base64url")}` : null;
    try {
      const { rows } = await this.pool.query<Row>(
        "INSERT INTO vendors (api_key_id, name, url, signing_secret) VALUES ($1, $2, $3, $4) RETURNING id, name, url, created_at",
        [owner, v.name, v.url ?? null, secret],
      );
      return { ...toVendor(rows[0]!), signingSecret: secret };
    } catch (err) {
      if (isUniqueViolation(err)) return null;
      throw err;
    }
  }

  async get(owner: number, id: number): Promise<Vendor | undefined> {
    const { rows } = await this.pool.query<Row>("SELECT id, name, url, created_at FROM vendors WHERE api_key_id = $1 AND id = $2", [
      owner,
      id,
    ]);
    return rows[0] && toVendor(rows[0]);
  }

  async list(owner: number, page: PageQuery): Promise<Vendor[]> {
    const { rows } = await this.pool.query<Row>(
      "SELECT id, name, url, created_at FROM vendors WHERE api_key_id = $1 ORDER BY id DESC LIMIT $2 OFFSET $3",
      [owner, page.limit, page.offset],
    );
    return rows.map(toVendor);
  }
}
