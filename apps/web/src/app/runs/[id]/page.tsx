import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGet, configured, Id, RunItemsSchema, RunSchema } from "@/lib/api";
import { ms, pct } from "@/lib/format";
import { AnswerCard } from "../../AnswerCard";
import { Badge, ErrorNote, NeedsKey } from "../../ui";

export const dynamic = "force-dynamic";

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
    <dt className="text-xs text-zinc-500">{label}</dt>
    <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
  </div>
);

export default async function RunPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  if (!configured()) return <NeedsKey />;
  const id = Id.safeParse((await params).id);
  if (!id.success) notFound();
  const [run, items] = await Promise.all([apiGet(`/v1/runs/${id.data}`, RunSchema), apiGet(`/v1/runs/${id.data}/items`, RunItemsSchema)]);
  if (!run || !items) notFound();
  const s = run.summary;
  return (
    <div className="space-y-6">
      <section className="space-y-1">
        <p className="text-sm text-zinc-500">
          <Link href={`/sets/${run.setId}`} className="hover:underline">
            {run.setName}
          </Link>
        </p>
        <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
          {run.vendorName} <Badge tone={run.status === "done" ? "good" : "neutral"}>{run.status}</Badge>
        </h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Run #{run.id}
          {run.label && ` · ${run.label}`}
          {s.pending > 0 && ` · ${s.pending} of ${s.items} still scoring`}
        </p>
      </section>
      <ErrorNote error={(await searchParams).error} />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Accuracy" value={pct(s.accuracy)} />
        <Stat label="Correct / partial / wrong" value={`${s.verdicts.correct}/${s.verdicts.partial}/${s.verdicts.incorrect}`} />
        <Stat label="Authorities cited" value={pct(s.citationRecall)} />
        <Stat label="Invented authority" value={String(s.fabricatedAuthority)} />
        <Stat label="Awaiting review" value={String(s.awaitingReview)} />
        <Stat label="Median latency" value={ms(s.p50LatencyMs)} />
      </dl>
      {s.byTag.length > 0 && (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          By tag: {s.byTag.map((t) => `${t.tag} ${pct(t.accuracy)} (${t.items})`).join(" · ")}
        </p>
      )}
      <section className="space-y-3">
        {items.items.map((i) => (
          <AnswerCard key={i.id} item={i} back={`/runs/${run.id}`} />
        ))}
      </section>
    </div>
  );
}
