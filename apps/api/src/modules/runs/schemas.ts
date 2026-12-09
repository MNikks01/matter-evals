import { z } from "zod";

const Id = z.number().int().positive();
export const Verdict = z.enum(["correct", "partial", "incorrect"]);

export const NewRun = z.object({
  setId: Id,
  vendorId: Id,
  label: z.string().trim().max(200).default(""),
  /** Answers the firm collected from the vendor's own UI. Required for a vendor without an API. */
  answers: z
    .array(
      z.object({
        itemId: Id,
        answer: z.string().trim().min(1).max(20_000),
        citations: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
      }),
    )
    .max(500)
    .optional(),
});
export type NewRun = z.infer<typeof NewRun>;

export const RunListQuery = z.object({ setId: z.coerce.number().int().positive().optional() });
export const ReviewQuery = z.object({ runId: z.coerce.number().int().positive().optional() });

/** A reviewer's verdict; it overrides the judge's. */
export const Review = z.object({
  verdict: Verdict,
  note: z.string().trim().max(2_000).default(""),
  by: z.string().trim().min(1).max(100),
});

/** What a vendor's endpoint must return for each question. */
export const VendorReply = z.object({
  answer: z.string().trim().min(1).max(20_000),
  citations: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
});
