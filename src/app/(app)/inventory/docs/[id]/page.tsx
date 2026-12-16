"use client";

/* View page for any inventory workflow document (PO, GRN, vendor return,
   transfer, stock count, write-off, old part, warranty claim). Full page per the
   View-record standard: hero + summary cards + sections + pinned action rail. */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ClipboardList, FileText, ListChecks, PackageCheck, Pencil, Printer, Tags, Trash2 } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SectionEditButton, SummaryCard } from "@/components/common/detail-page";
import { PinnedRail } from "@/components/common/pinned-rail";
import { Button } from "@/components/ui/button";
import { QuickEditDrawer, type QuickField } from "@/components/ui/quick-edit-drawer";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { DocSplitLayout, RailStack, hasPrintPreview } from "@/components/inventory/doc-split-layout";
import { ReturnDetail } from "@/components/inventory/vendor-return/return-detail";
import { isV2 } from "@/lib/vendor-return";
import { StockTransferDialog } from "@/components/inventory/stock-transfer-dialog";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useInventoryActions } from "@/lib/use-inventory-actions";
import { PrintReceiptLabelsDialog, useReceiptUnits } from "@/components/inventory/print-receipt-labels-dialog";
import { useInventoryScope } from "@/components/inventory/inv-ui";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { DOC_META, docUnits, docValue, type DocAction } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";
import { docIsPlainDirect, isDirectPurchase, printUrlFor } from "@/lib/direct-purchase";
import { overReceipts, poNeedsApproval } from "@/lib/purchase-controls";
import { useStoreSettings } from "@/lib/store-settings";
import { Input } from "@/components/ui/input";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { DocPayablesCard } from "@/components/accounts/payables/doc-payables-card";

const TH = "px-3 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]";

