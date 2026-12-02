"use client";
/* Approvals — one queue of every inventory document that is waiting for someone with approval authority.
   The decision itself is still taken on the document (its own guards, self-approval rules and permissions apply). */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckSquare } from "lucide-react";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { TableSearch } from "@/components/common/table-utility-bar";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { DOC_META, docUnits, type DocType, type InvDoc } from "@/lib/inventory-ops";

const waitingForApproval = (d: InvDoc) => DOC_META[d.type].actions(d.status).some((a) => a.needs === "approve");

export default function ApprovalsPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const { docs, ready } = useInventoryOps();
  const canApprove = allow(can, CAP.inventory.approve);
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const pending = useMemo(() => docs.filter(waitingForApproval), [docs]);
  const countOf = (t: DocType) => pending.filter((d) => d.type === t).length;
  const types = useMemo(() => [...new Set(pending.map((d) => d.type))], [pending]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pending
      .filter((d) => (tab === "all" || d.type === tab) && (!q || `${d.id} ${d.party} ${d.createdBy}`.toLowerCase().includes(q)))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [pending, tab, query]);

  const columns: InvColumn<InvDoc>[] = [
    { key: "id", min: 110, header: "Document", render: (d) => <Link href={`/inventory/docs/${d.id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{d.id}</Link> },
    { key: "type", min: 150, header: "Type", render: (d) => <span className="font-medium">{DOC_META[d.type].label}</span> },
    { key: "party", grow: true, header: "Store / Party", render: (d) => <span className="block truncate" title={d.party}>{d.party || "—"}</span> },
    { key: "units", min: 80, header: "Units", align: "right", render: (d) => <span className="tabular-nums">{docUnits(d)}</span> },
    { key: "by", min: 120, header: "Requested by", render: (d) => <span className="block truncate" title={d.createdBy}>{d.createdBy || "—"}</span> },
    { key: "date", min: 110, header: "Date", render: (d) => <span className="text-muted-foreground">{fmtDate(d.createdAt)}</span> },
    { key: "status", min: 150, header: "Status", align: "center", render: (d) => { const s = DOC_META[d.type].statuses[d.status]; return <ToneChip tone={s?.tone ?? "neutral"} label={s?.label ?? d.status} />; } },
  ];

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={CheckSquare} title="Approvals" subtitle="Everything waiting for an approver. Open a document to approve, reject or request a recount." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InvKpi label="Waiting" value={pending.length} icon={CheckSquare} tone="amber" hint={canApprove ? "You can approve these" : "View only"} />
        <InvKpi label="Loss & Damage" value={countOf("write_off")} icon={CheckSquare} tone="rose" hint="Write-offs to review" />
        <InvKpi label="Stock audits" value={countOf("stock_count")} icon={CheckSquare} tone="sky" hint="Counts to approve" />
        <InvKpi label="Other" value={pending.length - countOf("write_off") - countOf("stock_count")} icon={CheckSquare} tone="violet" hint="Transfers, claims, returns" />
      </div>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <StatusTabs value={tab} onChange={setTab}
          options={[{ value: "all", label: `All (${pending.length})` }, ...types.map((t) => ({ value: t, label: `${DOC_META[t].plural} (${countOf(t)})` }))]} />
        <TableSearch value={query} onChange={setQuery} placeholder="Search approvals by document number, store or requester…"
          animatedPrefix="Search by " animatedWords={["document number", "store", "requester"]} className="w-full sm:w-80" />
      </div>
      <InvTable fill columns={columns} rows={rows} rowKey={(d) => d.id} onRowClick={(d) => router.push(`/inventory/docs/${d.id}`)}
        itemLabel="approval" resetKey={`${tab}|${query}`}
        emptyTitle={ready ? "Nothing is waiting for approval" : "Loading…"} emptyHint="New requests appear here as soon as they are submitted." />
    </div>
  );
}
