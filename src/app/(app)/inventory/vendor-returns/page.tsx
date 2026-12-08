"use client";
/* Purchase Returns list: search by return, vendor, SKU, Item ID or purchase reference; filter by
   status, reason, settlement and store. Legacy (pre-workflow) returns appear in the same list. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { TableSearch } from "@/components/common/table-utility-bar";
import { ScrollHint } from "@/components/common/scroll-hint";
import { ItemsBox, VendorBox } from "@/components/inventory/party-cells";
import { BulkBar } from "@/components/inventory/bulk-bar";
import { toast } from "@/components/ui/toaster";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvPageHeader, StatusTabs, useInventoryScope } from "@/components/inventory/inv-ui";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ToneStatus, fmtDate } from "@/components/inventory/doc-ui";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { DOC_META, type InvDoc } from "@/lib/inventory-ops";
import { PRIMARY_REASONS, isV2, linePurchaseRef, mapLegacyReason, reasonLabel, resolutionLabel, returnTotals } from "@/lib/vendor-return";
import { formatINR } from "@/lib/utils";

const meta = DOC_META.vendor_return;

export default function PurchaseReturnsPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const { docsOfType, ready, removeDoc } = useInventoryOps();
  const [deleteDoc, setDeleteDoc] = useState<InvDoc | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { inventory } = useInventoryScope();
  const dateF = useInvDateFilter();
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("all");
  const [store, setStore] = useState("all");
  const [settle, setSettle] = useState("all");

  const storeOf = (d: InvDoc) => (typeof d.data.storeName === "string" && d.data.storeName ? d.data.storeName : inventory.find((i) => i.id === d.lines[0]?.itemId)?.store ?? "");
  const reasonOf = (d: InvDoc) => (isV2(d) ? String(d.data.primaryReason ?? "") : mapLegacyReason(d.lines[0]?.reason ?? ""));
  const base = useMemo(() => docsOfType("vendor_return").filter((d) => dateF.matches(d.createdAt)), [docsOfType, dateF.matches]); // eslint-disable-line react-hooks/exhaustive-deps
  const stores = useMemo(() => [...new Set(base.map(storeOf).flatMap((s) => s.split(", ")).filter(Boolean))].sort(), [base, inventory]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return base.filter((d) => {
      if (tab !== "all" && d.status !== tab) return false;
      if (reason !== "all" && reasonOf(d) !== reason) return false;
      if (store !== "all" && !storeOf(d).split(", ").includes(store)) return false;
      if (settle !== "all") { const t = returnTotals(d.lines); const any = d.lines.some((l) => l.settlement); if ((settle === "settled") !== (any && t.settled > 0)) return false; }
      if (!q) return true;
      const hay = `${d.id} ${d.party} ${d.ref} ${d.lines.map((l) => `${l.name} ${l.itemId} ${l.unit?.unitCode ?? ""} ${l.unit?.serial ?? ""} ${linePurchaseRef(l)}`).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [base, tab, reason, store, settle, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const canCreate = allow(can, CAP.vendorReturn.create);
  const columns: InvColumn<InvDoc>[] = [
    { key: "id", pct: 9, header: "Return ID", render: (d) => <Link href={`/inventory/docs/${d.id}`} onClick={(e) => e.stopPropagation()} className="whitespace-nowrap font-bold text-[#4361EE] hover:underline">{d.id}</Link> },
    { key: "date", pct: 9, header: "Created", render: (d) => <span className="whitespace-nowrap font-medium text-foreground/80">{fmtDate(d.createdAt)}</span> },
    { key: "vendor", pct: 15, align: "center", header: "Vendor", render: (d) => <VendorBox name={d.party} /> },
    { key: "store", pct: 10, header: "Store", render: (d) => <span className="block truncate font-medium text-foreground/80" title={storeOf(d)}>{storeOf(d) || "—"}</span> },
    { key: "items", pct: 15, align: "center", header: "Items", render: (d) => <ItemsBox lines={d.lines} units={d.lines.reduce((n, l) => n + (l.unit ? 1 : l.qty || 0), 0)} docId={d.id} showCost /> },
    { key: "reason", pct: 13, header: "Reason", render: (d) => { const r = reasonOf(d); return <span className="block truncate" title={reasonLabel(r)}>{reasonLabel(r) || "—"}</span>; } },
    { key: "res", pct: 12, header: "Resolution", render: (d) => <span className="block truncate font-medium text-foreground/80">{d.data.resolution ? resolutionLabel(String(d.data.resolution)) : "—"}</span> },
    { key: "est", pct: 9, header: "Est. value", align: "right", render: (d) => { const t = returnTotals(d.lines); return <span className="whitespace-nowrap font-semibold tabular-nums">{t.total > 0 ? formatINR(t.total) : "—"}</span>; } },
    { key: "settled", pct: 8, header: "Settled", align: "right", render: (d) => { const t = returnTotals(d.lines); return <span className="tabular-nums text-muted-foreground">{t.settled > 0 ? formatINR(t.settled) : "—"}</span>; } },
    { key: "status", pct: 11, header: "Status", align: "center", render: (d) => { const s = meta.statuses[d.status]; return <ToneStatus tone={s?.tone ?? "neutral"} label={s?.label ?? d.status} />; } },
    { key: "by", pct: 10, header: "Created by", align: "center", render: (d) => <span className="block truncate text-center font-medium text-foreground/80" title={d.createdBy}>{d.createdBy || "—"}</span> },
    { key: "actions", pct: 9, align: "center", header: "Actions", render: (d) => {
      const slot = "grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground transition hover:border-[#4361EE]/40 hover:text-[#4361EE]";
      const gap = <span aria-hidden className="h-8 w-8 shrink-0" />;
      const draft = d.status === "draft" && canCreate;
      // View · edit (draft) · delete (draft). Print and the rest of the lifecycle are on the view page.
      return (
        <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button className={slot} title="View" aria-label={`View ${d.id}`} onClick={() => router.push(`/inventory/docs/${encodeURIComponent(d.id)}`)}><Eye className="h-4 w-4" /></button>
          {draft && isV2(d) ? <button className={slot} title="Edit draft" aria-label={`Edit ${d.id}`} onClick={() => router.push(`/inventory/vendor-returns/new?edit=${encodeURIComponent(d.id)}`)}><Pencil className="h-4 w-4" /></button> : gap}
          {draft ? <button className={`${slot} hover:!border-rose-300 hover:!text-rose-600`} title="Delete draft" aria-label={`Delete ${d.id}`} onClick={() => setDeleteDoc(d)}><Trash2 className="h-4 w-4" /></button> : gap}
        </div>
      );
    } },
  ];

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={Undo2} title="Purchase Returns" subtitle="Return defective, wrong or excess stock to the vendor, item by item, and track the settlement"
        actions={canCreate ? <Button className="gap-2" onClick={() => router.push("/inventory/vendor-returns/new")}><Plus className="h-4 w-4" />New Purchase Return</Button> : undefined} />
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {dateF.strip}
            <ScrollHint framed className="min-w-0 flex-initial">
              <StatusTabs className="border-0 bg-transparent p-0" value={tab} onChange={setTab}
                options={[{ value: "all", label: `All (${base.length})` }, ...Object.entries(meta.statuses).map(([k, s]) => ({ value: k, label: `${s.label} (${base.filter((d) => d.status === k).length})` }))]} />
            </ScrollHint>
          </div>
          <TableSearch value={query} onChange={setQuery} className="w-full sm:w-80"
            placeholder="Search returns by ID, vendor, SKU, Item ID or purchase reference…" animatedPrefix="Search by " animatedWords={["return ID", "vendor", "SKU", "Item ID", "purchase reference"]} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select className="h-[34px] w-52" value={reason} onChange={(e) => setReason(e.target.value)} options={[{ label: "All reasons", value: "all" }, ...PRIMARY_REASONS.map((r) => ({ label: r.label, value: r.value }))]} />
          <Select className="h-[34px] w-44" value={settle} onChange={(e) => setSettle(e.target.value)} options={[{ label: "Any settlement", value: "all" }, { label: "Settled (value received)", value: "settled" }, { label: "Not settled yet", value: "unsettled" }]} />
          {stores.length > 1 && <Select className="h-[34px] w-44" value={store} onChange={(e) => setStore(e.target.value)} options={[{ label: "All stores", value: "all" }, ...stores.map((s) => ({ label: s, value: s }))]} />}
        </div>
      </div>
      {canCreate && (() => {
        const chosen = base.filter((d) => selected.has(d.id));
        const drafts = chosen.filter((d) => d.status === "draft");
        return <BulkBar count={chosen.length} deletable={drafts.length} noun={drafts.length === 1 ? "draft purchase return" : "draft purchase returns"}
          note="only drafts can be deleted; submitted returns are cancelled from their page" onClear={() => setSelected(new Set())}
          onDelete={async () => { for (const d of drafts) await removeDoc(d.id); setSelected(new Set()); toast.success(`${drafts.length} deleted`); }} />;
      })()}
      <InvTable fill minWidth={1680} columns={columns} rows={rows} rowKey={(d) => d.id} selectable={canCreate} selected={selected} onSelectedChange={setSelected} selectLabel="Select all purchase returns" onRowClick={(d) => router.push(`/inventory/docs/${d.id}`)}
        resetKey={`${tab}|${query}|${reason}|${store}|${settle}|${dateF.key}`} emptyTitle={ready ? "No purchase returns yet" : "Loading…"}
        emptyHint={ready ? "Use “New Purchase Return” to send stock back to a vendor." : undefined} itemLabel="purchase return" />
      {dateF.picker}
      <ConfirmDialog open={!!deleteDoc} title={`Delete ${deleteDoc?.id ?? ""}?`} description="Only drafts can be deleted. Nothing has left stock yet." confirmLabel="Delete" onClose={() => setDeleteDoc(null)}
        onConfirm={async () => { const d = deleteDoc; setDeleteDoc(null); if (d) { await removeDoc(d.id); toast.success(`${d.id} deleted`); } }} />
    </div>
  );
}
