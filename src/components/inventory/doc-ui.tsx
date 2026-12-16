"use client";

/* Generic list page + create dialog for every inventory workflow document
   (PO, GRN, vendor return, transfer, stock count, old part, warranty claim).
   Behaviour per type comes from DOC_META (lib/inventory-ops.ts). */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlarmClock, Eye, FileEdit, Package, PackagePlus, Pencil, Plus, Trash2, Truck, Wallet } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { docIsPlainDirect } from "@/lib/direct-purchase";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { TableSearch } from "@/components/common/table-utility-bar";
import { AddVendorLink, AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { AddInventoryModal } from "@/components/inventory/add-inventory-modal";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { ItemsBox, VendorBox } from "@/components/inventory/party-cells";
import { BulkBar } from "@/components/inventory/bulk-bar";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { ScrollHint } from "@/components/common/scroll-hint";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvKpi, InvPageHeader, StatusTabs, useInventoryScope } from "@/components/inventory/inv-ui";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useInventoryActions } from "@/lib/use-inventory-actions";
import { useStoreContext } from "@/lib/store-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { DOC_META, docUnits, docValue, type DocAction, type DocLine, type DocType, type InvDoc, type Tone } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";
import type { InventoryItem } from "@/lib/inventory-data";

const TONE: Record<Tone, string> = {
  neutral: "bg-zinc-100 text-zinc-700 ring-zinc-200",
  info: "bg-sky-50 text-sky-700 ring-sky-200",
  warning: "bg-amber-50 text-amber-700 ring-amber-200",
  success: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  danger: "bg-rose-50 text-rose-700 ring-rose-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200",
};

const STATUS_TEXT: Record<Tone, { text: string; dot: string }> = {
  neutral: { text: "text-zinc-600", dot: "bg-zinc-400" },
  info: { text: "text-sky-700", dot: "bg-sky-500" },
  warning: { text: "text-amber-700", dot: "bg-amber-500" },
  success: { text: "text-emerald-700", dot: "bg-emerald-500" },
  danger: { text: "text-rose-700", dot: "bg-rose-500" },
  violet: { text: "text-violet-700", dot: "bg-violet-500" },
};
/** Status in a table cell: black outline pill, no fill, with a coloured dot and coloured text. Fills the column so every row lines up. */
export function ToneStatus({ tone, label }: { tone: Tone; label: string }) {
  const t = STATUS_TEXT[tone];
  return (
    <span title={label} className="flex min-h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded-full border border-zinc-900 bg-transparent px-2.5 py-1">
      <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", t.dot)} />
      {/* Never break inside a word: a one-word status stays on one line; a longer one wraps only between words. */}
      <span className={cn("text-center text-[12px] font-bold leading-tight [hyphens:none] [overflow-wrap:normal] [word-break:keep-all]", /\s/.test(label.trim()) ? "line-clamp-2" : "whitespace-nowrap", t.text)}>{label}</span>
    </span>
  );
}
export function ToneChip({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span title={label} className={cn("flex min-h-7 w-full min-w-0 items-center justify-center rounded-full px-3 py-1 text-center text-[11px] font-semibold leading-tight ring-1 ring-inset", TONE[tone])}>
      <span className="line-clamp-2 break-words">{label}</span>
    </span>
  );
}

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/* Who may create each document type (UI gate; RLS is the real boundary). */
function canCreateType(can: ReturnType<typeof usePermissions>["can"], type: DocType): boolean {
  if (type === "purchase_order" || type === "grn" || type === "vendor_return") return allow(can, CAP.inventory.purchase);
  if (type === "transfer") return allow(can, CAP.inventory.transfer);
  return allow(can, CAP.inventory.adjust);
}

