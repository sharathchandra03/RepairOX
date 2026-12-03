"use client";

/* Inventory → Vendors: supplier master used by Purchase Orders, GRNs, vendor
   returns and warranty claims. */

import { useEffect, useMemo, useState } from "react";
import { Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Can } from "@/components/common/can";
import { AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { TableSearch } from "@/components/common/table-utility-bar";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvPageHeader } from "@/components/inventory/inv-ui";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import type { Vendor } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";
import { vendorPayables } from "@/lib/vendor-payables";

const blank = (id: string): Vendor => ({ id, name: "", contactPerson: "", phone: "", email: "", gstNumber: "", address: "", paymentTerms: "", leadTimeDays: undefined, notes: "", active: true });

export default function VendorsPage() {
  const { vendors, docs, newVendorId } = useInventoryOps();
  const { can } = usePermissions();
  const canManage = allow(can, CAP.inventory.vendors);
  const [query, setQuery] = useState("");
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
  const pay = useMemo(() => vendorPayables(docs, vendors), [docs, vendors]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return vendors.filter((v) => !q || `${v.name} ${v.contactPerson} ${v.phone} ${v.email} ${v.gstNumber}`.toLowerCase().includes(q));
  }, [vendors, query]);


  const columns: InvColumn<Vendor>[] = [
    { key: "name", grow: true, header: "Vendor", render: (v) => <div className="min-w-0"><p className="truncate font-semibold" title={v.name}>{v.name}</p><p className="truncate text-[11.5px] text-muted-foreground">{v.id}{v.gstNumber ? ` · GST ${v.gstNumber}` : ""}</p></div> },
    { key: "contact", header: "Contact", render: (v) => <span className="block truncate" title={v.contactPerson}>{v.contactPerson || "—"}</span> },
    { key: "phone", header: "Phone / Email", render: (v) => <div className="min-w-0"><p className="truncate">{v.phone || "—"}</p><p className="truncate text-[11.5px] text-muted-foreground">{v.email}</p></div> },
    { key: "terms", header: "Payment terms", render: (v) => <span className="block truncate text-muted-foreground">{v.paymentTerms || "—"}</span> },
    { key: "lead", header: "Lead time", align: "right", render: (v) => <span className="tabular-nums text-muted-foreground">{v.leadTimeDays != null ? `${v.leadTimeDays} d` : "—"}</span> },
    { key: "po", header: "Open POs", align: "right", render: (v) => <span className="font-semibold tabular-nums">{openPos.get(v.name) ?? 0}</span> },
    { key: "due", header: "Outstanding", align: "right", hidden: !canCost, render: (v) => {
      const r = pay.byVendor.get(v.name);
      if (!r || r.outstanding <= 0) return <span className="text-muted-foreground">—</span>;
      return <div className="text-right"><p className="font-bold tabular-nums">{formatINR(r.outstanding)}</p>{r.overdue > 0 && <p className="text-[11px] font-semibold text-rose-600">{formatINR(r.overdue)} past due</p>}</div>;
    } },
    { key: "status", min: 130, header: "Status", render: (v) => <span className={cn("flex h-7 w-full items-center justify-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", v.active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-zinc-100 text-zinc-600 ring-zinc-200")}>{v.active ? "Active" : "Inactive"}</span> },
  ];

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader
        icon={Truck}
        title="Vendors"
        subtitle="Suppliers you buy parts from"
        actions={<Can permission={CAP.inventory.vendors}><Button className="gap-2" onClick={() => setEdit(blank(newVendorId()))}><Plus className="h-4 w-4" />Add Vendor</Button></Can>}
      />
      <div className="flex justify-end">
        <TableSearch value={query} onChange={setQuery} placeholder="Search vendors by name, contact, phone, email or GST…" animatedPrefix="Search by " animatedWords={["vendor name", "contact", "phone", "GST number"]} className="w-full sm:w-72" />
      </div>
      <InvTable
        columns={columns} rows={rows} rowKey={(v) => v.id} itemLabel="vendor"
        onRowClick={canManage ? (v) => setEdit(v) : undefined}
        emptyTitle="No vendors yet" emptyHint="Add your first vendor to start raising purchase orders."
        resetKey={query}
      />

      <AddVendorModal open={!!edit} vendor={edit} onClose={() => setEdit(null)} />
    </div>
  );
}
