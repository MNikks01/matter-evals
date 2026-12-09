import type { Metrics } from "../../lib/metrics.js";
import { backoffMs } from "../../lib/retry.js";
import { LlmError, type Llm } from "../llm/claude.js";
import { postQuestion, VendorError } from "../vendors/endpoint.js";
import type { ClaimedItem, RunRepository } from "./repository.js";
import { VendorReply } from "./schemas.js";
import { citationRecall, flagsFor, type Judgement } from "./scoring.js";

export interface RunWorkerDeps {
  repo: RunRepository;
  llm: Llm;
  metrics: Metrics;
  log: { error(obj: object, msg: string): void };
  maxAttempts: number;
  vendor: { allowInsecure: boolean; timeoutMs: number };
  random?: () => number;
}

/**
 * Scores one item: gets the vendor's answer (uploaded, or by a signed call to its endpoint), checks the required
 * authorities in code, and asks the judge. The answer is saved before judging, so a retry never calls the vendor twice.
 * Retryable failures go back on the queue with backoff. When the judge fails for good, the item finishes without a
 * judge verdict and waits for a reviewer, rather than failing the vendor for the judge's fault.
 */
export async function processItem(item: ClaimedItem, d: RunWorkerDeps): Promise<void> {
  if (item.attempts > d.maxAttempts) return d.repo.fail(item, `gave up after ${d.maxAttempts} attempts`);

  let answer = item.answer;
  let given = item.answerCitations;
  if (answer === null) {
    if (item.submitted || !item.url || !item.secret) {
      d.metrics.items.inc({ outcome: "error" });
      return d.repo.fail(item, "no answer was uploaded for this item");
    }
    try {
      const res = await d.metrics.track("vendor", () =>
        postQuestion(item.url!, item.secret!, { itemId: item.id, question: item.question, context: item.context }, d.vendor),
      );
      const reply = VendorReply.safeParse(res.body);
      if (!reply.success) throw new VendorError("vendor reply does not match the contract ({answer, citations?})", false);
      answer = reply.data.answer;
      given = reply.data.citations;
      await d.repo.saveAnswer(item.id, answer, given, res.latencyMs);
    } catch (err) {
      const e = err instanceof VendorError ? err : new VendorError("vendor call failed", false);
      if (e.retryable && item.attempts < d.maxAttempts) return d.repo.retry(item.id, backoffMs(item.attempts, d.random), e.message);
      d.metrics.items.inc({ outcome: "error" });
      return d.repo.fail(item, e.message);
    }
  }

  const recall = citationRecall(item.citations, answer, given);
  let judge: Judgement | null = null;
  let error: string | null = null;
  if (d.llm.enabled) {
    try {
      judge = await d.metrics.track("anthropic", () =>
        d.llm.judge({
          question: item.question,
          context: item.context,
          goldAnswer: item.goldAnswer,
          keyPoints: item.keyPoints,
          citations: item.citations,
          answer,
        }),
      );
      d.metrics.llmCalls.inc({ purpose: "judge", status: "ok" });
    } catch (err) {
      const e = err instanceof LlmError ? err : new LlmError("judge failed", false);
      if (e.retryable && item.attempts < d.maxAttempts) {
        d.metrics.llmCalls.inc({ purpose: "judge", status: "retry" });
        return d.repo.retry(item.id, backoffMs(item.attempts, d.random), e.message);
      }
      d.metrics.llmCalls.inc({ purpose: "judge", status: "failed" });
      d.log.error({ err, runItemId: item.id }, "judge failed; the item waits for a reviewer");
      error = `judge failed: ${e.message}`;
    }
  }
  const flags = flagsFor(judge, recall);
  d.metrics.items.inc({ outcome: judge ? judge.verdict : "unjudged" });
  await d.repo.complete(item, { recall, judge, flags, error });
}
