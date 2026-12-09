import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { PageQuery } from "../../lib/params.js";
import { assertSafeUrl, UnsafeUrlError } from "./endpoint.js";
import type { VendorRepository } from "./repository.js";

const NewVendor = z.object({ name: z.string().trim().min(1).max(200), url: z.string().max(2_000).optional() });

/** Vendors under test. An HTTPS vendor is checked against private addresses now, and again on every call. */
export function vendorRoutes({
  repo,
  authenticate,
  idempotency,
  allowInsecure,
}: {
  repo: VendorRepository;
  authenticate: RequestHandler;
  idempotency: RequestHandler;
  allowInsecure: boolean;
}): Router {
  const router = Router();

  router.post("/v1/vendors", authenticate, idempotency, async (req, res) => {
    const body = NewVendor.parse(req.body);
    try {
      if (body.url) body.url = (await assertSafeUrl(body.url, allowInsecure)).toString();
    } catch (err) {
      if (err instanceof UnsafeUrlError) return void res.status(400).json({ error: err.message });
      throw err;
    }
    const vendor = await repo.create(res.locals.apiKeyId!, body);
    if (!vendor) return void res.status(409).json({ error: "A vendor with this name already exists" });
    res.status(201).json(vendor);
  });

  router.get("/v1/vendors", authenticate, async (req, res) => {
    const page = PageQuery.parse(req.query);
    res.json({ ...page, vendors: await repo.list(res.locals.apiKeyId!, page) });
  });

  return router;
}
