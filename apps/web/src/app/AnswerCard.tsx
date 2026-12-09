import type { RunItem } from "@/lib/api";
import { ms, pct } from "@/lib/format";
import { ReviewForm } from "./ReviewForm";
import { Badge, FLAG_LABELS, verdictTone } from "./ui";

/** One answer under test, next to the reference, with the judge's reasoning and the review form. */
export function AnswerCard({ item, back, heading }: { item: RunItem; back: string; heading?: string }) {
  const final = item.status === "failed" ? "error" : (item.reviewVerdict ?? item.judgeVerdict);
  return (
    <article className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <header className="flex flex-wrap items-center gap-2">
        {heading && <span className="text-sm text-zinc-500">{heading}</span>}
        <Badge tone={verdictTone(final)}>{final ?? (item.status === "done" ? "needs review" : item.status)}</Badge>
        {item.reviewVerdict && <Badge tone="neutral">reviewed by {item.reviewedBy}</Badge>}
        {item.flags.map((f) => (
          <Badge key={f} tone="warn">
            {FLAG_LABELS[f] ?? f}
          </Badge>
        ))}
      </header>
      <p className="font-medium">{item.question}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1 text-sm">
          <h3 className="text-xs font-semibold uppercase text-zinc-500">Vendor answer</h3>
          <p className="whitespace-pre-wrap">{item.answer ?? item.error ?? "—"}</p>
          {item.answerCitations.length > 0 && <p className="text-xs text-zinc-500">Cites: {item.answerCitations.join("; ")}</p>}
        </div>
        <div className="space-y-1 text-sm">
          <h3 className="text-xs font-semibold uppercase text-zinc-500">Reference answer</h3>
          <p className="whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">{item.goldAnswer}</p>
          {item.citations.length > 0 && <p className="text-xs text-zinc-500">Requires: {item.citations.join("; ")}</p>}
        </div>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
        <div>
          <dt className="inline">Judge: </dt>
          <dd className="inline">{item.judge ? `${item.judge.verdict}. ${item.judge.reason}` : "—"}</dd>
        </div>
        <div>
          <dt className="inline">Authorities cited: </dt>
          <dd className="inline">{pct(item.citationRecall)}</dd>
        </div>
        <div>
          <dt className="inline">Latency: </dt>
          <dd className="inline">{ms(item.latencyMs)}</dd>
        </div>
        {item.reviewNote && (
          <div>
            <dt className="inline">Review note: </dt>
            <dd className="inline">{item.reviewNote}</dd>
          </div>
        )}
      </dl>
      {item.status === "done" && <ReviewForm runItemId={item.id} back={back} current={item.reviewVerdict} />}
    </article>
  );
}
