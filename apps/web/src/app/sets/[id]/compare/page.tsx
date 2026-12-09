import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGet, CompareSchema, configured, EvalSetSchema, Id } from "@/lib/api";
import { pct } from "@/lib/format";
import { Badge, Empty, NeedsKey, Table, Td, verdictTone } from "../../../ui";

export const dynamic = "force-dynamic";

export default async function ComparePage({ params }: { params: Promise<{ id: string }> }) {
  if (!configured()) return <NeedsKey />;
  const id = Id.safeParse((await params).id);
  if (!id.success) notFound();
  const [set, cmp] = await Promise.all([
    apiGet(`/v1/eval-sets/${id.data}`, EvalSetSchema),
    apiGet(`/v1/eval-sets/${id.data}/compare`, CompareSchema),
  ]);
  if (!set || !cmp) notFound();
  return (
    <div className="space-y-6">
      <section className="space-y-1">
        <p className="text-sm text-zinc-500">
          <Link href={`/sets/${set.id}`} className="hover:underline">
            {set.name}
          </Link>
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Vendor comparison</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          The latest finished run of each vendor, best first. Accuracy counts a reviewer&apos;s verdict where there is one, else the
          judge&apos;s; judge agreement says how far to trust the unreviewed verdicts.
        </p>
      </section>
      <Table
        head={[
          "Vendor",
          "Accuracy",
          "Correct / partial / wrong",
          "Authorities cited",
          "Invented authority",
          "Reviewed",
          "Judge agreement",
          "Errors",
        ]}
        empty={cmp.runs.length ? undefined : <Empty cols={8}>No finished runs yet.</Empty>}
      >
        {cmp.runs.map((r) => (
          <tr key={r.id}>
            <Td>
              <Link href={`/runs/${r.id}`} className="font-medium underline-offset-4 hover:underline">
                {r.vendorName}
              </Link>
            </Td>
            <Td className="tabular-nums font-medium">{pct(r.summary.accuracy)}</Td>
            <Td className="tabular-nums">
              {r.summary.verdicts.correct} / {r.summary.verdicts.partial} / {r.summary.verdicts.incorrect}
            </Td>
            <Td className="tabular-nums">{pct(r.summary.citationRecall)}</Td>
            <Td className="tabular-nums">{r.summary.fabricatedAuthority}</Td>
            <Td className="tabular-nums">
              {r.summary.reviewed} of {r.summary.items}
            </Td>
            <Td className="tabular-nums">
              {r.summary.judgeAgreementOn ? `${pct(r.summary.judgeAgreement)} of ${r.summary.judgeAgreementOn}` : "—"}
            </Td>
            <Td className="tabular-nums">{r.summary.errors}</Td>
          </tr>
        ))}
      </Table>
      {cmp.runs.length > 0 && (
        <Table head={["Question", ...cmp.runs.map((r) => r.vendorName)]}>
          {cmp.items.map((i) => (
            <tr key={i.itemId}>
              <Td className="max-w-md">{i.question}</Td>
              {cmp.runs.map((r) => {
                const v = i.verdicts[String(r.id)] ?? null;
                return (
                  <Td key={r.id}>
                    <Badge tone={verdictTone(v)}>{v ?? "unruled"}</Badge>
                  </Td>
                );
              })}
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
