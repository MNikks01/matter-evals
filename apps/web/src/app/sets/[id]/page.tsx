import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGet, configured, EvalSetSchema, Id, ItemListSchema, RunListSchema, VendorListSchema } from "@/lib/api";
import { when } from "@/lib/format";
import { ItemBuilder, StartRunForm } from "../../forms";
import { Badge, Empty, NeedsKey, Table, Td } from "../../ui";

export const dynamic = "force-dynamic";

export default async function SetPage({ params }: { params: Promise<{ id: string }> }) {
  if (!configured()) return <NeedsKey />;
  const id = Id.safeParse((await params).id);
  if (!id.success) notFound();
  const [set, items, runs, vendors] = await Promise.all([
    apiGet(`/v1/eval-sets/${id.data}`, EvalSetSchema),
    apiGet(`/v1/eval-sets/${id.data}/items?limit=100`, ItemListSchema),
    apiGet(`/v1/runs?setId=${id.data}&limit=100`, RunListSchema),
    apiGet("/v1/vendors?limit=100", VendorListSchema),
  ]);
  if (!set) notFound();
  return (
    <div className="space-y-8">
      <section className="space-y-1">
        <p className="text-sm text-zinc-500">
          <Link href="/" className="hover:underline">
            Eval sets
          </Link>
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">{set.name}</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          {set.practiceArea || "No practice area"} · {set.items} questions ·{" "}
          <Link href={`/sets/${set.id}/compare`} className="underline underline-offset-4">
            Compare vendors
          </Link>
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Runs</h2>
        <StartRunForm setId={set.id} vendors={(vendors?.vendors ?? []).map((v) => ({ id: v.id, name: v.name, api: v.url !== null }))} />
        <Table
          head={["Run", "Vendor", "Label", "Status", "Started (UTC)"]}
          empty={runs?.runs.length ? undefined : <Empty cols={5}>No runs yet.</Empty>}
        >
          {runs?.runs.map((r) => (
            <tr key={r.id}>
              <Td>
                <Link href={`/runs/${r.id}`} className="font-medium underline-offset-4 hover:underline">
                  #{r.id}
                </Link>
              </Td>
              <Td>{r.vendorName}</Td>
              <Td>{r.label || "—"}</Td>
              <Td>
                <Badge tone={r.status === "done" ? "good" : "neutral"}>{r.status}</Badge>
              </Td>
              <Td className="tabular-nums">{when(r.createdAt)}</Td>
            </tr>
          ))}
        </Table>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Questions</h2>
        <ItemBuilder setId={set.id} />
        <Table
          head={["#", "Question", "Reference answer", "Required authorities", "Tags"]}
          empty={items?.items.length ? undefined : <Empty cols={5}>No questions yet.</Empty>}
        >
          {items?.items.map((i) => (
            <tr key={i.id}>
              <Td className="tabular-nums text-zinc-500">{i.id}</Td>
              <Td className="max-w-xs">{i.question}</Td>
              <Td className="max-w-sm text-zinc-600 dark:text-zinc-400">{i.goldAnswer}</Td>
              <Td className="text-xs">{i.citations.join("; ") || "—"}</Td>
              <Td className="text-xs">{i.tags.join(", ") || "—"}</Td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  );
}