/* ── List page ──────────────────────────────────────────────────────────── */
export function DocListPage({
  type, icon, subtitle, createLabel, createHref, filter, title, rowActions = false, idHeader, editHref, extraActions,
}: {
  /** Extra buttons next to the create button. */
  extraActions?: React.ReactNode;
  /** Adds the Type + Actions columns (post to stock, edit, print, delete from the row). Used by Direct Purchase. */
  rowActions?: boolean;
  /** Heading of the document-number column (defaults to the document type's name). */
  idHeader?: string;
  /** Where a draft row's Edit button goes. */
  editHref?: (d: InvDoc) => string;
  type: DocType;
  /** Open a full-page editor instead of the quick create dialog. */
  createHref?: string;
  icon: React.ComponentType<{ className?: string }>;
  subtitle: string;
  createLabel: string;
  /** Show only the documents this returns true for (e.g. Direct Purchase = GRNs with no PO). */
  filter?: (d: InvDoc) => boolean;
  /** Overrides the page title (defaults to the document type's plural name). */
  title?: string;
}) {
  const meta = DOC_META[type];
  const router = useRouter();
  const { can } = usePermissions();
  const { docsOfType, ready, removeDoc } = useInventoryOps();
  const { runAction } = useInventoryActions();
  const [busyId, setBusyId] = useState("");
  const [postDoc, setPostDoc] = useState<{ doc: InvDoc; action: DocAction } | null>(null);
  const [deleteDoc, setDeleteDoc] = useState<InvDoc | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const canAct = canCreateType(can, type);
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const dateF = useInvDateFilter();
  const [open, setOpen] = useState(false);

  const base = useMemo(() => (filter ? docsOfType(type).filter(filter) : docsOfType(type)), [docsOfType, type, filter]);
  // The date strip scopes everything on the page (tab counts, KPIs and the table).
  const all = useMemo(() => base.filter((d) => dateF.matches(d.createdAt)), [base, dateF.matches]); // eslint-disable-line react-hooks/exhaustive-deps
  // "+ Add" menu deep link: ?new=1 opens the create dialog.
  useEffect(() => {
    if (createHref || typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("new") === "1") setOpen(true);
  }, [createHref]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((d) => (tab === "all" || d.status === tab) && (!q || `${d.id} ${d.party} ${d.ref} ${d.lines.map((l) => l.name).join(" ")}`.toLowerCase().includes(q)));
  }, [all, tab, query]);

  type Doc = (typeof all)[number];
  const isPo = type === "purchase_order";
  const expectedOf = (d: Doc) => (typeof d.data.expectedDate === "string" ? d.data.expectedDate : "");
  const isOpenPo = (d: Doc) => d.status === "sent" || d.status === "partial";
  const isLate = (d: Doc) => isOpenPo(d) && !!expectedOf(d) && new Date(expectedOf(d)).getTime() < Date.now();
  const receivedPct = (d: Doc) => {
    const q = d.lines.reduce((n, l) => n + (l.qty || 0), 0);
    const r = d.lines.reduce((n, l) => n + Math.min(l.received ?? 0, l.qty || 0), 0);
    return q > 0 ? Math.round((r / q) * 100) : 0;
  };
  // PO, GRN and Direct Purchase all get the Actions column. Where Edit goes depends on the document.
  const hasActions = rowActions || type === "purchase_order" || type === "grn";
  const editHrefFor = (d: Doc): string | undefined => {
    if (editHref) return editHref(d);
    if (type === "purchase_order") return `/inventory/purchase-orders/new?edit=${encodeURIComponent(d.id)}`;
    if (type === "grn" && !d.ref) return `/inventory/direct-purchase/new?edit=${encodeURIComponent(d.id)}`;
    return undefined;
  };
  const columns: InvColumn<Doc>[] = [
    { key: "id", pct: rowActions ? 11 : 9, header: idHeader ?? (type === "grn" ? <span className="inline-flex items-center gap-1.5 whitespace-nowrap">GRN<InfoHint className="text-white/80 hover:text-white" label="What is a GRN?">GRN stands for Goods Received Note. It is the record you make when goods from a supplier arrive and are added to your stock.</InfoHint></span> : meta.label), render: (d) => <Link href={`/inventory/docs/${d.id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{d.id}</Link> },
    { key: "date", pct: rowActions ? 10 : 10, header: "Date", align: "center", render: (d) => <span className="text-muted-foreground">{fmtDate(d.createdAt)}</span> },
    { key: "party", pct: rowActions ? 15 : 15, header: meta.partyLabel, align: "center", render: (d) => <VendorBox name={d.party} /> },
    { key: "items", pct: rowActions ? 16 : 18, header: "Items", align: "center", render: (d) => <ItemsBox lines={d.lines} units={docUnits(d)} docId={d.id} showCost={meta.hasCost} /> },
    ...(rowActions ? [{ key: "kind", pct: 9, header: "Type", align: "center" as const, render: (d: Doc) => <ToneChip tone={docIsPlainDirect(d) ? "neutral" : "info"} label={docIsPlainDirect(d) ? "Direct" : "With GRN"} /> }] : []),
    ...(isPo ? [
      { key: "expected", pct: 11, header: "Expected", align: "center" as const, render: (d: Doc) => {
        const e = expectedOf(d);
        if (!e) return <span className="block text-muted-foreground">—</span>;
        const late = isLate(d);
        return <span className={cn("block whitespace-nowrap font-medium", late ? "text-rose-600" : "text-muted-foreground")}>{fmtDate(e)}{late && <span className="block text-[10.5px] font-semibold uppercase">Overdue</span>}</span>;
      } },
      { key: "recv", pct: 9, header: "Received", align: "center" as const, render: (d: Doc) => {
        const p = receivedPct(d);
        return (
          <div className="mx-auto flex max-w-[84px] items-center gap-2" title={`${p}% received`}>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full", p >= 100 ? "bg-emerald-500" : "bg-[#4361EE]")} style={{ width: `${p}%` }} /></span>
            <span className="w-8 text-right text-[11px] font-semibold tabular-nums text-muted-foreground">{p}%</span>
          </div>
        );
      } },
    ] : []),
    ...(meta.hasCost ? [{ key: "value", pct: rowActions ? 9 : 10, header: "Value", align: "center" as const, render: (d: Doc) => <span className="text-[15px] font-extrabold tabular-nums tracking-tight text-emerald-700">{formatINR(docValue(d))}</span> }] : []),
    { key: "by", pct: rowActions ? 10 : 10, header: <span className="whitespace-nowrap">Created by</span>, align: "center", render: (d) => <span className="block truncate text-center text-muted-foreground" title={d.createdBy}>{d.createdBy || "—"}</span> },
    { key: "status", pct: 13, header: "Status", align: "center", render: (d) => { const s = meta.statuses[d.status]; return <ToneStatus tone={s?.tone ?? "neutral"} label={s?.label ?? d.status} />; } },
    ...(hasActions ? [{ key: "actions", pct: 13, header: "Actions", align: "center" as const, render: (d: Doc) => {
      const next = canAct ? meta.actions(d.status).find((a) => a.effect) : undefined;
      const isDraft = d.status === "draft";
      const edit = isDraft && canAct ? editHrefFor(d) : undefined;
      // One compact joined toolbar holding only the actions that apply (no empty placeholder slots).
      // View is always first, so it lines up on every row. Print lives on the view page.
      const btn = "grid h-8 w-8 shrink-0 place-items-center text-muted-foreground transition hover:bg-[#EEF1FD] hover:text-[#4361EE] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4361EE]/40";
      return (
        <div className="flex justify-center" onClick={(e) => e.stopPropagation()}>
          <div className="inline-flex items-center divide-x divide-border overflow-hidden rounded-full border border-border bg-card shadow-sm">
            <button className={btn} title="View" aria-label={`View ${d.id}`} onClick={() => router.push(`/inventory/docs/${encodeURIComponent(d.id)}`)}><Eye className="h-4 w-4" /></button>
            {next && <button className={cn(btn, "bg-[#4361EE] text-white hover:bg-[#3450D8] hover:text-white")} title="Save to Stock" aria-label={`Save ${d.id} to stock`} disabled={busyId === d.id} onClick={() => setPostDoc({ doc: d, action: next })}><PackagePlus className="h-4 w-4" /></button>}
            {edit && <button className={btn} title="Edit" aria-label={`Edit ${d.id}`} onClick={() => router.push(edit)}><Pencil className="h-4 w-4" /></button>}
            {isDraft && canAct && <button className={cn(btn, "hover:bg-rose-50 hover:text-rose-600")} title="Delete" aria-label={`Delete ${d.id}`} onClick={() => setDeleteDoc(d)}><Trash2 className="h-4 w-4" /></button>}
          </div>
        </div>
      );
    } }] : []),
  ];
  const nDraft = all.filter((d) => d.status === "draft").length;
  const nOpen = all.filter(isOpenPo).length;
  const nLate = all.filter(isLate).length;
  const openValue = all.filter((d) => d.status === "draft" || isOpenPo(d)).reduce((n, d) => n + docValue(d), 0);
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader
        icon={icon}
        title={title ?? meta.plural}
        subtitle={subtitle}
        actions={<>{extraActions}{canCreateType(can, type) ? <Button className="gap-2" onClick={() => (createHref ? router.push(createHref) : setOpen(true))}><Plus className="h-4 w-4" />{createLabel}</Button> : null}</>}
      />
      {isPo && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <InvKpi label="Draft orders" value={nDraft} icon={FileEdit} tone="brand" hint="Not yet sent to vendor" />
          <InvKpi label="Awaiting delivery" value={nOpen} icon={Truck} tone="sky" hint="Sent or partially received" />
          <InvKpi label="Overdue" value={nLate} icon={AlarmClock} tone={nLate ? "rose" : "emerald"} hint={nLate ? "Past expected date" : "Nothing late"} hintTone={nLate ? "danger" : "success"} />
          <InvKpi label="Open order value" value={formatINR(openValue)} icon={Wallet} tone="violet" hint="Draft + awaiting delivery" />
        </div>
      )}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-3">
        {dateF.strip}
        <ScrollHint framed className="min-w-0 flex-initial">
        <StatusTabs
          className="border-0 bg-transparent p-0"
          value={tab}
          onChange={setTab}
          options={[{ value: "all", label: `All (${all.length})` }, ...Object.entries(meta.statuses).map(([k, s]) => ({ value: k, label: `${s.label} (${all.filter((d) => d.status === k).length})` }))]}
        />
        </ScrollHint>
        </div>
        <TableSearch
          value={query}
          onChange={setQuery}
          placeholder={`Search ${meta.plural.toLowerCase()} by number, ${meta.partyLabel.toLowerCase()} or item…`}
          animatedPrefix="Search by "
          animatedWords={["document number", meta.partyLabel.toLowerCase(), "item name"]}
          className="w-full sm:w-80"
        />
      </div>
      {canAct && (() => {
        const chosen = all.filter((d) => selected.has(d.id));
        const drafts = chosen.filter((d) => d.status === "draft");
        return (
          <BulkBar count={chosen.length} deletable={drafts.length} noun={drafts.length === 1 ? `draft ${meta.label.toLowerCase()}` : `draft ${meta.plural.toLowerCase()}`}
            note="only drafts can be deleted; anything already sent or posted is kept for the record" onClear={() => setSelected(new Set())}
            onDelete={async () => { for (const d of drafts) await removeDoc(d.id); setSelected(new Set()); toast.success(`${drafts.length} deleted`); }} />
        );
      })()}
      <InvTable
        fill
        // Wide enough that a one-word status ("Cancelled", "Received") never gets squeezed; narrower screens scroll sideways.
        minWidth={1180}
        columns={columns}
        rows={rows}
        rowKey={(d) => d.id}
        selectable={canAct}
        selected={selected}
        onSelectedChange={setSelected}
        selectLabel={`Select all ${meta.plural.toLowerCase()}`}
        onRowClick={(d) => router.push(`/inventory/docs/${d.id}`)}
        resetKey={`${tab}|${query}|${dateF.key}`}
        emptyTitle={ready ? `No ${meta.plural.toLowerCase()} yet` : "Loading…"}
        emptyHint={ready ? `Use “${createLabel}” to add the first one.` : undefined}
        itemLabel={meta.label.toLowerCase()}
      />
      {dateF.picker}
      <DocCreateDialog type={type} direct={rowActions} open={open} onClose={() => setOpen(false)} />
      <ConfirmDialog
        open={!!postDoc}
        title={postDoc ? `Save ${postDoc.doc.id} to stock?` : ""}
        description={postDoc ? `${docUnits(postDoc.doc)} units will be added to stock at their unit cost and logged in the movement ledger.` : undefined}
        confirmLabel="Save to Stock" danger={false}
        onClose={() => setPostDoc(null)}
        onConfirm={async () => {
          const p = postDoc; setPostDoc(null);
          if (!p) return;
          setBusyId(p.doc.id);
          try { await runAction(p.doc, p.action); } finally { setBusyId(""); }
        }}
      />
      <ConfirmDialog
        open={!!deleteDoc}
        title={deleteDoc ? `Delete ${deleteDoc.id}?` : ""}
        description="Only drafts that haven't moved stock can be deleted."
        confirmLabel="Delete"
        danger
        onClose={() => setDeleteDoc(null)}
        onConfirm={async () => { const d = deleteDoc; setDeleteDoc(null); if (d) await removeDoc(d.id); }}
      />
    </div>
  );
}

/* ── Create dialog ──────────────────────────────────────────────────────── */
const RETURN_REASONS = ["Dead on arrival", "Defective", "Wrong item", "Excess / not needed", "Damaged in transit"];

function DocCreateDialog({ type, open, onClose, direct = false }: { type: DocType; open: boolean; onClose: () => void; /** GRN with no PO (Direct Purchase): hides the PO picker. */ direct?: boolean }) {
  const meta = DOC_META[type];

  const { vendors, docsOfType } = useInventoryOps();
  const { createDoc } = useInventoryActions();
  const { inventory, stockItems, canViewCost } = useInventoryScope();
  const { stores } = useStoreContext();

  const [party, setParty] = useState("");
  const [ref, setRef] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DocLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [locFilter, setLocFilter] = useState("all");
  const [vendorOpen, setVendorOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const { can } = usePermissions();
  const canCreateItem = allow(can, CAP.inventory.create);

  const vendorParty = type === "purchase_order" || type === "grn" || type === "vendor_return" || type === "warranty_claim";
  const storeNames = useMemo(() => [...new Set([...stores.map((s) => s.name), ...inventory.map((i) => i.store).filter(Boolean)])].sort(), [stores, inventory]);
  const locations = useMemo(() => [...new Set(stockItems.map((i) => i.store).filter(Boolean))].sort(), [stockItems]);

  // GRN against a PO: only POs that still have something to receive, for the chosen vendor.
  const openPos = useMemo(
    () => (type === "grn" && !direct
      ? docsOfType("purchase_order").filter((d) => (d.status === "sent" || d.status === "partial") && (!party || d.party === party))
      : []),
    [type, direct, docsOfType, party]
  );
  function pickPo(id: string) {
    setRef(id);
    const po = openPos.find((d) => d.id === id);
    if (!po) return;
    setParty(po.party);
    const rest = po.lines
      .map((l) => ({ itemId: l.itemId, name: l.name, qty: Math.max(l.qty - (l.received ?? 0), 0), unitCost: canViewCost ? l.unitCost ?? 0 : 0 }))
      .filter((l) => l.qty > 0);
    setLines(rest);
  }
  function reset() { setParty(""); setRef(""); setNotes(""); setLines([]); setLocFilter("all"); }
  function close() { reset(); onClose(); }

  function addItem(it: InventoryItem, buy?: { qty: number; unitCost: number }) {
    if (lines.some((l) => l.itemId === it.id)) { toast.error(`${it.name} is already in the list`); return; }
    const base: DocLine = { itemId: it.id, name: it.name, qty: buy?.qty || 1 };
    if (meta.hasCost) base.unitCost = canViewCost ? buy?.unitCost || it.costPrice || 0 : 0;
    if (type === "vendor_return") base.reason = RETURN_REASONS[0];
    if (type === "transfer") base.toItemId = it.id;
    setLines((p) => [...p, base]);
  }
  const patch = (i: number, v: Partial<DocLine>) => setLines((p) => p.map((l, idx) => (idx === i ? { ...l, ...v } : l)));

  function loadForCount() {
    const src = stockItems.filter((i) => locFilter === "all" || i.store === locFilter);
    if (src.length === 0) { toast.error("No items in that location"); return; }
    setLines(src.map((i) => ({ itemId: i.id, name: i.name, qty: 0, system: i.currentStock, counted: undefined })));
    setParty(locFilter === "all" ? "All locations" : locFilter);
  }

  const partyNeeded = vendorParty || type === "transfer" || type === "stock_count";
  const linesOk = lines.length > 0 && lines.every((l) => (type === "stock_count" ? true : Number.isInteger(l.qty) && l.qty > 0));
  const canSave = linesOk && (!partyNeeded || party.trim() !== "") && !saving;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    try {
      const doc = await createDoc(type, { party: party.trim(), ref: ref.trim(), lines, data: notes.trim() ? { notes: notes.trim() } : {} });
      // Opened from the list page: just close, so the user stays on the table and sees the new row.
      if (doc) { toast.success(`${doc.id} created`); close(); }
    } finally { setSaving(false); }
  }

  const numInput = "h-[32px] w-full rounded-lg border border-input bg-card px-2 text-right text-[13px] tabular-nums outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15";

  return (
    <RoxCenteredForm
      open={open}
      onClose={close}
      title={`New ${meta.label}`}
      subtitle="Add the items, then review the document before it moves any stock"
      icon={Package}
      width="max-w-3xl"
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={close}>Cancel</Button><Button onClick={save} disabled={!canSave}>{saving ? "Saving…" : "Create"}</Button></div>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between gap-2"><Label>{partyNeeded ? `${meta.partyLabel} *` : meta.partyLabel}</Label>{vendorParty && <AddVendorLink onClick={() => setVendorOpen(true)} />}</div>
            {vendorParty ? (
              vendors.length > 0 ? (
                <Select className="mt-1.5 h-[34px]" value={party} onChange={(e) => setParty(e.target.value)} placeholder="Select vendor" required options={vendors.filter((v) => v.active).map((v) => ({ label: v.name, value: v.name }))} />
              ) : (
                <p className="mt-1.5 rounded-xl border border-dashed border-input px-3 py-2 text-[12.5px] text-muted-foreground">No vendors yet. <button type="button" onClick={() => setVendorOpen(true)} className="font-semibold text-[#4361EE] hover:underline">Add a supplier</button> first.</p>
              )
            ) : type === "transfer" ? (
              <Select className="mt-1.5 h-[34px]" value={party} onChange={(e) => setParty(e.target.value)} placeholder="Destination store" required options={storeNames.map((s) => ({ label: s, value: s }))} />
            ) : type === "stock_count" ? (
              <Select className="mt-1.5 h-[34px]" value={locFilter} onChange={(e) => setLocFilter(e.target.value)} options={[{ label: "All locations", value: "all" }, ...locations.map((l) => ({ label: l, value: l }))]} />
            ) : (
              <input value={party} onChange={(e) => setParty(e.target.value)} placeholder={type === "old_part" ? "Ticket id (e.g. TKT-0012)" : "Optional"} className="mt-1.5 h-[34px] w-full rounded-xl border border-input bg-card px-3 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" />
            )}
          </div>
          {type === "grn" ? (
            direct ? null : (
              <div>
                <Label>Against purchase order</Label>
                <Select className="mt-1.5 h-[34px]" value={ref} onChange={(e) => pickPo(e.target.value)} placeholder={openPos.length ? "Select an open PO (optional)" : "No open PO"}
                  options={[{ label: "No PO (direct purchase)", value: "" }, ...openPos.map((d) => ({ label: `${d.id} · ${d.party}`, value: d.id }))]} />
              </div>
            )
          ) : (
            <div>
              <Label>{type === "warranty_claim" ? "Original ticket" : "Reference / note"}</Label>
              <input value={type === "stock_count" ? notes : ref} onChange={(e) => (type === "stock_count" ? setNotes(e.target.value) : setRef(e.target.value))} placeholder="Optional" className="mt-1.5 h-[34px] w-full rounded-xl border border-input bg-card px-3 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" />
            </div>
          )}
        </div>

        {type === "stock_count" ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
            <p className="text-[12.5px] text-muted-foreground">Snapshot every item in the selected location. You enter the counted quantities on the next screen.</p>
            <Button variant="outline" size="sm" onClick={loadForCount}>Load items ({stockItems.filter((i) => locFilter === "all" || i.store === locFilter).length})</Button>
          </div>
        ) : (
          <div>
            <Label>Add item</Label>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="min-w-0 flex-1">{addOpen ? <div className="h-8" aria-hidden /> : <InventorySearchBox compact blueFocus kind="part" onSelect={addItem} onAddInventory={canCreateItem ? (t) => { setAddName(t); setAddOpen(true); } : undefined} placeholder="Search a part by name, SKU or category…" />}</div>
              {canCreateItem && <Button size="sm" className="shrink-0 gap-1.5" onClick={() => { setAddName(""); setAddOpen(true); }}><Plus className="h-3.5 w-3.5" />New inventory item</Button>}
            </div>
          </div>
        )}

        {lines.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            <table className="w-full table-fixed text-[13px]">
              <thead>
                <tr className="bg-[#EEF1FD] text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                  <th className="px-3 py-2.5">Item</th>
                  {type === "stock_count" ? <th className="w-[90px] px-3 py-2.5 text-right">System</th> : <th className="w-[80px] px-3 py-2.5 text-right">Qty</th>}
                  {meta.hasCost && <th className="w-[110px] px-3 py-2.5 text-right">Unit cost</th>}
                  {type === "vendor_return" && <th className="w-[170px] px-3 py-2.5">Reason</th>}
                  {type === "transfer" && <th className="w-[180px] px-3 py-2.5">Destination item</th>}
                  <th className="w-[40px]" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.itemId} className="border-t border-border">
                    <td className="truncate px-3 py-2 font-medium" title={l.name}>{l.name}<span className="block truncate text-[11px] font-normal text-muted-foreground">{l.itemId}</span></td>
                    {type === "stock_count"
                      ? <td className="px-3 py-2 text-right tabular-nums">{l.system}</td>
                      : <td className="px-3 py-2"><input type="number" min={1} step={1} value={l.qty} onChange={(e) => patch(i, { qty: Number(e.target.value) })} className={numInput} /></td>}
                    {meta.hasCost && <td className="px-3 py-2"><input type="number" min={0} step="0.01" value={l.unitCost ?? 0} onChange={(e) => patch(i, { unitCost: Number(e.target.value) })} className={numInput} /></td>}
                    {type === "vendor_return" && <td className="px-3 py-2"><Select className="h-[32px]" value={l.reason ?? RETURN_REASONS[0]} onChange={(e) => patch(i, { reason: e.target.value })} options={RETURN_REASONS.map((r) => ({ label: r, value: r }))} /></td>}
                    {type === "transfer" && (
                      <td className="px-3 py-2">
                        <Select className="h-[32px]" value={l.toItemId ?? l.itemId} onChange={(e) => patch(i, { toItemId: e.target.value })}
                          options={[{ label: "Same item", value: l.itemId }, ...inventory.filter((x) => x.id !== l.itemId && x.name === l.name).map((x) => ({ label: `${x.store || x.id}`, value: x.id }))]} />
                      </td>
                    )}
                    <td className="px-2 py-2 text-right"><button onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))} aria-label="Remove line" className="text-muted-foreground hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {type !== "stock_count" && (
          <div>
            <Label>Notes</Label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="mt-1.5 w-full rounded-xl border border-input bg-card px-3 py-2 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" />
          </div>
        )}
      </div>
      <AddVendorModal open={vendorOpen} onClose={() => setVendorOpen(false)} onSaved={(v) => setParty(v.name)} />
      <AddInventoryModal open={addOpen} onClose={() => setAddOpen(false)} initialName={addName} supplierName={vendorParty ? party : undefined} onSupplierChange={vendorParty ? setParty : undefined} purchase onCreated={(item, buy) => { addItem(item, buy); setAddOpen(false); }} />
    </RoxCenteredForm>
  );
}
