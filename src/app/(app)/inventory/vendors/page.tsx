"use client";

/* Inventory → Vendors: supplier master used by Purchase Orders, GRNs, vendor
   returns and warranty claims. */

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Can } from "@/components/common/can";
import { BulkBar } from "@/components/inventory/bulk-bar";
import { toast } from "@/components/ui/toaster";
import { AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { TableSearch } from "@/components/common/table-utility-bar";
import { VendorBox } from "@/components/inventory/party-cells";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { Select } from "@/components/ui/input";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import type { Vendor } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";
import { usePayables } from "@/lib/payables-context";
import { vendorSummaries } from "@/lib/supplier-payables";

const blank = (id: string): Vendor => ({ id, name: "", contactPerson: "", phone: "", email: "", gstNumber: "", address: "", paymentTerms: "", leadTimeDays: undefined, notes: "", active: true });

export default function VendorsPage() {
  const router = useRouter();
  const { vendors, docs, newVendorId, removeVendors } = useInventoryOps();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { can } = usePermissions();
  const canManage = allow(can, CAP.inventory.vendors);
  const [query, setQuery] = useState("");
  const dateF = useInvDateFilter();
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [balance, setBalance] = useState<"all" | "owed" | "overdue" | "openpo" | "none">("all");
  const [edit, setEdit] = useState<Vendor | null>(null);
  // "+ Add" menu deep link: ?new=1 opens the Add Vendor form.
  useEffect(() => {
    if (canManage && new URLSearchParams(window.location.search).get("new") === "1") setEdit(blank(newVendorId()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage]);

  const openPos = useMemo(() => {
    const m = new Map<string, number>();
    docs.filter((d) => d.type === "purchase_order" && (d.status === "sent" || d.status === "partial")).forEach((d) => m.set(d.party, (m.get(d.party) ?? 0) + 1));
    return m;
  }, [docs]);

  const canCost = allow(can, CAP.sensitive.viewCost);
  const { bills, payments, allocations } = usePayables();
  const pay = useMemo(() => ({ byVendor: new Map(vendorSummaries(bills, payments, allocations, docs).map((r) => [r.vendor, { outstanding: r.outstanding + r.unbilled - r.advances - r.credits, overdue: r.overdue }])) }), [bills, payments, allocations, docs]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return vendors.filter((v) => {
      if (q && !`${v.name} ${v.contactPerson} ${v.phone} ${v.email} ${v.gstNumber}`.toLowerCase().includes(q)) return false;
      if (status !== "all" && v.active !== (status === "active")) return false;
      if (dateF.preset !== "all" && !(v.createdAt && dateF.matches(v.createdAt))) return false;   // date = when the supplier was added
      if (balance !== "all") {
        const r = pay.byVendor.get(v.name), po = openPos.get(v.name) ?? 0;
        if (balance === "owed" && !(r && r.outstanding > 0)) return false;
        if (balance === "overdue" && !(r && r.overdue > 0)) return false;
        if (balance === "openpo" && po === 0) return false;
        if (balance === "none" && ((r && r.outstanding > 0) || po > 0)) return false;
      }
      return true;
    });
  }, [vendors, query, status, balance, dateF.preset, dateF.matches, pay, openPos]); // eslint-disable-line react-hooks/exhaustive-deps


  const columns: InvColumn<Vendor>[] = [
    { key: "name", pct: 22, align: "center", header: "Vendor", render: (v) => <VendorBox name={v.name} sub={`${v.id}${v.gstNumber ? ` · GST ${v.gstNumber}` : ""}`} /> },
    { key: "contact", pct: 12, align: "center", header: "Contact", render: (v) => <span className="block truncate" title={v.contactPerson}>{v.contactPerson || "—"}</span> },
    { key: "phone", pct: 18, align: "center", header: "Phone / Email", render: (v) => <div className="min-w-0"><p className="truncate">{v.phone || "—"}</p><p className="truncate text-[11.5px] text-muted-foreground">{v.email}</p></div> },
    { key: "terms", pct: 12, align: "center", header: <span className="whitespace-nowrap">Payment terms</span>, render: (v) => <span className="block truncate text-muted-foreground">{v.paymentTerms || "—"}</span> },
    { key: "lead", pct: 9, align: "center", header: <span className="whitespace-nowrap">Lead time</span>, render: (v) => <span className="tabular-nums text-muted-foreground">{v.leadTimeDays != null ? `${v.leadTimeDays} d` : "—"}</span> },
    { key: "po", pct: 8, align: "center", header: <span className="whitespace-nowrap">Open POs</span>, render: (v) => <span className="font-semibold tabular-nums">{openPos.get(v.name) ?? 0}</span> },
    { key: "due", pct: 12, align: "center", header: "Outstanding", hidden: !canCost, render: (v) => {
      const r = pay.byVendor.get(v.name);
      if (!r || r.outstanding <= 0) return <span className="text-muted-foreground">—</span>;
      return <div className="text-center"><p className="font-bold tabular-nums">{formatINR(r.outstanding)}</p>{r.overdue > 0 && <p className="text-[11px] font-semibold text-rose-600">{formatINR(r.overdue)} past due</p>}</div>;
    } },
    { key: "status", pct: 9, align: "center", header: "Status", render: (v) => <span className={cn("flex h-7 w-full items-center justify-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", v.active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-zinc-100 text-zinc-600 ring-zinc-200")}>{v.active ? "Active" : "Inactive"}</span> },
  ];

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader
        icon={Truck}
        title="Vendors"
        subtitle="Suppliers you buy parts from"
        actions={<><TableSearch value={query} onChange={setQuery} placeholder="Search vendors by name, contact, phone, email or GST…" animatedPrefix="Search by " animatedWords={["vendor name", "contact", "phone", "GST number"]} className="w-full sm:w-72" /><Can permission={CAP.inventory.vendors}><Button className="gap-2" onClick={() => setEdit(blank(newVendorId()))}><Plus className="h-4 w-4" />Add Vendor</Button></Can></>}
      />
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {dateF.strip}
          <StatusTabs value={status} onChange={setStatus} options={[{ value: "all", label: `All (${vendors.length})` }, { value: "active", label: `Active (${vendors.filter((v) => v.active).length})` }, { value: "inactive", label: `Inactive (${vendors.filter((v) => !v.active).length})` }]} />
          {canCost && <Select className="h-[34px] w-56" value={balance} onChange={(e) => setBalance(e.target.value as typeof balance)} options={[{ label: "Any balance", value: "all" }, { label: "We owe them money", value: "owed" }, { label: "Has overdue bills", value: "overdue" }, { label: "Has open purchase orders", value: "openpo" }, { label: "Nothing owed or open", value: "none" }]} />}
        </div>
        <p className="text-[12px] text-muted-foreground">Date filters by when the supplier was added.</p>
      </div>
      {dateF.picker}
      {canManage && (() => {
        const chosen = vendors.filter((v) => selected.has(v.id));
        // A supplier that already has purchase documents is kept so those records stay traceable.
        const free = chosen.filter((v) => !docs.some((d) => d.party === v.name));
        return <BulkBar count={chosen.length} deletable={free.length} noun={free.length === 1 ? "supplier" : "suppliers"}
          note="suppliers with purchase documents are kept; mark them inactive instead" onClear={() => setSelected(new Set())}
          onDelete={async () => { const n = await removeVendors(free.map((v) => v.id)); setSelected(new Set()); if (n) toast.success(`${n} supplier${n === 1 ? "" : "s"} deleted`); }} />;
      })()}
      <InvTable
        fill
        selectable={canManage} selected={selected} onSelectedChange={setSelected} selectLabel="Select all suppliers"
        columns={columns} rows={rows} rowKey={(v) => v.id} itemLabel="vendor"
        onRowClick={(v) => router.push(`/inventory/vendors/${encodeURIComponent(v.id)}`)}
        emptyTitle="No vendors yet" emptyHint="Add your first vendor to start raising purchase orders."
        resetKey={`${query}|${status}|${balance}|${dateF.key}`}
      />

      <AddVendorModal open={!!edit} vendor={edit} onClose={() => setEdit(null)} onSaved={(v) => router.push(`/inventory/vendors/${encodeURIComponent(v.id)}`)} />
    </div>
  );
}
