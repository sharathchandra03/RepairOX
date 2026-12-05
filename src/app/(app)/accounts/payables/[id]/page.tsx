"use client";
/* Supplier bill (proforma / invoice / credit note): full page. Shows what is owed, how it was settled,
   how it matches the PO and goods received, and every action valid for its state. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CheckCircle2, AlertTriangle, ClipboardList, FileText, Link2, Paperclip, Wallet } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { PinnedRail } from "@/components/common/pinned-rail";
import { BillForm, type BillPrefill } from "@/components/accounts/payables/bill-form";
import { PaymentForm, type PayPrefill } from "@/components/accounts/payables/payment-form";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePayables } from "@/lib/payables-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import {
  KIND_LABEL, PAY_MODES, PAY_STATE_CHIP, accountBalance, billOutstanding, billPaid, billState, creditUnallocated, daysOverdue, payModeLabel, paymentUnallocated, proformaPaid, threeWayMatch, type PayMode,
} from "@/lib/supplier-payables";
import { supplierDocUrl } from "@/lib/supplier-docs";
import { toast } from "@/components/ui/toaster";
import { cn, formatINR } from "@/lib/utils";

export default function BillPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = usePermissions();
  const { docs } = useInventoryOps();
  const { bills, payments, allocations, refunds, accounts, ready, allocate, voidBill, recordRefund, voidRefund } = usePayables();
  const bill = bills.find((b) => b.id === decodeURIComponent(id));
  const [billOpen, setBillOpen] = useState(false);
  const [billPre, setBillPre] = useState<BillPrefill | undefined>();
  const [payOpen, setPayOpen] = useState(false);
  const [payPre, setPayPre] = useState<PayPrefill | undefined>();
  const [applyOpen, setApplyOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [rf, setRf] = useState({ amount: "", mode: "bank_transfer" as PayMode, accountId: "", reference: "", note: "" });
  const [voidRf, setVoidRf] = useState<string>("");
  const [rfReason, setRfReason] = useState("");
  const [rfBusy, setRfBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [amts, setAmts] = useState<Record<string, string>>({});
  const canRecord = allow(can, CAP.payables.record), canPay = allow(can, CAP.payables.pay), canVoid = allow(can, CAP.payables.void);

  const sources = useMemo(() => {
    if (!bill) return [];
    return [
      ...payments.filter((p) => p.vendorName === bill.vendorName && paymentUnallocated(p, allocations) > 0).map((p) => ({ key: `payment:${p.id}`, type: "payment" as const, id: p.id, label: `${p.id} · ${payModeLabel(p.mode)}${p.poRef ? ` · advance for ${p.poRef}` : ""}`, left: paymentUnallocated(p, allocations) })),
      ...bills.filter((b) => b.kind === "credit_note" && b.vendorName === bill.vendorName && creditUnallocated(b, allocations, refunds) > 0 && b.settleAs !== "refund").map((b) => ({ key: `credit_note:${b.id}`, type: "credit_note" as const, id: b.id, label: `${b.id} · credit note`, left: creditUnallocated(b, allocations, refunds) })),
    ];
  }, [bill, payments, bills, allocations, refunds]);

  if (!bill) return <div className="space-y-4"><BackPill href="/accounts/payables" label="Back to Payables" /><p className="py-16 text-center text-muted-foreground">{ready ? "This document doesn't exist or you don't have access to it." : "Loading…"}</p></div>;

  const isInvoice = bill.kind === "invoice";
  const out = billOutstanding(bill, allocations);
  const state = billState(bill, allocations);
  const mine = allocations.filter((a) => a.billId === bill.id);
  const used = allocations.filter((a) => a.sourceType === "credit_note" && a.sourceId === bill.id);
  const myRefunds = refunds.filter((r) => r.creditNoteId === bill.id);
  const po = docs.find((d) => d.id === bill.poRef);
  const grns = docs.filter((d) => bill.grnRefs.includes(d.id));
  const match = isInvoice ? threeWayMatch(po, docs.filter((d) => d.type === "grn" && (bill.grnRefs.includes(d.id) || (bill.poRef && d.ref === bill.poRef))), { total: bill.total, grnRefs: bill.grnRefs, poRef: bill.poRef }) : null;
  const pfPaid = bill.kind === "proforma" ? proformaPaid(bill, payments) : 0;
  const pfPayments = payments.filter((p) => p.proformaId === bill.id);
  const invoiceFromPf = bills.find((b) => b.kind === "invoice" && b.proformaId === bill.id && b.status !== "void");
  const chip = isInvoice ? PAY_STATE_CHIP[state] : { label: bill.status === "void" ? "Void" : bill.kind === "proforma" ? (bill.status === "invoiced" ? "Invoiced" : "Awaiting invoice") : "Credit", tone: (bill.status === "void" ? "neutral" : bill.status === "invoiced" ? "success" : "info") as "neutral" | "success" | "info" };
  const srcName = (a: (typeof mine)[number]) => (a.sourceType === "payment" ? payments.find((p) => p.id === a.sourceId) : bills.find((b) => b.id === a.sourceId));

  return (
    <div className="space-y-6">
      <BackPill href="/accounts/payables" label="Back to Payables" />
      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"><FileText className="h-6 w-6" /></span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{KIND_LABEL[bill.kind]}</p>
              <h1 className="font-display text-2xl font-extrabold tracking-tight">{bill.supplierRef || bill.id}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="w-40"><ToneChip tone={chip.tone} label={chip.label} /></span>
                <span className="text-[13px] text-muted-foreground">{bill.id} · Supplier: <b className="text-foreground">{bill.vendorName}</b></span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {isInvoice && bill.status !== "void" && out > 0 && canPay && <Button className="gap-2" onClick={() => { setPayPre({ vendorName: bill.vendorName, billId: bill.id }); setPayOpen(true); }}><Wallet className="h-4 w-4" />Record payment</Button>}
            {isInvoice && out > 0 && canPay && sources.length > 0 && <Button variant="outline" onClick={() => { setAmts(Object.fromEntries(sources.map((s) => [s.key, String(Math.min(s.left, out))]))); setApplyOpen(true); }}>Apply advance / credit</Button>}
            {bill.kind === "proforma" && bill.status === "open" && canPay && <Button variant="outline" onClick={() => { setPayPre({ vendorName: bill.vendorName, proformaId: bill.id, poRef: bill.poRef, amount: Math.max(bill.total - pfPaid, 0) || undefined }); setPayOpen(true); }}>Pay advance</Button>}
            {bill.kind === "proforma" && bill.status === "open" && canRecord && <Button onClick={() => { setBillPre({ kind: "invoice", vendorName: bill.vendorName, proformaId: bill.id, poRef: bill.poRef, total: bill.total }); setBillOpen(true); }}>Record invoice</Button>}
            {bill.kind === "credit_note" && bill.status !== "void" && creditUnallocated(bill, allocations, refunds) > 0 && canPay && (
              <Button className="gap-2" onClick={() => { setRf({ amount: String(creditUnallocated(bill, allocations, refunds)), mode: "bank_transfer", accountId: "", reference: "", note: "" }); setRefundOpen(true); }}><Wallet className="h-4 w-4" />Record refund received</Button>)}
            {bill.status !== "void" && canVoid && <Button variant="destructive" onClick={() => { setReason(""); setVoidOpen(true); }}>Void</Button>}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <SummaryCard label="Amount" value={formatINR(bill.total)} />
          {isInvoice && <SummaryCard label="Paid / applied" value={formatINR(billPaid(bill, allocations))} tone="text-emerald-600" />}
          {isInvoice && <SummaryCard label="Balance" value={formatINR(out)} tone={out > 0 ? "text-rose-600" : "text-emerald-600"} />}
          {bill.kind === "proforma" && <SummaryCard label="Advance paid" value={formatINR(pfPaid)} tone="text-emerald-600" />}
          {bill.kind === "credit_note" && <SummaryCard label="Unused credit" value={formatINR(creditUnallocated(bill, allocations, refunds))} tone="text-emerald-600" />}
          <SummaryCard label={bill.kind === "proforma" ? "Pay by" : "Due"} value={bill.dueDate ? fmtDate(bill.dueDate) : "—"} />
          {isInvoice && out > 0 && <SummaryCard label="Days overdue" value={daysOverdue(bill) || "—"} tone={daysOverdue(bill) ? "text-rose-600" : undefined} />}
        </div>
      </DetailHero>
      {bill.status === "void" && <p className="rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[13px]"><b>Void:</b> {bill.voidReason}</p>}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <DetailSection icon={ClipboardList} title="Document" accent="blue">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Supplier's number" value={bill.supplierRef} flat /><DetailField label="Document date" value={fmtDate(bill.billDate)} flat />
              <DetailField label="Subtotal" value={formatINR(bill.subtotal)} flat /><DetailField label="GST" value={formatINR(bill.tax)} flat />
              <DetailField label="Recorded by" value={bill.createdByName} flat /><DetailField label="Notes" value={bill.notes} flat />
              <DetailField label="Supplier's document" flat value={bill.fileUrl ? <button type="button" className="inline-flex items-center gap-1.5 font-semibold text-[#4361EE] hover:underline" onClick={async () => { const u = await supplierDocUrl(bill.fileUrl); if (u) window.open(u, "_blank", "noopener"); else toast.error("Could not open the document."); }}><Paperclip className="h-3.5 w-3.5" />View attached file</button> : "Not attached"} />
            </div>
          </DetailSection>

          <DetailSection icon={Link2} title="Linked to inventory" accent="violet">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Purchase order" flat value={bill.poRef ? <Link href={`/inventory/docs/${bill.poRef}`} className="font-semibold text-[#4361EE] hover:underline">{bill.poRef}</Link> : "—"} />
              <DetailField label="Goods received" flat value={grns.length ? grns.map((g, i) => <span key={g.id}>{i > 0 && ", "}<Link href={`/inventory/docs/${g.id}`} className="font-semibold text-[#4361EE] hover:underline">{g.id}</Link></span>) : "—"} />
              {bill.proformaId && <DetailField label="Raised from proforma" flat value={<Link href={`/accounts/payables/${bill.proformaId}`} className="font-semibold text-[#4361EE] hover:underline">{bill.proformaId}</Link>} />}
              {invoiceFromPf && <DetailField label="Invoice" flat value={<Link href={`/accounts/payables/${invoiceFromPf.id}`} className="font-semibold text-[#4361EE] hover:underline">{invoiceFromPf.supplierRef || invoiceFromPf.id}</Link>} />}
              {bill.returnRef && <DetailField label="Purchase return" flat value={<Link href={`/inventory/docs/${bill.returnRef}`} className="font-semibold text-[#4361EE] hover:underline">{bill.returnRef}</Link>} />}
            </div>
          </DetailSection>

          {match && (
            <DetailSection icon={CheckCircle2} title="PO · goods received · invoice" accent={match.ok ? "emerald" : "amber"}>
              <div className="mb-3 grid grid-cols-3 gap-3 text-[13px]">
                <div><p className="text-[11px] text-muted-foreground">Ordered</p><b className="tabular-nums">{formatINR(match.ordered)}</b></div>
                <div><p className="text-[11px] text-muted-foreground">Received</p><b className="tabular-nums">{formatINR(match.received)}</b></div>
                <div><p className="text-[11px] text-muted-foreground">Invoiced</p><b className="tabular-nums">{formatINR(match.invoiced)}</b></div>
              </div>
              <ul className="space-y-1.5">{match.flags.map((f, i) => (
                <li key={i} className={cn("flex items-start gap-1.5 text-[13px] font-medium", f.level === "ok" ? "text-emerald-700" : f.level === "warn" ? "text-amber-700" : "text-rose-700")}>
                  {f.level === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}{f.text}</li>
              ))}</ul>
            </DetailSection>
          )}

          {isInvoice && (
            <DetailSection icon={Wallet} title="Payments & credits applied" accent="emerald">
              {mine.length === 0 ? <p className="text-[13px] text-muted-foreground">Nothing paid yet.</p> : (
                <ul className="divide-y divide-border text-[13px]">
                  {mine.map((a) => { const src = srcName(a); return (
                    <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div><p className="font-medium">{a.sourceType === "payment" ? "Payment" : "Credit note"} {a.sourceId}</p>
                        <p className="text-[12px] text-muted-foreground">{src && "mode" in src ? `${payModeLabel(src.mode)}${src.reference ? ` · ${src.reference}` : ""} · ` : ""}{fmtDate(a.createdAt)}</p></div>
                      <b className="tabular-nums">{formatINR(a.amount)}</b></li>); })}
                </ul>
              )}
            </DetailSection>
          )}
          {bill.kind === "proforma" && (
            <DetailSection icon={Wallet} title="Advance payments" accent="emerald">
              {pfPayments.length === 0 ? <p className="text-[13px] text-muted-foreground">No advance paid against this proforma.</p> : (
                <ul className="divide-y divide-border text-[13px]">{pfPayments.map((p) => <li key={p.id} className="flex justify-between py-2.5"><span>{p.id} · {payModeLabel(p.mode)} · {fmtDate(p.paidAt)}{p.status === "void" ? " · void" : ""}</span><b className="tabular-nums">{formatINR(p.amount)}</b></li>)}</ul>
              )}
            </DetailSection>
          )}
          {bill.kind === "credit_note" && myRefunds.length > 0 && (
            <DetailSection icon={Wallet} title="Refunds received" accent="emerald">
              <ul className="divide-y divide-border text-[13px]">{myRefunds.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div><p className="font-medium">{r.id} · {payModeLabel(r.mode)}{r.reference ? ` · ${r.reference}` : ""}{r.status === "void" ? " · void" : ""}</p><p className="text-[12px] text-muted-foreground">{fmtDate(r.receivedAt)}{accounts.find((a) => a.id === r.accountId) ? ` · into ${accounts.find((a) => a.id === r.accountId)?.name}` : ""}</p></div>
                  <div className="flex items-center gap-3"><b className={cn("tabular-nums", r.status === "void" && "text-muted-foreground line-through")}>{formatINR(r.amount)}</b>{canVoid && r.status === "posted" && <button className="text-[12px] font-semibold text-rose-600 hover:underline" onClick={() => { setVoidRf(r.id); setRfReason(""); }}>Void</button>}</div>
                </li>))}</ul>
            </DetailSection>
          )}
          {bill.kind === "credit_note" && used.length > 0 && (
            <DetailSection icon={Wallet} title="Where this credit was used" accent="emerald">
              <ul className="divide-y divide-border text-[13px]">{used.map((a) => <li key={a.id} className="flex justify-between py-2.5"><Link href={`/accounts/payables/${a.billId}`} className="font-semibold text-[#4361EE] hover:underline">{a.billId}</Link><b className="tabular-nums">{formatINR(a.amount)}</b></li>)}</ul>
            </DetailSection>
          )}
        </div>
        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">What happens next</h3>
            <ul className="mt-3 space-y-2 text-[13px]">
              {bill.kind === "proforma" && bill.status === "open" && <li>This is a request for payment, not a debt yet. Pay the advance if they need it before dispatch. When the tax invoice arrives, record it from here.</li>}
              {bill.kind === "proforma" && bill.status === "invoiced" && <li>The supplier&apos;s tax invoice has been recorded. Pay that invoice.</li>}
              {isInvoice && out > 0 && <li>Record each payment as you make it. Part payments are fine; the balance stays open. Advances and credit notes can be applied above.</li>}
              {isInvoice && out <= 0 && bill.status !== "void" && <li>Fully settled. Nothing more to pay.</li>}
              {isInvoice && match && !match.ok && <li className="font-medium text-amber-700">Check the match above before paying in full.</li>}
              {bill.kind === "credit_note" && (bill.settleAs === "refund" ? <li>The supplier agreed to pay this back in money. Record the refund when it reaches your account.</li> : <li>Apply this credit to a supplier invoice so it reduces what you pay, or record a refund if they pay it back.</li>)}
            </ul>
          </div>
        </PinnedRail>
      </div>

      <BillForm open={billOpen} onClose={() => setBillOpen(false)} prefill={billPre} />
      <PaymentForm open={payOpen} onClose={() => setPayOpen(false)} prefill={payPre} />
      <RoxCenteredForm open={applyOpen} onClose={() => setApplyOpen(false)} width="max-w-lg" title="Apply advance / credit" subtitle={`Reduce the ${formatINR(out)} still owed on this invoice using money already held for ${bill.vendorName}.`}
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setApplyOpen(false)}>Cancel</Button>
          <Button onClick={async () => { let ok = true; let left = out; for (const s of sources) { const take = Math.min(Number(amts[s.key]) || 0, s.left, left); if (take > 0) { ok = (await allocate(s.type, s.id, [{ billId: bill.id, amount: take }])) && ok; left -= take; } } if (ok) setApplyOpen(false); }}>Apply</Button></div>}>
        <ul className="space-y-2">{sources.map((s) => (
          <li key={s.key} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2.5 text-[13px]"><div className="min-w-0 flex-1"><p className="truncate font-medium">{s.label}</p><p className="text-[11.5px] text-muted-foreground">{formatINR(s.left)} available</p></div>
            <Input className="h-[32px] w-28 text-right tabular-nums" inputMode="decimal" value={amts[s.key] ?? ""} onChange={(e) => setAmts((p) => ({ ...p, [s.key]: e.target.value.replace(/[^0-9.]/g, "") }))} aria-label={`Amount from ${s.id}`} /></li>))}</ul>
      </RoxCenteredForm>
      <RoxCenteredForm open={refundOpen} onClose={() => setRefundOpen(false)} icon={Wallet} width="max-w-lg" title="Record refund received" subtitle={`${bill.vendorName} paid money back against ${bill.id}. Up to ${formatINR(creditUnallocated(bill, allocations, refunds))}.`}
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setRefundOpen(false)} disabled={rfBusy}>Cancel</Button>
          <Button loading={rfBusy} disabled={rfBusy || !(Number(rf.amount) > 0)} onClick={async () => { setRfBusy(true); try { if (await recordRefund({ creditNoteId: bill.id, amount: Number(rf.amount), mode: rf.mode, accountId: rf.accountId, reference: rf.reference, note: rf.note })) setRefundOpen(false); } finally { setRfBusy(false); } }}>Record refund</Button></div>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label>Amount received (₹) *</Label><Input className="mt-1.5 font-semibold" inputMode="decimal" value={rf.amount} onChange={(e) => setRf({ ...rf, amount: e.target.value.replace(/[^0-9.]/g, "") })} /></div>
          <div><Label>Mode</Label><Select className="mt-1.5 h-[36px]" value={rf.mode} onChange={(e) => setRf({ ...rf, mode: e.target.value as PayMode })} options={PAY_MODES.map((m) => ({ label: m.label, value: m.value }))} /></div>
          <div className="sm:col-span-2"><Label>Received into</Label>
            <Select className="mt-1.5 h-[36px]" value={rf.accountId} onChange={(e) => setRf({ ...rf, accountId: e.target.value })} placeholder="Select account" options={[{ label: "Not specified", value: "" }, ...accounts.filter((a) => a.active).map((a) => ({ label: `${a.name} · ${formatINR(accountBalance(a, payments, refunds))}`, value: a.id }))]} /></div>
          <div><Label>UTR / reference</Label><Input className="mt-1.5" value={rf.reference} onChange={(e) => setRf({ ...rf, reference: e.target.value })} /></div>
          <div><Label>Note</Label><Input className="mt-1.5" value={rf.note} onChange={(e) => setRf({ ...rf, note: e.target.value })} /></div>
        </div>
      </RoxCenteredForm>
      <RoxCenteredForm open={!!voidRf} onClose={() => setVoidRf("")} width="max-w-md" title={`Void ${voidRf}?`} subtitle="The refund stays on record as void and the credit becomes available again."
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setVoidRf("")}>Cancel</Button><Button variant="destructive" disabled={!rfReason.trim()} onClick={async () => { if (await voidRefund(voidRf, rfReason)) setVoidRf(""); }}>Void refund</Button></div>}>
        <Label>Reason *</Label><Input className="mt-1.5" value={rfReason} onChange={(e) => setRfReason(e.target.value)} />
      </RoxCenteredForm>
      <RoxCenteredForm open={voidOpen} onClose={() => setVoidOpen(false)} width="max-w-md" title={`Void ${bill.id}?`} subtitle="It stays on record as void. A bill with money applied must have those payments voided first."
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setVoidOpen(false)}>Cancel</Button><Button variant="destructive" disabled={!reason.trim()} onClick={async () => { if (await voidBill(bill.id, reason)) setVoidOpen(false); }}>Void</Button></div>}>
        <Label>Reason *</Label><Input className="mt-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Duplicate entry" />
      </RoxCenteredForm>
    </div>
  );
}
