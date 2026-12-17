"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Purchase Return — full-page view (v2 returns). Shows the whole lifecycle:
   overview, vendor, returned items with per-item vendor outcome, dispatch,
   acknowledgement, settlement, stock movements, financial entries, timeline.
   Buttons shown = valid for the current status AND the user's permission.
   Every state change goes through vendor_return_transition (server-enforced).
   ────────────────────────────────────────────────────────────────────────── */
import { requireFields } from "@/lib/form-validation";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Clock, FileText, ListChecks, Pencil, Printer, Receipt, Truck, Undo2, Warehouse } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { PinnedRail } from "@/components/common/pinned-rail";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { DocSplitLayout } from "@/components/inventory/doc-split-layout";
import { useVendorReturn } from "@/lib/use-vendor-return";
import { usePayables } from "@/lib/payables-context";
import { creditNoteDue } from "@/lib/supplier-payables";
import { DOC_META, type DocLine, type InvDoc } from "@/lib/inventory-ops";
import {
  DISPATCH_METHODS, OUTCOME_META, SETTLEMENT_RESOLUTIONS, availableActions, dispatchMethodLabel, lineTax, lineValue, linePurchaseRef, mapLegacyReason,
  reasonLabel, resolutionLabel, returnTotals, type PrimaryReason, type Resolution, type VrAction,
} from "@/lib/vendor-return";
import { cn, formatINR } from "@/lib/utils";

const TH = "px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]";
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); };

type Hist = { at: string; by: string; action: string; from?: string; to?: string; note?: string | null };
const ACTION_TEXT: Record<string, string> = {
  submit: "Submitted for approval", approve: "Approved · items reserved (still in stock)", reject: "Approval rejected", reopen: "Reopened as draft",
  cancel: "Cancelled", dispatch: "Dispatched · stock removed", acknowledge: "Vendor acknowledgement recorded", settle: "Settlement recorded",
  receive_back: "Items received back", record_replacement: "Replacement received", complete: "Completed",
};