export default function InventoryDocPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = usePermissions();
  const { getDoc, saveDoc, removeDoc, ready, vendors, docs } = useInventoryOps();
  const { settings } = useStoreSettings();
  const [overReason, setOverReason] = useState("");
  const { runAction, createDoc } = useInventoryActions();
  const { inventory } = useInventoryScope();
  const doc = getDoc(decodeURIComponent(id));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editTransfer, setEditTransfer] = useState(false);
  const [editDetails, setEditDetails] = useState(false);
  const [pending, setPending] = useState<DocAction | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const receipt = useReceiptUnits(doc && doc.type === "grn" && doc.status === "posted" ? doc.id : null);
  const [counts, setCounts] = useState<Record<string, string>>({});

  const meta = doc ? DOC_META[doc.type] : null;
  // Loss & Damage incidents have their own full page (approval workflow + evidence).
  useEffect(() => { if (doc?.type === "write_off") router.replace(`/inventory/loss-damage/${doc.id}`); }, [doc?.type, doc?.id, router]);
  // Stock audits have their own full page (blind counting, review, approval).
  useEffect(() => { if (doc?.type === "stock_count") router.replace(`/inventory/stock-count/${doc.id}`); }, [doc?.type, doc?.id, router]);
  const gate = (needs?: DocAction["needs"]) =>
    !needs ? true : allow(can, needs === "approve" ? CAP.inventory.approve : needs === "adjust" ? CAP.inventory.adjust : needs === "transfer" ? CAP.inventory.transfer : CAP.inventory.purchase);
  const limit = settings.poApprovalLimit;
  const actions = useMemo(() => {
    if (!doc || !meta) return [];
    let list = meta.actions(doc.status);
    // Above the approval limit a draft PO is submitted for approval instead of being sent straight away.
    if (doc.type === "purchase_order" && doc.status === "draft" && poNeedsApproval(doc, limit)) list = list.map((a) => (a.to === "sent" ? { ...a, label: "Submit for approval", to: "pending_approval" } : a));
    return list.filter((a) => gate(a.needs));
  }, [doc, meta, limit]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc || !meta) {
    return (
      <div className="space-y-4">
        <BackPill href="/inventory" label="Back to Inventory" />
        <p className="py-16 text-center text-muted-foreground">{ready ? "This document doesn't exist or you don't have access to it." : "Loading…"}</p>
      </div>
    );
  }

  // Purchase Returns created with the guided workflow have their own lifecycle page; legacy returns keep this generic one.
  if (doc.type === "vendor_return" && isV2(doc)) return <ReturnDetail doc={doc} />;

  const status = meta.statuses[doc.status];
  const counting = doc.type === "stock_count" && doc.status === "draft" && allow(can, CAP.inventory.adjust);
  const countedOf = (l: (typeof doc.lines)[number]) => (counts[l.itemId] !== undefined ? (counts[l.itemId] === "" ? undefined : Number(counts[l.itemId])) : l.counted);
  const variance = (l: (typeof doc.lines)[number]) => { const c = countedOf(l); return c === undefined ? null : c - (l.system ?? 0); };
  const countedAll = doc.type !== "stock_count" || doc.lines.every((l) => countedOf(l) !== undefined);

  async function saveCounts() {
    if (!doc) return;
    setBusy(true);
    const lines = doc.lines.map((l) => ({ ...l, counted: countedOf(l) }));
    if (await saveDoc({ ...doc, lines })) toast.success("Counts saved");
    setBusy(false);
  }

  async function act(a: DocAction) {
    if (!doc || busy) return;
    if (doc.type === "stock_count" && a.to === "submitted") {
      if (!countedAll) { toast.error("Enter a counted quantity for every item first"); return; }
      const lines = doc.lines.map((l) => ({ ...l, counted: countedOf(l) }));
      setBusy(true);
      await runAction({ ...doc, lines }, a);
      setBusy(false);
      return;
    }
    setBusy(true);
    await runAction(doc, a);
    setBusy(false);
  }

  async function createGrn() {
    if (!doc) return;
    const lines = doc.lines.map((l) => ({ itemId: l.itemId, name: l.name, qty: Math.max(l.qty - (l.received ?? 0), 0), unitCost: l.unitCost ?? 0 })).filter((l) => l.qty > 0);
    if (lines.length === 0) { toast.error("Everything on this PO is already received"); return; }
    setBusy(true);
    const grn = await createDoc("grn", { party: doc.party, ref: doc.id, lines });
    setBusy(false);
    if (grn) router.push(`/inventory/docs/${grn.id}`);
  }

  const itemById = (itemId: string) => inventory.find((i) => i.id === itemId);
  const linkedRef = doc.ref && /^(PO|GRN|DP|RMA|TRF|CNT|WO|OLD|WCL)-/.test(doc.ref) ? (doc.ref.startsWith("WO-") ? `/inventory/loss-damage/${doc.ref}` : `/inventory/docs/${doc.ref}`) : undefined;
  const notes = typeof doc.data.notes === "string" ? doc.data.notes : "";
  // Fields that can be corrected on the document itself without touching stock or cost (so they stay editable after posting).
  const str = (k: string) => (typeof doc.data[k] === "string" ? (doc.data[k] as string) : "");
  const detailFields: QuickField[] = doc.type === "grn"
    ? [{ key: "billNo", label: "Supplier bill no.", type: "text" }, { key: "receivedBy", label: "Received by", type: "text" }, { key: "deliveryLocation", label: "Delivery location", type: "text" }, { key: "notes", label: "Notes", type: "textarea", rows: 4 }]
    : doc.type === "purchase_order"
      ? [{ key: "paymentTerms", label: "Payment terms", type: "text" }, { key: "deliveryLocation", label: "Delivery location", type: "text" }, { key: "terms", label: "Terms and conditions", type: "textarea", rows: 3 }, { key: "notes", label: "Notes", type: "textarea", rows: 3 }]
      : [];
  const canEditDetails = detailFields.length > 0 && doc.status !== "cancelled" && allow(can, CAP.inventory.purchase);

  return (
    <DocSplitLayout doc={doc}>
    <div className="space-y-6">
      <BackPill href={doc.type === "grn" && isDirectPurchase(doc) && docIsPlainDirect(doc) ? "/inventory/direct-purchase" : meta.route} label={doc.type === "grn" && isDirectPurchase(doc) && docIsPlainDirect(doc) ? "Back to Direct Purchase" : `Back to ${meta.plural}`} />

      <DetailHero>
        <div className={cn("flex flex-col gap-4", !hasPrintPreview(doc) && "lg:flex-row lg:items-start lg:justify-between")}>
          <div className="flex items-start gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"><FileText className="h-6 w-6" /></span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{docIsPlainDirect(doc) ? "Direct Purchase" : meta.label}</p>
              <h1 className="font-display text-2xl font-extrabold tracking-tight">{doc.id}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="w-44 shrink-0"><ToneChip tone={status?.tone ?? "neutral"} label={status?.label ?? doc.status} /></span>
                {doc.party && <span className="whitespace-nowrap text-[13px] text-muted-foreground">{meta.partyLabel}: <b className="text-foreground">{doc.party}</b></span>}
              </div>
            </div>
          </div>
          <div className={cn("flex flex-wrap items-center gap-2", hasPrintPreview(doc) && "border-t border-border/60 pt-4")}>
            {actions.map((a) => (
              <Button key={a.to} onClick={() => (a.effect || a.tone === "danger" ? setPending(a) : act(a))} disabled={busy} variant={a.tone === "danger" ? "destructive" : a.tone === "outline" ? "outline" : "primary"}>{a.label}</Button>
            ))}
            {doc.type === "purchase_order" && doc.status === "draft" && allow(can, CAP.inventory.purchase) && (
              <Button variant="outline" className="gap-2" onClick={() => router.push(`/inventory/purchase-orders/new?edit=${encodeURIComponent(doc.id)}`)}><Pencil className="h-4 w-4" />Edit PO</Button>
            )}
            {doc.type === "grn" && doc.status === "draft" && !doc.ref && allow(can, CAP.inventory.purchase) && (
              <Button variant="outline" className="gap-2" onClick={() => router.push(`/inventory/direct-purchase/new?edit=${encodeURIComponent(doc.id)}`)}><Pencil className="h-4 w-4" />Edit purchase</Button>
            )}
            {(doc.type === "grn" || doc.type === "purchase_order") && (
              <Button variant="outline" className="gap-2" onClick={() => window.open(printUrlFor(doc.id), "_blank")}><Printer className="h-4 w-4" />{doc.type === "purchase_order" ? "Print PO" : docIsPlainDirect(doc) ? "Print bill" : "Print GRN"}</Button>
            )}
            {doc.type === "grn" && receipt.units > 0 && (
              <Button variant="outline" className="gap-2 border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100" onClick={() => setLabelsOpen(true)}><Tags className="h-4 w-4" />Print labels ({receipt.units})</Button>
            )}
            {doc.type === "transfer" && doc.status === "requested" && allow(can, CAP.inventory.transfer) && (
              <Button variant="outline" className="gap-2" onClick={() => setEditTransfer(true)}><Pencil className="h-4 w-4" />Edit transfer</Button>
            )}
            {doc.type === "purchase_order" && (doc.status === "sent" || doc.status === "partial") && allow(can, CAP.inventory.purchase) && (
              <Button variant="outline" className="gap-2" onClick={createGrn} disabled={busy}><PackageCheck className="h-4 w-4" />Receive stock</Button>
            )}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryCard label="Lines" value={doc.lines.length} />
          <SummaryCard label="Units" value={docUnits(doc)} />
          {meta.hasCost ? <SummaryCard label="Value" value={formatINR(docValue(doc))} /> : <SummaryCard label="Created by" value={doc.createdBy || "—"} />}
          <SummaryCard label="Created" value={fmtDate(doc.createdAt)} />
        </div>
      </DetailHero>

      {doc.type === "purchase_order" && doc.status === "pending_approval" && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-900"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />This order is {formatINR(docValue(doc))}, above the {limit ? formatINR(limit) : ""} approval limit. It cannot be sent until someone else approves it. It is locked while it waits: send it back to draft to change it.</p>
      )}
      {doc.type === "purchase_order" && doc.status === "approved" && (
        <p className="flex items-start gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-[13px] text-violet-900"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />Approved{typeof doc.data.approvedBy === "string" ? ` by ${doc.data.approvedBy}` : ""}{doc.data.selfApproved ? " (the owner approved their own order)" : ""}. It can now be sent to the supplier.</p>
      )}
      {doc.type === "grn" && doc.status === "draft" && (() => {
        const over = overReceipts(doc, docs);
        if (over.length === 0) return null;
        const canOverride = allow(can, CAP.inventory.approve);
        const reasonSaved = typeof doc.data.overReceiveReason === "string" ? doc.data.overReceiveReason : "";
        return (
          <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-900">
            <p className="flex items-start gap-2 font-semibold"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />This receipt is more than {doc.ref} ordered, so it cannot be pushed to inventory yet.</p>
            <ul className="ml-6 list-disc">{over.map((o) => <li key={o.itemId}>{o.name}: ordered {o.ordered}, already received {o.before}, this receipt {o.thisReceipt} ({o.over} too many)</li>)}</ul>
            {reasonSaved ? <p className="ml-6">Allowed by an approver: “{reasonSaved}”.</p> : canOverride ? (
              <div className="ml-6 flex flex-wrap items-center gap-2">
                <Input data-required="true" className="h-[34px] max-w-md flex-1 bg-white" value={overReason} onChange={(e) => setOverReason(e.target.value)} placeholder="Reason, e.g. supplier sent a free spare" aria-label="Reason for receiving more than ordered" />
                <Button size="sm" disabled={!overReason.trim() || busy} onClick={async () => { setBusy(true); await saveDoc({ ...doc, data: { ...doc.data, overReceiveReason: overReason.trim() } }); setBusy(false); }}>Allow over-receipt</Button>
              </div>
            ) : <p className="ml-6">Delete this draft and receive only what is still due, or ask an approver to allow it.</p>}
          </div>
        );
      })()}

      <div className={cn("grid grid-cols-1 gap-6", !hasPrintPreview(doc) && "lg:grid-cols-3")}>
        <div className={cn("space-y-6", !hasPrintPreview(doc) && "lg:col-span-2")}>
          <DetailSection
            icon={ListChecks}
            title="Items"
            accent="blue"
            action={counting ? <Button size="sm" onClick={saveCounts} disabled={busy}>Save counts</Button> : undefined}
          >
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full table-fixed text-[13px]">
                <thead>
                  <tr className="bg-[#EEF1FD] text-left">
                    <th className={TH}>Item</th>
                    {doc.type === "stock_count" ? (
                      <>
                        <th className={cn(TH, "w-[90px] text-right")}>System</th>
                        <th className={cn(TH, "w-[110px] text-right")}>Counted</th>
                        <th className={cn(TH, "w-[90px] text-right")}>Variance</th>
                      </>
                    ) : (
                      <>
                        <th className={cn(TH, "w-[80px] text-right")}>Qty</th>
                        {doc.type === "purchase_order" && <th className={cn(TH, "w-[90px] text-right")}>Received</th>}
                        {meta.hasCost && <th className={cn(TH, "w-[100px] text-right")}>Unit cost</th>}
                        {meta.hasCost && <th className={cn(TH, "w-[110px] text-right")}>Total</th>}
                        {doc.type === "vendor_return" && <th className={cn(TH, "w-[150px]")}>Reason</th>}
                        {doc.type === "transfer" && <th className={cn(TH, "w-[140px]")}>Destination</th>}
                        {doc.type === "transfer" && <th className={cn(TH, "w-[200px]")}>Comment</th>}
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {doc.lines.map((l) => {
                    const v = variance(l);
                    return (
                      <tr key={l.itemId} className="border-t border-border">
                        <td className="px-3 py-2.5"><p className="truncate font-medium" title={l.name}>{l.name}</p><p className="truncate text-[11px] text-muted-foreground">{l.itemId}</p></td>
                        {doc.type === "stock_count" ? (
                          <>
                            <td className="px-3 py-2.5 text-right tabular-nums">{l.system}</td>
                            <td className="px-3 py-2.5 text-right">
                              {counting ? (
                                <input type="number" min={0} step={1} value={counts[l.itemId] ?? (l.counted ?? "")} onChange={(e) => setCounts((p) => ({ ...p, [l.itemId]: e.target.value }))} className="h-[30px] w-full rounded-lg border border-input bg-card px-2 text-right tabular-nums outline-none focus:border-[#4361EE]" />
                              ) : <span className="tabular-nums">{l.counted ?? "—"}</span>}
                            </td>
                            <td className={cn("px-3 py-2.5 text-right font-semibold tabular-nums", v === null ? "text-muted-foreground" : v === 0 ? "text-emerald-600" : "text-rose-600")}>{v === null ? "—" : v > 0 ? `+${v}` : v}</td>
                          </>
                        ) : (
                          <>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{l.qty}</td>
                            {doc.type === "purchase_order" && <td className="px-3 py-2.5 text-right tabular-nums">{l.received ?? 0}</td>}
                            {meta.hasCost && <td className="px-3 py-2.5 text-right tabular-nums">{formatINR(l.unitCost ?? 0)}</td>}
                            {meta.hasCost && <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatINR((l.unitCost ?? 0) * l.qty)}</td>}
                            {doc.type === "vendor_return" && <td className="truncate px-3 py-2.5 text-muted-foreground" title={l.reason}>{l.reason || "—"}</td>}
                            {doc.type === "transfer" && <td className="truncate px-3 py-2.5 text-muted-foreground">{l.toItemId && l.toItemId !== l.itemId ? itemById(l.toItemId)?.store || l.toItemId : "Same item"}</td>}
                            {doc.type === "transfer" && <td className="truncate px-3 py-2.5 text-muted-foreground" title={l.comment}>{l.comment || "—"}</td>}
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {doc.type === "stock_count" && doc.status === "draft" && !countedAll && <p className="mt-3 text-[12.5px] text-muted-foreground">Enter the counted quantity for every item, save, then submit for approval.</p>}
          </DetailSection>

          <DetailSection icon={ClipboardList} title="Details" accent="neutral" action={canEditDetails ? <SectionEditButton onClick={() => setEditDetails(true)} /> : undefined}>
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              {doc.type === "transfer" && <DetailField label="From store" value={String(doc.data.fromStore ?? itemById(doc.lines[0]?.itemId ?? "")?.store ?? "—")} flat />}
              <DetailField label={meta.partyLabel} value={doc.party || "—"} flat />
              <DetailField label="Linked record" value={linkedRef ? <Link href={linkedRef} className="font-semibold text-[#4361EE] hover:underline">{doc.ref}</Link> : doc.ref || "—"} flat />
              {doc.type === "write_off" && <DetailField label="Location" value={String(doc.data.location ?? "—")} flat />}
              {detailFields.filter((f) => f.key !== "notes").map((f) => <DetailField key={f.key} label={f.label} value={str(f.key) || "—"} flat />)}
              <DetailField label="Created by" value={doc.createdBy || "—"} flat />
              <DetailField label="Last updated" value={fmtDate(doc.updatedAt)} flat />
            </div>
          </DetailSection>
        </div>

        <RailStack doc={doc} Pinned={PinnedRail}>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">What happens next</h3>
            <ul className="mt-3 space-y-2 text-[13px]">
              {doc.type === "purchase_order" && <li>Send the PO to the vendor, then use <b>Receive stock</b> for each delivery. Partial deliveries are tracked line by line.</li>}
              {doc.type === "grn" && <li>Posting adds each line to stock at its unit cost and updates the linked PO.</li>}
              {doc.type === "vendor_return" && <li>Sending removes the units from stock. Record the vendor's credit or replacement when it arrives.</li>}
              {doc.type === "transfer" && <li>Dispatch removes stock from the source. Receiving adds it to the destination item.</li>}
              {doc.type === "stock_count" && <li>Counts are compared with the system quantity. Approval posts only the variance.</li>}
              {doc.type === "write_off" && <li>This write-off has already reduced stock. It is kept for audit.</li>}
              {doc.type === "old_part" && <li>Record what happened to the replaced part so no old part goes missing.</li>}
              {doc.type === "warranty_claim" && <li>Track the vendor claim. When the replacement arrives it is added to stock.</li>}
              {actions.length === 0 && doc.status !== "draft" && <li className="text-muted-foreground">No further actions for this status.</li>}
            </ul>
          </div>
          {((doc.type === "grn" && doc.status === "posted") || (doc.type === "purchase_order" && doc.status !== "draft" && doc.status !== "cancelled")) && <DocPayablesCard doc={doc} />}
          {notes && (
            <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Notes</h3>
              <p className="mt-2 whitespace-pre-wrap text-[13px]">{notes}</p>
            </div>
          )}
          {["draft", "requested", "raised", "pending"].includes(doc.status) && doc.type !== "write_off" && (
            <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <button onClick={() => setConfirmDelete(true)} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left text-[13px] font-medium text-rose-600 hover:bg-rose-50">
                <Trash2 className="h-4 w-4" />Delete this {meta.label.toLowerCase()}
              </button>
            </div>
          )}
        </RailStack>
      </div>

      {doc.type === "grn" && <PrintReceiptLabelsDialog open={labelsOpen} onClose={() => setLabelsOpen(false)} docIds={doc.id} />}
      {editDetails && (
        <QuickEditDrawer open title={`Edit ${doc.id}`} subtitle="Quantities, prices and stock are locked once a document is saved; change those on a draft." fields={detailFields} width="max-w-md"
          initialValues={Object.fromEntries(detailFields.map((f) => [f.key, str(f.key)]))}
          onSave={async (v) => { if (await saveDoc({ ...doc, data: { ...doc.data, ...v } })) { toast.success("Details updated"); setEditDetails(false); } }}
          onClose={() => setEditDetails(false)} />
      )}
      {doc.type === "transfer" && <StockTransferDialog open={editTransfer} editDoc={doc} onClose={() => setEditTransfer(false)} />}
      <ConfirmDialog
        open={!!pending}
        title={pending ? `${pending.label}?` : ""}
        description={pending ? `${doc.id} will move to “${meta.statuses[pending.to]?.label ?? pending.to}”.${pending.effect ? " This changes stock levels and is logged in the movement ledger." : ""}` : undefined}
        confirmLabel="Confirm"
        danger={pending?.tone === "danger"}
        onClose={() => setPending(null)}
        onConfirm={async () => { const a = pending; setPending(null); if (a) await act(a); }}
      />
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${doc.id}?`}
        description="Only documents that haven't moved stock can be deleted."
        confirmLabel="Delete"
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => { await removeDoc(doc.id); router.push(meta.route); }}
      />
    </div>
    </DocSplitLayout>
  );
}
