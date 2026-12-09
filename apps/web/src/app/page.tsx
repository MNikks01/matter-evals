import Link from "next/link";
import { apiGet, configured, SetListSchema } from "@/lib/api";
import { when } from "@/lib/format";
import { NewSetForm } from "./forms";
import { Empty, NeedsKey, Table, Td } from "./ui";

export const dynamic = "force-dynamic";

export default async function SetsPage() {
  if (!configured()) return <NeedsKey />;
  const sets = (await apiGet("/v1/eval-sets?limit=100", SetListSchema))?.evalSets ?? [];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Eval sets</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          Private question sets from your own matters, with the answers your lawyers would accept. Run each legal AI vendor on the same set,
          let the judge grade it, and have a lawyer confirm the verdicts that matter.
        </p>
      </section>
      <NewSetForm />
      <Table
        head={["Eval set", "Practice area", "Questions", "Created (UTC)"]}
        empty={sets.length ? undefined : <Empty cols={4}>No eval sets yet.</Empty>}
      >
        {sets.map((s) => (
          <tr key={s.id}>
            <Td>
              <Link href={`/sets/${s.id}`} className="font-medium underline-offset-4 hover:underline">
                {s.name}
              </Link>
            </Td>
            <Td>{s.practiceArea || "—"}</Td>
            <Td className="tabular-nums">{s.items}</Td>
            <Td className="tabular-nums">{when(s.createdAt)}</Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