export function ReturnDetail({ doc }: { doc: InvDoc }) {
  const router = useRouter();
  const ops = useInventoryOps();
  const { run, canDo, receiveReplacement } = useVendorReturn();
  const payables = usePayables();
  const [busy, setBusy] = useState(false);
  const [dlg, setDlg] = useState<VrAction | null>(null);
  const [confirm, setConfirm] = useState<VrAction | null>(null);
  const meta = DOC_META.vendor_return;
  const d = doc.data;
  const status = meta.statuses[doc.status];
  const totals = useMemo(() => returnTotals(doc.lines), [doc.lines]);
  const vendor = ops.vendors.find((v) => v.name === doc.party);
  const history = (Array.isArray(d.history) ? d.history : []) as Hist[];
  const primary = (str(d.primaryReason) || mapLegacyReason("")) as PrimaryReason;
  const actions = availableActions(doc).filter((a) => canDo(a.action));
  const canEditDraft = doc.status === "draft" && canDo("submit");
  const dispatch = (d.dispatch ?? {}) as Record<string, string>;
  const ack = (d.vendorAck ?? null) as { at: string; by: string; ref?: string; note?: string } | null;
  const settled = doc.lines.filter((l) => l.settlement);
  const photos = Array.isArray(d.attachments) ? (d.attachments as string[]) : [];
  const allResolved = doc.lines.length > 0 && doc.lines.every((l) => ["replacement_received", "refund_received", "credit_note_received", "repaired_received", "rejected_received"].includes(l.outcome ?? ""));

  async function go(action: VrAction, payload: Record<string, unknown> = {}) {
    if (busy) return false;
    setBusy(true);
    try { return !!(await run(doc.id, action, payload)); } finally { setBusy(false); }
  }
  const press = (a: (typeof actions)[number]) => {
    if (a.action === "submit" || a.action === "approve" || a.action === "reopen") void go(a.action);
    else if (a.action === "complete") setConfirm("complete");
    else setDlg(a.action);
  };

  return (
    <DocSplitLayout doc={doc}>
    <div className="space-y-6">
      <BackPill href="/inventory/vendor-returns" label="Back to Purchase Returns" />
      <DetailHero>
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"><Undo2 className="h-6 w-6" /></span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Purchase Return</p>
              <h1 className="font-display text-2xl font-extrabold tracking-tight">{doc.id}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="w-44 shrink-0"><ToneChip tone={status?.tone ?? "neutral"} label={status?.label ?? doc.status} /></span>
                <span className="whitespace-nowrap text-[13px] text-muted-foreground">Vendor: <b className="text-foreground">{doc.party}</b></span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
            {actions.map((a) => (
              <Button key={a.action} disabled={busy} variant={a.tone === "danger" ? "destructive" : a.tone === "outline" ? "outline" : "primary"} onClick={() => press(a)}>{a.label}</Button>
            ))}
            {canEditDraft && <Button variant="outline" className="gap-2" onClick={() => router.push(`/inventory/vendor-returns/new?edit=${encodeURIComponent(doc.id)}`)}><Pencil className="h-4 w-4" />Edit draft</Button>}
            <Button variant="outline" className="gap-2" onClick={() => window.open(`/print/inventory/${encodeURIComponent(doc.id)}`, "_blank")}><Printer className="h-4 w-4" />Print return note</Button>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <SummaryCard label="SKUs" value={totals.skus} />
          <SummaryCard label="Items" value={totals.items} />
          <SummaryCard label="Quantity" value={totals.qty} />
          <SummaryCard label="Estimated value" value={formatINR(totals.total)} />
          <SummaryCard label="Settled value" value={formatINR(totals.settled)} />
        </div>
      </DetailHero>

      {allResolved && doc.status !== "completed" && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">Every item is resolved. Complete the return to close it.</p>}
      {doc.status === "approval_rejected" && !!d.rejectionReason && <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] text-rose-800"><b>Approval rejected:</b> {str(d.rejectionReason)}</p>}
      {doc.status === "cancelled" && !!d.cancelReason && <p className="rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[13px]"><b>Cancelled:</b> {str(d.cancelReason)}</p>}

      <div className="grid grid-cols-1 gap-6">
        <div className="space-y-6">
          <DetailSection icon={ClipboardList} title="Return overview" accent="blue">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Primary reason" value={primary ? reasonLabel(primary) : "—"} flat />
              <DetailField label="Specific reason" value={str(d.secondaryReason)} flat />
              <DetailField label="Requested resolution" value={d.resolution ? resolutionLabel(str(d.resolution)) : "—"} flat />
              <DetailField label="Store" value={str(d.storeName)} flat />
              <div className="sm:col-span-2"><DetailField label="Description" value={[str(d.description), str(d.defectDescription)].filter(Boolean).join(" — ")} flat /></div>
              {(!!d.inspectionRemarks || !!d.warrantyEligibility) && <DetailField label="Inspection" value={[str(d.inspectionRemarks), d.warrantyEligibility ? `Warranty: ${str(d.warrantyEligibility)}` : ""].filter(Boolean).join(" · ")} flat />}
            </div>
            {photos.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{photos.map((p, i) => /* eslint-disable-next-line @next/next/no-img-element */ <img key={i} src={p} alt={`Attachment ${i + 1}`} className="h-16 w-16 rounded-lg border border-border object-cover" />)}</div>}
          </DetailSection>

          <DetailSection icon={ListChecks} title="Returned inventory" accent="indigo">
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[820px] text-[12.5px]">
                <thead><tr className="bg-[#EEF1FD]"><th className={TH}>Item</th><th className={TH}>Item ID</th><th className={TH}>Purchase</th><th className={cn(TH, "text-right")}>Cost</th><th className={TH}>Reason</th><th className={TH}>Vendor outcome</th><th className={TH}>Settlement</th></tr></thead>
                <tbody>
                  {doc.lines.map((l, i) => {
                    const o = l.outcome ? OUTCOME_META[l.outcome] : undefined;
                    return (
                      <tr key={l.key ?? i} className="border-t border-border align-top">
                        <td className="px-3 py-2"><p className="font-medium">{l.name}</p><p className="text-[11px] text-muted-foreground">{l.itemId}</p></td>
                        <td className="px-3 py-2">{l.unit ? <><b>{l.unit.unitCode}</b>{l.unit.serial && <p className="text-[11px] text-muted-foreground">S/N {l.unit.serial}</p>}</> : `Qty ${l.qty}`}
                          {l.replacement?.unitCodes?.length ? <p className="text-[11px] font-medium text-emerald-700">Replaced by {l.replacement.unitCodes.join(", ")}</p> : null}</td>
                        <td className="px-3 py-2">{linePurchaseRef(l) || "—"}{l.unit?.poRef && <p className="text-[11px] text-muted-foreground">{l.unit.poRef}</p>}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.unitCost != null ? formatINR(l.unitCost) : "—"}</td>
                        <td className="px-3 py-2"><p>{l.reason || "—"}</p>{l.unit?.inspection && <p className="text-[11px] text-muted-foreground">{l.unit.inspection}</p>}</td>
                        <td className="px-3 py-2">{o ? <ToneChip tone={o.tone} label={o.label} /> : <span className="text-muted-foreground">—</span>}{l.ack?.note && <p className="mt-0.5 text-[11px] text-muted-foreground">{l.ack.note}</p>}</td>
                        <td className="px-3 py-2">{l.settlement ? <><p className="font-medium">{resolutionLabel(l.settlement.resolution)}{l.settlement.amount != null ? ` · ${formatINR(l.settlement.amount)}` : ""}</p><p className="text-[11px] text-muted-foreground">{l.settlement.ref || ""}</p></> : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </DetailSection>

          <DetailSection icon={Truck} title="Dispatch & vendor acknowledgement" accent="violet">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Dispatch method" value={dispatchMethodLabel(dispatch.method || str(d.dispatchMethod))} flat />
              <DetailField label="Dispatched" value={d.dispatchedAt ? `${when(str(d.dispatchedAt))} by ${str(d.dispatchedBy)}` : str(d.expectedDispatchDate) ? `Expected ${fmtDate(str(d.expectedDispatchDate))}` : "Not dispatched yet"} flat />
              <DetailField label="Vendor RMA no." value={dispatch.rmaNumber || str(d.rmaNumber)} flat />
              <DetailField label="Courier / tracking" value={[dispatch.courierName || str(d.courierName), dispatch.trackingNumber || str(d.trackingNumber)].filter(Boolean).join(" · ")} flat />
              <div className="sm:col-span-2"><DetailField label="Delivery address" value={str(d.deliveryAddress)} flat /></div>
              <DetailField label="Vendor acknowledged" value={ack ? `${when(ack.at)} · ${ack.by}${ack.ref ? ` · Ref ${ack.ref}` : ""}` : "Not yet"} flat />
              <DetailField label="Internal remarks" value={str(d.remarks)} flat />
            </div>
          </DetailSection>

          <DetailSection icon={Receipt} title="Settlement & financial entries" accent="emerald">
            {settled.length === 0 ? <p className="text-[13px] text-muted-foreground">Nothing settled yet. The vendor&apos;s actual credit, refund, replacement or repair is recorded here, separately from what was requested. Amounts are kept on this return; they are not posted to a vendor ledger.</p> : (
              <ul className="divide-y divide-border text-[13px]">
                {settled.map((l) => (
                  <li key={l.key} className="flex items-start justify-between gap-3 py-2.5">
                    <div><p className="font-medium">{l.name} <span className="text-muted-foreground">· {l.unit?.unitCode ?? `Qty ${l.qty}`}</span></p>
                      <p className="text-[12px] text-muted-foreground">{resolutionLabel(l.settlement!.resolution)} · {l.settlement!.received ? "received" : "pending"}{l.settlement!.ref ? ` · ${l.settlement!.ref}` : ""} · {l.settlement!.by} {when(l.settlement!.at)}</p></div>
                    <b className="tabular-nums">{l.settlement!.amount != null ? formatINR(l.settlement!.amount) : "—"}</b>
                  </li>
                ))}
              </ul>
            )}
            {(() => {
              const sumBy = (r: string) => doc.lines.reduce((n, l) => n + (l.settlement?.resolution === r ? l.settlement.amount ?? 0 : 0), 0);
              const kinds = [{ r: "credit_note", as: "offset" as const, label: "Credit note", q: "credit" }, { r: "refund", as: "refund" as const, label: "Refund due from supplier", q: "credit&settle=refund" }];
              const rows = kinds.map((k) => ({ ...k, agreed: sumBy(k.r), todo: creditNoteDue(doc, payables.bills, k.as), booked: payables.bills.filter((b) => b.kind === "credit_note" && b.status !== "void" && b.returnRef === doc.id && b.settleAs === k.as) })).filter((k) => k.agreed > 0);
              if (rows.length === 0) return null;
              return (
                <div className="mt-3 space-y-1.5">{rows.map((k) => (
                  <p key={k.r} className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-800">
                    {k.label} agreed: <b>{formatINR(k.agreed)}</b>.{" "}
                    {k.booked.map((b, i) => <span key={b.id}>{i > 0 && ", "}<Link className="font-semibold underline" href={`/accounts/payables/${b.id}`}>{b.id}</Link></span>)}
                    {k.booked.length > 0 && " recorded in Accounts."}
                    {k.todo > 0 && <> {formatINR(k.todo)} not recorded yet. <Link className="font-semibold underline" href={`/accounts/payables?new=${k.q}&vendor=${encodeURIComponent(doc.party)}&return=${encodeURIComponent(doc.id)}&total=${k.todo}`}>Record it</Link>.</>}
                  </p>))}</div>
              );
            })()}
            <div className="mt-4 grid gap-1.5 border-t border-border pt-3 text-[13px] sm:max-w-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Estimated (original cost + GST)</span><b className="tabular-nums">{formatINR(totals.total)}</b></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Settled (received)</span><b className="tabular-nums">{formatINR(totals.settled)}</b></div>
            </div>
          </DetailSection>

          <DetailSection icon={Warehouse} title="Inventory movements" accent="amber">
            <MovementList doc={doc} history={history} />
          </DetailSection>
        </div>

        <div className="space-y-6">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">What happens next</h3>
            <ul className="mt-3 space-y-2 text-[13px]">
              {doc.status === "draft" && <li>Nothing has moved. Submit it for approval when the items are final.</li>}
              {doc.status === "pending_approval" && <li>Waiting for approval. Approving reserves the items so they cannot be sold; stock stays on hand until dispatch.</li>}
              {doc.status === "return_pending" && <li>Items are reserved. Mark the return dispatched when the goods leave; that removes them from stock.</li>}
              {doc.status === "sent" && <li>Goods are with the vendor. Record what the vendor accepted, rejected or is still inspecting.</li>}
              {["vendor_received", "partially_accepted", "settlement_pending", "vendor_rejected"].includes(doc.status) && <li>Settle accepted items, receive rejected or repaired items back, then complete the return.</li>}
              {doc.status === "completed" && <li>Every item is resolved. This return is closed.</li>}
              {actions.length === 0 && !["completed", "cancelled"].includes(doc.status) && <li className="text-muted-foreground">You have no action available for this status.</li>}
            </ul>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><Clock className="h-3.5 w-3.5" />Activity</h3>
            <ol className="mt-3 space-y-3">
              {[...history].reverse().map((h, i) => (
                <li key={i} className="flex gap-3">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#4361EE]" />
                  <div className="min-w-0 text-[13px]"><p className="font-medium">{ACTION_TEXT[h.action] ?? h.action}</p>
                    <p className="text-[11.5px] text-muted-foreground">{h.by || "System"} · {when(h.at)}</p>{h.note && <p className="mt-0.5 text-[12px]">“{h.note}”</p>}</div>
                </li>
              ))}
              <li className="flex gap-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-zinc-300" /><div className="text-[13px]"><p className="font-medium">Draft created</p><p className="text-[11.5px] text-muted-foreground">{doc.createdBy || "—"} · {when(doc.createdAt)}</p></div></li>
            </ol>
          </div>
          {vendor && (
            <div className="rounded-2xl border border-border bg-card p-5 shadow-card text-[13px]">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Vendor</h3>
              <p className="mt-2 font-semibold">{vendor.name}</p><p className="text-muted-foreground">{[vendor.contactPerson, vendor.phone].filter(Boolean).join(" · ")}</p>
              {vendor.gstNumber && <p>GSTIN {vendor.gstNumber}</p>}{vendor.address && <p className="text-muted-foreground">{vendor.address}</p>}
              <Link href="/inventory/vendors" className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-[#4361EE] hover:underline"><FileText className="h-3 w-3" />All vendors</Link>
            </div>
          )}
        </div>
      </div>

      <NoteDialog action={dlg} onClose={() => setDlg(null)} busy={busy} doc={doc} onSubmit={(a, note) => go(a, { note }).then((ok) => ok && setDlg(null))} />
      <DispatchDialog open={dlg === "dispatch"} onClose={() => setDlg(null)} busy={busy} doc={doc} onSubmit={(p) => go("dispatch", p).then((ok) => ok && setDlg(null))} />
      <AckDialog open={dlg === "acknowledge"} onClose={() => setDlg(null)} busy={busy} doc={doc} onSubmit={(p) => go("acknowledge", p).then((ok) => ok && setDlg(null))} />
      <SettleDialog open={dlg === "settle"} onClose={() => setDlg(null)} busy={busy} doc={doc} onSubmit={(p) => go("settle", p).then((ok) => ok && setDlg(null))} />
      <BackDialog open={dlg === "receive_back"} onClose={() => setDlg(null)} busy={busy} doc={doc} onSubmit={(p) => go("receive_back", p).then((ok) => ok && setDlg(null))} />
      <ReplacementDialog open={dlg === "record_replacement"} onClose={() => setDlg(null)} busy={busy} doc={doc}
        onSubmit={async (keys) => { setBusy(true); try { if (await receiveReplacement(doc, keys)) setDlg(null); } finally { setBusy(false); } }} />
      <ConfirmDialog open={confirm === "complete"} title="Complete this return?" description="Every item is resolved. The return will be closed and can no longer be changed." confirmLabel="Complete return" danger={false}
        onClose={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void go("complete"); }} />
    </div>
    </DocSplitLayout>
  );
}

/* ── Inventory movement history (derived from the audit trail + lines) ──── */
function MovementList({ doc, history }: { doc: InvDoc; history: Hist[] }) {
  const qty = doc.lines.reduce((n, l) => n + (l.unit ? 1 : l.qty), 0);
  const ev: { at: string; text: string }[] = [];
  let reserved = false;
  for (const h of history) {
    if (h.action === "approve") { reserved = true; ev.push({ at: h.at, text: `Reserved ${qty} unit(s) for return. On-hand unchanged, sellable stock reduced.` }); }
    else if (h.action === "cancel" && reserved) { reserved = false; ev.push({ at: h.at, text: "Reservation released. Items are sellable again." }); }
    else if (h.action === "dispatch") ev.push({ at: h.at, text: `Dispatched ${qty} unit(s). Stock reduced (outward movement ${doc.id}/n); units now at vendor.` });
  }
  for (const l of doc.lines) {
    if (l.back) ev.push({ at: l.back.at, text: `${l.unit?.unitCode ?? l.name} received back: ${l.back.disposition === "restock" ? "inspected and restocked" : "scrapped"}${l.back.condition ? ` (${l.back.condition})` : ""}.` });
    if (l.replacement) ev.push({ at: l.replacement.at, text: `Replacement ${l.replacement.unitCodes.join(", ") || `x${l.qty}`} received for ${l.unit?.unitCode ?? l.name}.` });
  }
  ev.sort((a, b) => a.at.localeCompare(b.at));
  if (ev.length === 0) return <p className="text-[13px] text-muted-foreground">No stock has been reserved or moved yet. Drafts and pending approvals never touch stock.</p>;
  return <ul className="divide-y divide-border text-[13px]">{ev.map((e, i) => <li key={i} className="flex gap-3 py-2"><span className="w-28 shrink-0 text-[12px] text-muted-foreground">{when(e.at)}</span><span>{e.text}</span></li>)}</ul>;
}

/* ── Dialogs ─────────────────────────────────────────────────────────────── */
function DialogShell({ open, onClose, title, subtitle, busy, cta, disabled, onOk, children, width = "max-w-xl" }: {
  open: boolean; onClose: () => void; title: string; subtitle?: string; busy: boolean; cta: string; disabled?: boolean; onOk: () => void; children: React.ReactNode; width?: string;
}) {
  return (
    <RoxCenteredForm open={open} onClose={onClose} title={title} subtitle={subtitle} icon={Undo2} width={width}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={onOk} disabled={busy || disabled} loading={busy}>{cta}</Button></div>}>
      <div className="space-y-4">{children}</div>
    </RoxCenteredForm>
  );
}
const lineName = (l: DocLine) => `${l.name} · ${l.unit?.unitCode ?? `Qty ${l.qty}`}`;

export function NoteDialog({ action, onClose, busy, doc, onSubmit }: { action: VrAction | null; onClose: () => void; busy: boolean; doc: InvDoc; onSubmit: (a: VrAction, note: string) => void }) {
  const [note, setNote] = useState("");
  const open = action === "reject" || action === "cancel";
  const required = action === "reject" || (action === "cancel" && doc.status === "return_pending");
  return (
    <DialogShell open={open} onClose={onClose} busy={busy} width="max-w-md"
      title={action === "reject" ? "Reject this return?" : "Cancel this return?"}
      subtitle={action === "cancel" ? (doc.status === "return_pending" ? "Reserved items are released back to sellable stock." : "No stock has moved.") : "The requester can edit it and submit again."}
      cta={action === "reject" ? "Reject" : "Cancel return"} disabled={required && !note.trim()} onOk={() => { if (!action) return; if (required && !requireFields([["Reason", !note.trim()]])) return; onSubmit(action, note.trim()); }}>
      <div><Label>Reason{required && <span className="rox-req text-rose-600"> *</span>}</Label><Textarea className="mt-1.5" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why?" /></div>
    </DialogShell>
  );
}

export function DispatchDialog({ open, onClose, busy, doc, onSubmit }: { open: boolean; onClose: () => void; busy: boolean; doc: InvDoc; onSubmit: (p: Record<string, unknown>) => void }) {
  const d = doc.data;
  const [f, setF] = useState({ method: str(d.dispatchMethod), date: new Date().toISOString(), rmaNumber: str(d.rmaNumber), courierName: str(d.courierName), trackingNumber: str(d.trackingNumber), remarks: "" });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  return (
    <DialogShell open={open} onClose={onClose} busy={busy} title="Mark as dispatched" subtitle="Stock leaves your shelves when you confirm. Reserved items are not deducted twice." cta="Dispatch & remove from stock" disabled={!f.method}
      onOk={() => { if (!requireFields([["Dispatch method", !f.method]])) return; onSubmit({ dispatch: { method: f.method, at: f.date, rmaNumber: f.rmaNumber, courierName: f.courierName, trackingNumber: f.trackingNumber, remarks: f.remarks } }); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label>Dispatch method *</Label><Select className="mt-1.5 h-[36px]" value={f.method} onChange={(e) => set({ method: e.target.value })} placeholder="Select…" options={DISPATCH_METHODS.map((m) => ({ label: m.label, value: m.value }))} /></div>
        <div><Label>Dispatch date</Label><div className="mt-1.5"><DateTimeField value={f.date} onChange={(v) => set({ date: v })} title="Dispatch date" /></div></div>
        <div><Label>Vendor RMA no.</Label><Input className="mt-1.5" value={f.rmaNumber} onChange={(e) => set({ rmaNumber: e.target.value })} /></div>
        {f.method === "courier" && <div><Label>Courier</Label><Input className="mt-1.5" value={f.courierName} onChange={(e) => set({ courierName: e.target.value })} /></div>}
        {f.method === "courier" && <div><Label>Tracking number</Label><Input className="mt-1.5" value={f.trackingNumber} onChange={(e) => set({ trackingNumber: e.target.value })} /></div>}
        <div className="sm:col-span-2"><Label>Remarks</Label><Textarea className="mt-1.5 min-h-[60px]" value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} /></div>
      </div>
    </DialogShell>
  );
}

const OUTCOME_OPTIONS = [{ label: "Accepted", value: "accepted" }, { label: "Rejected", value: "rejected" }, { label: "Still inspecting", value: "pending_inspection" }];
export function AckDialog({ open, onClose, busy, doc, onSubmit }: { open: boolean; onClose: () => void; busy: boolean; doc: InvDoc; onSubmit: (p: Record<string, unknown>) => void }) {
  const open_ = doc.lines.filter((l) => !l.outcome || l.outcome === "pending_inspection");
  const [res, setRes] = useState<Record<string, string>>({});
  const [ref, setRef] = useState(""); const [note, setNote] = useState("");
  const valueOf = (l: DocLine) => res[l.key as string] ?? "pending_inspection";
  const setAll = (v: string) => setRes(Object.fromEntries(open_.map((l) => [l.key as string, v])));
  return (
    <DialogShell open={open} onClose={onClose} busy={busy} width="max-w-2xl" title="Vendor acknowledgement" subtitle="Record what the vendor decided for each item. Items still being inspected can be updated later."
      cta="Save acknowledgement" onOk={() => onSubmit({ ref, note, lines: open_.map((l) => ({ key: l.key, outcome: valueOf(l) })) })}>
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]"><span className="text-muted-foreground">Set all:</span>{OUTCOME_OPTIONS.map((o) => <Button key={o.value} size="sm" variant="outline" onClick={() => setAll(o.value)}>{o.label}</Button>)}</div>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {open_.map((l) => (
          <li key={l.key} className="flex items-center justify-between gap-3 px-3 py-2"><span className="min-w-0 truncate text-[13px]">{lineName(l)}</span>
            <span className="w-44 shrink-0"><Select className="h-[32px]" value={valueOf(l)} onChange={(e) => setRes((p) => ({ ...p, [l.key as string]: e.target.value }))} options={OUTCOME_OPTIONS} /></span></li>
        ))}
      </ul>
      <div className="grid gap-4 sm:grid-cols-2"><div><Label>Vendor reference</Label><Input className="mt-1.5" value={ref} onChange={(e) => setRef(e.target.value)} /></div><div><Label>Note</Label><Input className="mt-1.5" value={note} onChange={(e) => setNote(e.target.value)} /></div></div>
    </DialogShell>
  );
}

const SETTLE_OPTIONS = SETTLEMENT_RESOLUTIONS.map((r) => ({ label: resolutionLabel(r), value: r }));
export function SettleDialog({ open, onClose, busy, doc, onSubmit }: { open: boolean; onClose: () => void; busy: boolean; doc: InvDoc; onSubmit: (p: Record<string, unknown>) => void }) {
  const rows = doc.lines.filter((l) => ["accepted", "credit_note_pending", "refund_pending", "replacement_pending", "repair_pending"].includes(l.outcome ?? ""));
  const requested = (str(doc.data.resolution) as Resolution) || "credit_note";
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [f, setF] = useState<Record<string, { resolution: string; amount: string; ref: string; received: boolean }>>({});
  const get = (l: DocLine) => f[l.key as string] ?? { resolution: l.settlement?.resolution ?? (requested === "pending_decision" ? "credit_note" : requested), amount: String(l.settlement?.amount ?? Math.round((lineValue(l) + lineTax(l)) * 100) / 100), ref: l.settlement?.ref ?? "", received: l.settlement?.received ?? false };
  const set = (l: DocLine, p: Partial<ReturnType<typeof get>>) => setF((x) => ({ ...x, [l.key as string]: { ...get(l), ...p } }));
  const chosen = rows.filter((l) => pick.has(l.key as string));
  const money = (r: string) => r === "credit_note" || r === "refund";
  return (
    <DialogShell open={open} onClose={onClose} busy={busy} width="max-w-3xl" title="Record settlement" subtitle="Enter what the vendor actually agreed per item. It can differ from what you requested."
      cta={`Record ${chosen.length || ""} item${chosen.length === 1 ? "" : "s"}`} disabled={chosen.length === 0}
      onOk={() => onSubmit({ lines: chosen.map((l) => { const g = get(l); return { key: l.key, resolution: g.resolution, amount: money(g.resolution) ? Number(g.amount) || 0 : null, ref: g.ref, received: money(g.resolution) && g.received }; }) })}>
      <div className="flex items-center gap-2 text-[12.5px]"><Checkbox checked={pick.size === rows.length && rows.length > 0} onChange={(on) => setPick(on ? new Set(rows.map((r) => r.key as string)) : new Set())} aria-label="Select all" />Select all</div>
      <ul className="space-y-2">
        {rows.map((l) => { const g = get(l); const on = pick.has(l.key as string); return (
          <li key={l.key} className={cn("rounded-xl border p-3", on ? "border-[#4361EE] bg-[#F7F9FF]" : "border-border")}>
            <div className="flex items-center gap-3"><Checkbox checked={on} onChange={(v) => setPick((p) => { const n = new Set(p); if (v) n.add(l.key as string); else n.delete(l.key as string); return n; })} aria-label={`Select ${lineName(l)}`} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{lineName(l)}</span><span className="text-[12px] text-muted-foreground">Est. {formatINR(lineValue(l) + lineTax(l))}</span></div>
            {on && (
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                <div><Label>Outcome</Label><Select className="mt-1 h-[32px]" value={g.resolution} onChange={(e) => set(l, { resolution: e.target.value })} options={SETTLE_OPTIONS} /></div>
                {money(g.resolution) ? <>
                  <div><Label>Amount (₹)</Label><Input className="mt-1" type="number" min={0} value={g.amount} onChange={(e) => set(l, { amount: e.target.value })} /></div>
                  <div><Label>Credit note / ref</Label><Input className="mt-1" value={g.ref} onChange={(e) => set(l, { ref: e.target.value })} /></div>
                  <div className="flex items-end gap-2 pb-1.5 text-[12.5px]"><Checkbox checked={g.received} onChange={(v) => set(l, { received: v })} aria-label="Received" />Already received</div>
                </> : <p className="sm:col-span-3 self-end pb-1.5 text-[12.5px] text-muted-foreground">{g.resolution === "replacement" ? "Use “Receive replacement” when the new item arrives." : "Use “Receive items back” when the repaired item returns."}</p>}
              </div>
            )}
          </li>
        ); })}
      </ul>
    </DialogShell>
  );
}

export function BackDialog({ open, onClose, busy, doc, onSubmit }: { open: boolean; onClose: () => void; busy: boolean; doc: InvDoc; onSubmit: (p: Record<string, unknown>) => void }) {
  const rows = doc.lines.filter((l) => l.outcome === "rejected" || l.outcome === "repair_pending");
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [f, setF] = useState<Record<string, { disposition: string; condition: string }>>({});
  const get = (l: DocLine) => f[l.key as string] ?? { disposition: "restock", condition: l.outcome === "repair_pending" ? "Repaired" : "" };
  const chosen = rows.filter((l) => pick.has(l.key as string));
  return (
    <DialogShell open={open} onClose={onClose} busy={busy} width="max-w-2xl" title="Receive items back" subtitle="Inspect each item that came back. Restocking adds it to stock again; scrapping does not." cta={`Receive ${chosen.length || ""}`} disabled={chosen.length === 0}
      onOk={() => onSubmit({ lines: chosen.map((l) => ({ key: l.key, kind: l.outcome === "rejected" ? "rejected" : "repaired", disposition: get(l).disposition, condition: get(l).condition })) })}>
      <ul className="space-y-2">
        {rows.map((l) => { const g = get(l); const on = pick.has(l.key as string); return (
          <li key={l.key} className={cn("rounded-xl border p-3", on ? "border-[#4361EE] bg-[#F7F9FF]" : "border-border")}>
            <div className="flex items-center gap-3"><Checkbox checked={on} onChange={(v) => setPick((p) => { const n = new Set(p); if (v) n.add(l.key as string); else n.delete(l.key as string); return n; })} aria-label={`Select ${lineName(l)}`} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{lineName(l)}</span><span className="text-[12px] text-muted-foreground">{l.outcome === "rejected" ? "Rejected by vendor" : "Repaired"}</span></div>
            {on && <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><Label>After inspection</Label><Select className="mt-1 h-[32px]" value={g.disposition} onChange={(e) => setF((x) => ({ ...x, [l.key as string]: { ...g, disposition: e.target.value } }))} options={[{ label: "Restock (back in stock)", value: "restock" }, { label: "Scrap (not restocked)", value: "scrap" }]} /></div>
              <div><Label>Condition</Label><Input className="mt-1" value={g.condition} onChange={(e) => setF((x) => ({ ...x, [l.key as string]: { ...g, condition: e.target.value } }))} placeholder="e.g. Defective, Repaired, Used" /></div>
            </div>}
          </li>
        ); })}
      </ul>
    </DialogShell>
  );
}

export function ReplacementDialog({ open, onClose, busy, doc, onSubmit }: { open: boolean; onClose: () => void; busy: boolean; doc: InvDoc; onSubmit: (keys: string[]) => void }) {
  const rows = doc.lines.filter((l) => l.outcome === "replacement_pending");
  const [pick, setPick] = useState<Set<string>>(new Set());
  return (
    <DialogShell open={open} onClose={onClose} busy={busy} title="Receive replacement" subtitle="Replacement stock comes in through normal receiving and gets NEW Item IDs, linked to the returned item." cta={`Receive ${pick.size || ""}`} disabled={pick.size === 0} onOk={() => onSubmit([...pick])}>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {rows.map((l) => <li key={l.key} className="flex items-center gap-3 px-3 py-2"><Checkbox checked={pick.has(l.key as string)} onChange={(v) => setPick((p) => { const n = new Set(p); if (v) n.add(l.key as string); else n.delete(l.key as string); return n; })} aria-label={`Select ${lineName(l)}`} /><span className="text-[13px]">{lineName(l)}</span></li>)}
      </ul>
    </DialogShell>
  );
}
