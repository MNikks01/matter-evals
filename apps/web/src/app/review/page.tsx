import { apiGet, configured, ReviewQueueSchema } from "@/lib/api";
import { AnswerCard } from "../AnswerCard";
import { ErrorNote, NeedsKey } from "../ui";

export const dynamic = "force-dynamic";

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  if (!configured()) return <NeedsKey />;
  const queue = (await apiGet("/v1/reviews?limit=50", ReviewQueueSchema))?.items ?? [];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Review queue</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          Answers the judge could not grade, or graded with a warning: a possibly invented authority, a missing required authority, or a
          verdict the citation check disagrees with. A lawyer&apos;s verdict replaces the judge&apos;s.
        </p>
      </section>
      <ErrorNote error={(await searchParams).error} />
      {queue.length === 0 ? (
        <p className="text-zinc-500">Nothing to review.</p>
      ) : (
        queue.map((i) => <AnswerCard key={i.id} item={i} back="/review" heading={`${i.vendorName} · run #${i.runId}`} />)
      )}
    </div>
  );
}
