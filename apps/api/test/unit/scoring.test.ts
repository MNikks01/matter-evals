import { describe, expect, it } from "vitest";
import { citationRecall, flagsFor, summarize, tokens, type ScoredItem } from "../../src/modules/runs/scoring.js";

describe("citation check", () => {
  it("folds legal abbreviations and ignores order and punctuation", () => {
    expect(tokens("s. 74 of the Indian Contract Act, 1872")).toEqual(["s", "74", "of", "the", "indian", "contract", "act", "1872"]);
    expect(tokens("Article 21")).toEqual(tokens("Art. 21"));
  });

  it("counts a required authority as cited when all its significant words appear, in the answer or its citation list", () => {
    const required = ["Indian Contract Act 1872 Section 74", "Kailash Nath Associates v. DDA"];
    expect(citationRecall(required, "Under s. 74 of the Indian Contract Act, 1872 ...", [])).toBe(0.5);
    expect(citationRecall(required, "Reasonable compensation only.", ["ICA 1872", "Kailash Nath Associates vs DDA"])).toBe(0.5);
    expect(citationRecall(required, "s.74, Indian Contract Act 1872; Kailash Nath Associates v DDA (2015)", [])).toBe(1);
    // Section 7 is not section 74.
    expect(citationRecall(["Indian Contract Act 1872 Section 74"], "s. 7 of the Indian Contract Act 1872", [])).toBe(0);
    expect(citationRecall([], "anything", [])).toBeNull();
  });
});

describe("flags", () => {
  const judge = { verdict: "correct" as const, keyPoints: [true], fabricatedAuthority: false, reason: "" };
  it("sends unjudged, fabricated, under-cited and conflicting items to a reviewer", () => {
    expect(flagsFor(null, null)).toEqual(["no_judge"]);
    expect(flagsFor(judge, 1)).toEqual([]);
    expect(flagsFor(judge, null)).toEqual([]);
    expect(flagsFor({ ...judge, fabricatedAuthority: true }, 1)).toEqual(["fabricated_authority"]);
    expect(flagsFor(judge, 0.5)).toEqual(["missing_citations"]);
    expect(flagsFor(judge, 0)).toEqual(["missing_citations", "judge_rule_conflict"]);
    expect(flagsFor({ ...judge, verdict: "incorrect" }, 0)).toEqual(["missing_citations"]);
  });
});

describe("run report", () => {
  const item = (o: Partial<ScoredItem>): ScoredItem => ({
    status: "done",
    tags: [],
    judgeVerdict: "correct",
    reviewVerdict: null,
    citationRecall: 1,
    flags: [],
    latencyMs: 100,
    ...o,
  });

  it("scores final verdicts, lets reviewers override the judge, and measures how often they agree", () => {
    const s = summarize([
      item({ tags: ["contract"] }), // correct
      item({ tags: ["contract"], judgeVerdict: "correct", reviewVerdict: "partial", flags: ["missing_citations"], citationRecall: 0.5 }),
      item({ tags: ["arbitration"], judgeVerdict: "incorrect", reviewVerdict: "incorrect", latencyMs: 300 }),
      item({ judgeVerdict: null, flags: ["no_judge"], latencyMs: 200 }), // waiting for a reviewer
      item({ status: "failed", judgeVerdict: null, latencyMs: null }),
      item({ status: "queued", judgeVerdict: null, latencyMs: null }),
    ]);
    expect(s).toMatchObject({
      items: 6,
      pending: 1,
      errors: 1,
      ruled: 3,
      accuracy: 0.5, // (1 + 0.5 + 0) / 3
      verdicts: { correct: 1, partial: 1, incorrect: 1 },
      reviewed: 2,
      awaitingReview: 1,
      judgeAgreement: 0.5,
      judgeAgreementOn: 2,
      p50LatencyMs: 100,
    });
    expect(s.citationRecall).toBeCloseTo(0.875);
    expect(s.byTag).toEqual([
      { tag: "arbitration", items: 1, accuracy: 0 },
      { tag: "contract", items: 2, accuracy: 0.75 },
    ]);
  });

  it("reports nothing it cannot know", () => {
    expect(summarize([])).toMatchObject({ accuracy: null, citationRecall: null, judgeAgreement: null, p50LatencyMs: null });
  });
});
