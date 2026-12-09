import { z } from "zod";

const Text = (max: number) => z.string().trim().min(1).max(max);
const List = (max: number, each: number) => z.array(Text(each)).max(max).default([]);

export const NewSet = z.object({
  name: Text(200),
  practiceArea: z.string().trim().max(100).default(""),
  description: z.string().trim().max(2_000).default(""),
});

/** One question from the firm's own work, with the answer its lawyers would accept. */
export const NewItem = z.object({
  question: Text(4_000),
  /** Facts of the matter the question depends on (anonymised); sent to vendors with the question. */
  context: z.string().trim().max(20_000).default(""),
  goldAnswer: Text(8_000),
  keyPoints: List(10, 300),
  citations: List(20, 300),
  tags: List(10, 50),
});
export type NewItem = z.infer<typeof NewItem>;
export const NewItems = z.object({ items: z.array(NewItem).min(1).max(100) });
