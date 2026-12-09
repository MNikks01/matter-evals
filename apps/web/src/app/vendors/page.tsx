import { apiGet, configured, VendorListSchema } from "@/lib/api";
import { when } from "@/lib/format";
import { NewVendorForm } from "../forms";
import { Empty, NeedsKey, Table, Td } from "../ui";

export const dynamic = "force-dynamic";

export default async function VendorsPage() {
  if (!configured()) return <NeedsKey />;
  const vendors = (await apiGet("/v1/vendors?limit=100", VendorListSchema))?.vendors ?? [];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Vendors</h1>
        <p className="max-w-2xl text-zinc-600 dark:text-zinc-400">
          A vendor with an HTTPS endpoint gets each question as a signed POST and answers with JSON. For tools without an API, upload the
          answers you collected when you start a run.
        </p>
      </section>
      <NewVendorForm />
      <Table
        head={["Vendor", "How answers arrive", "Added (UTC)"]}
        empty={vendors.length ? undefined : <Empty cols={3}>No vendors yet.</Empty>}
      >
        {vendors.map((v) => (
          <tr key={v.id}>
            <Td className="font-medium">{v.name}</Td>
            <Td className="text-sm">{v.url ?? "Uploaded answers"}</Td>
            <Td className="tabular-nums">{when(v.createdAt)}</Td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
