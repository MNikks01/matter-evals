export type Verdict = "correct" | "partial" | "incorrect";
export type Flag = "no_judge" | "fabricated_authority" | "missing_citations" | "judge_rule_conflict";

export interface Judgement {
  verdict: Verdict;
  keyPoints: boolean[];
  fabricatedAuthority: boolean;
  reason: string;
}

const SCORE: Record<Verdict, number> = { correct: 1, partial: 0.5, incorrect: 0 };
const STOP = new Set(["of", "the", "and", "in", "v", "vs", "versus", "no", "to", "a", "an"]);
const ALIASES: Record<string, string> = {
  section: "s",
  sec: "s",
  sections: "s",
  ss: "s",
  article: "art",
  articles: "art",
  rule: "r",
  order: "o",
};

/** Lower-cased tokens with legal abbreviations folded ("Section 74" and "s. 74" match; so do "Art. 21" and "Article 21"). */
export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean)
    .map((t) => ALIASES[t] ?? t);
}

/**
 * Share of the required authorities the answer cites, in its text or its citations list. An authority counts as cited
 * when every significant token of it appears, in any order ("s. 74 of the Indian Contract Act, 1872" cites "Indian
 * Contract Act 1872 Section 74"). Null when the item requires none.
 */
export function citationRecall(required: string[], answer: string, given: string[]): number | null {
  if (required.length === 0) return null;
  const have = new Set(tokens(`${answer} ${given.join(" ")}`));
  const hit = required.filter((c) =>
    tokens(c)
      .filter((t) => !STOP.has(t))
      .every((t) => have.has(t)),
  );
  return hit.length / required.length;
}

/** Why an item should be read by a person even when the judge has ruled. */
export function flagsFor(judge: Judgement | null, recall: number | null): Flag[] {
  const flags: Flag[] = [];
  if (!judge) flags.push("no_judge");
  if (judge?.fabricatedAuthority) flags.push("fabricated_authority");
  if (recall !== null && recall < 1) flags.push("missing_citations");
  if (judge?.verdict === "correct" && recall !== null && recall < 0.5) flags.push("judge_rule_conflict");
  return flags;
}

export interface ScoredItem {
  status: "queued" | "running" | "done" | "failed";
  tags: string[];
  judgeVerdict: Verdict | null;
  reviewVerdict: Verdict | null;
  citationRecall: number | null;
  flags: Flag[];
  latencyMs: number | null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const final = (i: ScoredItem) => i.reviewVerdict ?? i.judgeVerdict;

/**
 * A run's report. Accuracy counts correct as 1 and partial as 0.5, over items with a final verdict (the reviewer's,
 * else the judge's). Agreement is how often the judge matched the reviewer on items both ruled on, which is how far
 * to trust the judge on the items nobody reviewed.
 */
export function summarize(items: ScoredItem[]) {
  const done = items.filter((i) => i.status === "done");
  const ruled = done.filter((i) => final(i) !== null);
  const both = done.filter((i) => i.judgeVerdict !== null && i.reviewVerdict !== null);
  const recalls = done.flatMap((i) => (i.citationRecall === null ? [] : [i.citationRecall]));
  const latencies = done.flatMap((i) => (i.latencyMs === null ? [] : [i.latencyMs])).sort((a, b) => a - b);
  const byTag = new Map<string, number[]>();
  for (const i of ruled) for (const t of i.tags) byTag.set(t, [...(byTag.get(t) ?? []), SCORE[final(i)!]]);
  return {
    items: items.length,
    pending: items.filter((i) => i.status === "queued" || i.status === "running").length,
    errors: items.filter((i) => i.status === "failed").length,
    ruled: ruled.length,
    accuracy: mean(ruled.map((i) => SCORE[final(i)!])),
    verdicts: {
      correct: ruled.filter((i) => final(i) === "correct").length,
      partial: ruled.filter((i) => final(i) === "partial").length,
      incorrect: ruled.filter((i) => final(i) === "incorrect").length,
    },
    citationRecall: mean(recalls),
    fabricatedAuthority: done.filter((i) => i.flags.includes("fabricated_authority")).length,
    reviewed: done.filter((i) => i.reviewVerdict !== null).length,
    awaitingReview: done.filter((i) => i.reviewVerdict === null && (i.judgeVerdict === null || i.flags.length > 0)).length,
    judgeAgreement: both.length ? both.filter((i) => i.judgeVerdict === i.reviewVerdict).length / both.length : null,
    judgeAgreementOn: both.length,
    p50LatencyMs: latencies.length ? latencies[Math.floor((latencies.length - 1) / 2)]! : null,
    byTag: [...byTag].map(([tag, s]) => ({ tag, items: s.length, accuracy: mean(s)! })).sort((a, b) => a.tag.localeCompare(b.tag)),
  };
}
export type Summary = ReturnType<typeof summarize>;
