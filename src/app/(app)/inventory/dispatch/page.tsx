"use client";
/* Dispatch Information — goods that have left a store and are on the way: store transfers in transit
   and parts sent back to vendors. Read-only view built from the real documents. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PackageOpen } from "lucide-react";
import { ItemsBox, VendorBox } from "@/components/inventory/party-cells";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvKpi, InvPageHeader } from "@/components/inventory/inv-ui";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { TableSearch } from "@/components/common/table-utility-bar";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { DOC_META, docUnits, type InvDoc } from "@/lib/inventory-ops";

const isDispatched = (d: InvDoc) => (d.type === "transfer" && d.status === "in_transit") || (d.type === "vendor_return" && d.status === "sent");

export default function DispatchPage() {
  const router = useRouter();
  const { docs, ready } = useInventoryOps();
  const [query, setQuery] = useState("");
  const onTheWay = useMemo(() => docs.filter(isDispatched), [docs]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return onTheWay.filter((d) => !q || `${d.id} ${d.party} ${d.lines.map((l) => l.name).join(" ")}`.toLowerCase().includes(q));
  }, [onTheWay, query]);
  const units = onTheWay.reduce((n, d) => n + docUnits(d), 0);
  const columns: InvColumn<InvDoc>[] = [
    { key: "id", pct: 11, align: "center", header: "Document", render: (d) => <Link href={`/inventory/docs/${d.id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{d.id}</Link> },
    { key: "type", pct: 13, align: "center", header: "Type", render: (d) => <span className="font-medium">{DOC_META[d.type].label}</span> },
    { key: "party", pct: 21, align: "center", header: "Going to", render: (d) => <VendorBox name={d.party} /> },
    { key: "items", pct: 25, align: "center", header: "Items", render: (d) => <ItemsBox lines={d.lines} units={docUnits(d)} docId={d.id} /> },
    { key: "units", pct: 8, header: "Units", align: "center", render: (d) => <span className="tabular-nums">{docUnits(d)}</span> },
    { key: "date", pct: 11, header: "Dispatched", align: "center", render: (d) => <span className="text-muted-foreground">{fmtDate(d.updatedAt)}</span> },
    { key: "status", pct: 11, header: "Status", align: "center", render: (d) => { const s = DOC_META[d.type].statuses[d.status]; return <ToneChip tone={s?.tone ?? "neutral"} label={s?.label ?? d.status} />; } },
  ];
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={PackageOpen} title="Dispatch Information" subtitle="Stock that has left a store and has not arrived yet." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <InvKpi label="On the way" value={onTheWay.length} icon={PackageOpen} tone="sky" hint="Open dispatches" />
        <InvKpi label="Units moving" value={units} icon={PackageOpen} tone="brand" hint="Across all dispatches" />
        <InvKpi label="Store transfers" value={onTheWay.filter((d) => d.type === "transfer").length} icon={PackageOpen} tone="violet" hint="Waiting to be received" />
      </div>
      <div className="flex justify-end">
        <TableSearch value={query} onChange={setQuery} placeholder="Search dispatches by document number, destination or item…"
          animatedPrefix="Search by " animatedWords={["document number", "destination", "item name"]} className="w-full sm:w-80" />
      </div>
      <InvTable fill columns={columns} rows={rows} rowKey={(d) => d.id} onRowClick={(d) => router.push(`/inventory/docs/${d.id}`)}
        itemLabel="dispatch" resetKey={query} emptyTitle={ready ? "Nothing is on the way" : "Loading…"} emptyHint="Dispatched transfers and vendor returns show here until they are received or credited." />
    </div>
  );
}
