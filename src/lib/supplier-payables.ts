/* ──────────────────────────────────────────────────────────────────────────
   Supplier payables (Accounts & Finance) — pure domain logic. Deterministic and unit-tested.
   The database (migration 0139) enforces the same rules (no over-allocation, immutable payments).

   THE CIRCLE
     PO ──▶ supplier PROFORMA (a request, NOT a liability) ──▶ advance payment (optional)
        ──▶ GRN (goods in, inventory) ──▶ supplier INVOICE (the liability)
        ──▶ payments + advances + credit notes ALLOCATED to the invoice ──▶ settled ──▶ PO closed
     Purchase return ──▶ supplier CREDIT NOTE ──▶ allocated to an invoice (or held as credit)
   ────────────────────────────────────────────────────────────────────────── */
import { docValue, type InvDoc } from "@/lib/inventory-ops";

export type BillKind = "proforma" | "invoice" | "credit_note";
export type BillStatus = "open" | "invoiced" | "void";
export type PayMode = "cash" | "upi" | "bank_transfer" | "cheque" | "card" | "other";

export type SupplierBill = {
  id: string; kind: BillKind; vendorId: string; vendorName: string; supplierRef: string;
  billDate: string; dueDate: string; poRef: string; grnRefs: string[]; returnRef: string; proformaId: string;
  subtotal: number; tax: number; total: number; status: BillStatus; voidReason: string; fileUrl: string; notes: string;
  /** Credit notes only: use against an invoice (offset) or the supplier pays it back in cash (refund). */
  settleAs: "offset" | "refund";
  createdByName: string; createdAt: string;
};
export type SupplierPayment = {
  id: string; vendorId: string; vendorName: string; amount: number; mode: PayMode; account: string; accountId: string; reference: string;
  paidAt: string; poRef: string; proformaId: string; note: string; status: "posted" | "void"; voidReason: string;
  createdByName: string; createdAt: string;
  /** Store (branches row) that made the payment; "" / undefined = not tied to a store. */
  storeId?: string;
};
export type FinanceAccount = {
  id: string; name: string; kind: "bank" | "cash" | "upi" | "card" | "other"; detail: string; openingBalance: number; active: boolean;
  /** Cash & Bank: the one "Cash in hand" box every company has. */
  isCashInHand?: boolean;
  /** Cash & Bank: opening balance as of this date (YYYY-MM-DD). */
  openingDate?: string;
  holderName?: string; accountNumber?: string; ifsc?: string; bankName?: string; branchName?: string; upiId?: string;
};
export const ACCOUNT_KINDS: { value: FinanceAccount["kind"]; label: string }[] = [
  { value: "bank", label: "Bank account" }, { value: "cash", label: "Cash / petty cash" }, { value: "upi", label: "UPI / wallet" }, { value: "card", label: "Card" }, { value: "other", label: "Other" },
];
export type SupplierRefund = { id: string; vendorName: string; creditNoteId: string; amount: number; mode: PayMode; accountId: string; reference: string; receivedAt: string; note: string; status: "posted" | "void"; voidReason: string; createdByName: string; storeId?: string };
export type Allocation = { id: string; sourceType: "payment" | "credit_note"; sourceId: string; billId: string; amount: number; createdAt: string };

export const PAY_MODES: { value: PayMode; label: string }[] = [
  { value: "bank_transfer", label: "Bank transfer (NEFT / RTGS / IMPS)" }, { value: "upi", label: "UPI" }, { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" }, { value: "card", label: "Card" }, { value: "other", label: "Other" },
];
export const payModeLabel = (m: string): string => PAY_MODES.find((x) => x.value === m)?.label.replace(/ \(.*\)/, "") ?? m;
export const KIND_LABEL: Record<BillKind, string> = { proforma: "Proforma invoice", invoice: "Supplier invoice", credit_note: "Credit note" };
export const KIND_PREFIX: Record<BillKind, string> = { proforma: "PF", invoice: "SI", credit_note: "SCN" };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const DAY = 86_400_000;
const norm = (s: string) => s.trim().toLowerCase();
const sameVendor = (a: string, b: string) => norm(a) === norm(b);

/* ── Numbering ───────────────────────────────────────────────────────────── */
export function nextBillId(kind: BillKind, existing: { id: string }[]): string { return nextSeq(KIND_PREFIX[kind], existing); }
export const nextPaymentId = (existing: { id: string }[]): string => nextSeq("SP", existing);
function nextSeq(prefix: string, existing: { id: string }[]): string {
  let max = 0; const re = new RegExp(`^${prefix}-(\\d+)$`);
  for (const e of existing) { const m = re.exec(e.id); if (m) max = Math.max(max, Number(m[1])); }
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}

/* ── Amounts ─────────────────────────────────────────────────────────────── */
const sumTo = (allocs: Allocation[], billId: string) => allocs.filter((a) => a.billId === billId).reduce((n, a) => n + a.amount, 0);
const sumFrom = (allocs: Allocation[], type: Allocation["sourceType"], id: string) => allocs.filter((a) => a.sourceType === type && a.sourceId === id).reduce((n, a) => n + a.amount, 0);

/** What is still owed on an invoice (credit notes and payments both count as "paid"). */
export const billPaid = (b: SupplierBill, allocs: Allocation[]): number => r2(sumTo(allocs, b.id));
export const billOutstanding = (b: SupplierBill, allocs: Allocation[]): number => (b.kind !== "invoice" || b.status === "void" ? 0 : Math.max(0, r2(b.total - sumTo(allocs, b.id))));
/** A payment's money that is not yet applied to any invoice (an advance). */
export const paymentUnallocated = (p: SupplierPayment, allocs: Allocation[]): number => (p.status === "void" ? 0 : Math.max(0, r2(p.amount - sumFrom(allocs, "payment", p.id))));
/** A credit note's unused value: total − applied to invoices − taken back in cash. */
export const creditUnallocated = (b: SupplierBill, allocs: Allocation[], refunds: SupplierRefund[] = []): number =>
  (b.kind !== "credit_note" || b.status === "void" ? 0 : Math.max(0, r2(b.total - sumFrom(allocs, "credit_note", b.id) - refunds.filter((r) => r.status === "posted" && r.creditNoteId === b.id).reduce((n, r) => n + r.amount, 0))));
/** Balance of a bank / cash account: opening − paid out + refunds received (void rows ignored). */
export const accountBalance = (a: FinanceAccount, payments: SupplierPayment[], refunds: SupplierRefund[]): number =>
  r2(a.openingBalance - payments.filter((p) => p.status === "posted" && p.accountId === a.id).reduce((n, p) => n + p.amount, 0) + refunds.filter((r) => r.status === "posted" && r.accountId === a.id).reduce((n, r) => n + r.amount, 0));
/** Credit notes the supplier has agreed to PAY BACK in cash and has not yet. */
export const refundsDue = (bills: SupplierBill[], allocs: Allocation[], refunds: SupplierRefund[]): SupplierBill[] =>
  bills.filter((b) => b.kind === "credit_note" && b.settleAs === "refund" && creditUnallocated(b, allocs, refunds) > 0.005);
/** Paid against a proforma (advance), before any invoice exists. */
export const proformaPaid = (pf: SupplierBill, payments: SupplierPayment[]): number => r2(payments.filter((p) => p.status === "posted" && p.proformaId === pf.id).reduce((n, p) => n + p.amount, 0));

export type PayState = "paid" | "partial" | "unpaid" | "overdue" | "void";
export function billState(b: SupplierBill, allocs: Allocation[], now = Date.now()): PayState {
  if (b.status === "void") return "void";
  const out = billOutstanding(b, allocs);
  if (out <= 0.005) return "paid";
  if (b.dueDate && new Date(b.dueDate).getTime() + DAY <= now) return "overdue";
  return sumTo(allocs, b.id) > 0 ? "partial" : "unpaid";
}
export const PAY_STATE_CHIP: Record<PayState, { label: string; tone: "success" | "warning" | "danger" | "neutral" | "info" }> = {
  paid: { label: "Paid", tone: "success" }, partial: { label: "Part paid", tone: "warning" }, unpaid: { label: "Unpaid", tone: "info" }, overdue: { label: "Overdue", tone: "danger" }, void: { label: "Void", tone: "neutral" },
};
export const daysOverdue = (b: SupplierBill, now = Date.now()): number => (b.dueDate ? Math.max(0, Math.floor((now - new Date(b.dueDate).getTime()) / DAY)) : 0);

/** Due date from the supplier's payment terms ("30 days", "Net 15"; none = due on receipt). */
export function dueDateFor(billDate: string, paymentTerms?: string): string {
  const m = /(\d+)/.exec(paymentTerms ?? "");
  const d = new Date(billDate || Date.now()); d.setDate(d.getDate() + (m ? Number(m[1]) : 0));
  return d.toISOString().slice(0, 10);
}

/* ── Ageing ──────────────────────────────────────────────────────────────── */
export type AgeBucket = "current" | "d1_30" | "d31_60" | "d61_90" | "d90";
export const AGE_LABEL: Record<AgeBucket, string> = { current: "Not due", d1_30: "1–30 days", d31_60: "31–60 days", d61_90: "61–90 days", d90: "90+ days" };
export function ageBucket(dueDate: string, now = Date.now()): AgeBucket {
  if (!dueDate) return "current";
  const d = Math.floor((now - new Date(dueDate).getTime()) / DAY);
  return d <= 0 ? "current" : d <= 30 ? "d1_30" : d <= 60 ? "d31_60" : d <= 90 ? "d61_90" : "d90";
}
export function ageing(bills: SupplierBill[], allocs: Allocation[], now = Date.now()): Record<AgeBucket, number> {
  const out: Record<AgeBucket, number> = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0 };
  for (const b of bills) { const o = billOutstanding(b, allocs); if (o > 0) out[ageBucket(b.dueDate, now)] = r2(out[ageBucket(b.dueDate, now)] + o); }
  return out;
}

/* ── Goods received but not yet invoiced ─────────────────────────────────── */
/** Posted GRNs / direct purchases that no supplier invoice covers yet (their value is owed but not yet billed). */
export function unbilledReceipts(docs: InvDoc[], bills: SupplierBill[]): InvDoc[] {
  const covered = new Set(bills.filter((b) => b.kind === "invoice" && b.status !== "void").flatMap((b) => b.grnRefs));
  return docs.filter((d) => d.type === "grn" && d.status === "posted" && !covered.has(d.id));
}
/** Money already paid on a GRN before this module existed (carried over when its invoice is recorded). */
export const legacyGrnPaid = (d: InvDoc): number => (typeof d.data.paidAmount === "number" ? d.data.paidAmount : 0);
export const unbilledValue = (d: InvDoc): number => Math.max(0, r2(docValue(d) - legacyGrnPaid(d)));

/* ── Vendor summary ──────────────────────────────────────────────────────── */
export type VendorSummary = { vendor: string; billed: number; paid: number; outstanding: number; overdue: number; advances: number; credits: number; unbilled: number; invoices: number; refundDue: number };
export function vendorSummaries(bills: SupplierBill[], payments: SupplierPayment[], allocs: Allocation[], docs: InvDoc[], now = Date.now(), refunds: SupplierRefund[] = []): VendorSummary[] {
  const m = new Map<string, VendorSummary>();
  const row = (v: string) => { const k = norm(v); let r = m.get(k); if (!r) { r = { vendor: v, billed: 0, paid: 0, outstanding: 0, overdue: 0, advances: 0, credits: 0, unbilled: 0, invoices: 0, refundDue: 0 }; m.set(k, r); } return r; };
  for (const b of bills) {
    if (b.status === "void") continue;
    const r = row(b.vendorName);
    if (b.kind === "invoice") { const o = billOutstanding(b, allocs); r.billed += b.total; r.paid += billPaid(b, allocs); r.outstanding += o; if (o > 0) { r.invoices++; if (b.dueDate && new Date(b.dueDate).getTime() + DAY <= now) r.overdue += o; } }
    else if (b.kind === "credit_note") { if (b.settleAs === "refund") r.refundDue += creditUnallocated(b, allocs, refunds); else r.credits += creditUnallocated(b, allocs, refunds); }
  }
  for (const p of payments) row(p.vendorName).advances += paymentUnallocated(p, allocs);
  for (const d of unbilledReceipts(docs, bills)) row(d.party).unbilled += unbilledValue(d);
  return [...m.values()].map((r) => ({ ...r, billed: r2(r.billed), paid: r2(r.paid), outstanding: r2(r.outstanding), overdue: r2(r.overdue), advances: r2(r.advances), credits: r2(r.credits), unbilled: r2(r.unbilled), refundDue: r2(r.refundDue) }))
    .sort((a, b) => b.outstanding + b.unbilled - (a.outstanding + a.unbilled));
}
/** What we owe in total: invoices outstanding + received-not-invoiced, less advances and unused credit notes held. */
export const netOwed = (s: VendorSummary): number => r2(s.outstanding + s.unbilled - s.advances - s.credits);

/* ── Allocation helpers ──────────────────────────────────────────────────── */
/** Spread an amount across invoices, oldest due date first. Never exceeds an invoice's outstanding. */
export function autoAllocate(amount: number, bills: SupplierBill[], allocs: Allocation[]): { billId: string; amount: number }[] {
  let left = r2(amount);
  const out: { billId: string; amount: number }[] = [];
  const open = bills.filter((b) => billOutstanding(b, allocs) > 0).sort((a, b) => (a.dueDate || a.billDate).localeCompare(b.dueDate || b.billDate));
  for (const b of open) {
    if (left <= 0) break;
    const take = Math.min(left, billOutstanding(b, allocs));
    out.push({ billId: b.id, amount: r2(take) }); left = r2(left - take);
  }
  return out;
}

/* ── Three-way match: PO · goods received · supplier invoice ─────────────── */
export type MatchFlag = { level: "ok" | "warn" | "bad"; text: string };
export type MatchResult = { ordered: number; received: number; invoiced: number; flags: MatchFlag[]; ok: boolean };
const TOLERANCE = 1;   // ₹ rounding tolerance
export function threeWayMatch(po: InvDoc | undefined, grns: InvDoc[], invoice: Pick<SupplierBill, "total" | "grnRefs" | "poRef">): MatchResult {
  const ordered = po ? docValue(po) : 0;
  const posted = grns.filter((g) => g.status === "posted" && (invoice.grnRefs.length === 0 || invoice.grnRefs.includes(g.id)));
  const received = r2(posted.reduce((n, g) => n + docValue(g), 0));
  const flags: MatchFlag[] = [];
  if (!po) flags.push({ level: "warn", text: "No purchase order linked" });
  if (posted.length === 0) flags.push({ level: "bad", text: "No goods received yet for this invoice. Receive the stock before paying in full." });
  if (posted.length > 0 && invoice.total - received > TOLERANCE) flags.push({ level: "bad", text: `Invoice is ₹${r2(invoice.total - received).toLocaleString("en-IN")} MORE than the goods received` });
  else if (posted.length > 0 && received - invoice.total > TOLERANCE) flags.push({ level: "warn", text: `Goods received are worth ₹${r2(received - invoice.total).toLocaleString("en-IN")} more than this invoice (part-billed)` });
  if (po && invoice.total - ordered > TOLERANCE) flags.push({ level: "bad", text: `Invoice is ₹${r2(invoice.total - ordered).toLocaleString("en-IN")} MORE than the purchase order` });
  if (po) {
    const short = po.lines.some((l) => (l.received ?? 0) < l.qty);
    if (short && posted.length > 0) flags.push({ level: "warn", text: "Some ordered items have not arrived yet" });
  }
  const ok = flags.length === 0;
  if (ok) flags.push({ level: "ok", text: "PO, goods received and invoice agree" });
  return { ordered: r2(ordered), received, invoiced: r2(invoice.total), flags, ok };
}

/* ── Purchase return → supplier credit note ──────────────────────────────── */
/** Value the vendor agreed on a purchase return as a credit note (offset) or a cash refund that Accounts has not recorded yet. Never double-counts. */
export function creditNoteDue(returnDoc: InvDoc, bills: SupplierBill[], settleAs: "offset" | "refund" = "offset"): number {
  const resolution = settleAs === "refund" ? "refund" : "credit_note";
  const agreed = returnDoc.lines.reduce((n, l) => n + (l.settlement?.resolution === resolution ? l.settlement.amount ?? 0 : 0), 0);
  const booked = bills.filter((b) => b.kind === "credit_note" && b.status !== "void" && b.returnRef === returnDoc.id && (b.settleAs ?? "offset") === settleAs).reduce((n, b) => n + b.total, 0);
  return Math.max(0, r2(agreed - booked));
}

/* ── Validation ──────────────────────────────────────────────────────────── */
export type BillDraft = { kind: BillKind; vendorName: string; supplierRef: string; billDate: string; dueDate: string; subtotal: string; tax: string; total: string };
export function validateBill(d: BillDraft, existing: SupplierBill[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.vendorName.trim()) e.vendor = "Choose the supplier.";
  if (!(Number(d.total) > 0)) e.total = "Enter the total amount.";
  if (d.kind !== "credit_note" && !d.supplierRef.trim()) e.ref = `Enter the number printed on the supplier's ${d.kind === "proforma" ? "proforma" : "invoice"}.`;
  if (!d.billDate) e.date = "Pick the date on the document.";
  if (d.dueDate && d.billDate && d.dueDate < d.billDate) e.due = "Due date is before the bill date.";
  if (d.supplierRef.trim() && existing.some((b) => b.status !== "void" && b.kind === d.kind && sameVendor(b.vendorName, d.vendorName) && norm(b.supplierRef) === norm(d.supplierRef)))
    e.ref = "This supplier number is already recorded.";
  return e;
}
export function validatePayment(amount: number, allocations: { billId: string; amount: number }[], bills: SupplierBill[], allocs: Allocation[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (!(amount > 0)) e.amount = "Enter the amount paid.";
  const total = r2(allocations.reduce((n, a) => n + a.amount, 0));
  if (total > amount + 0.005) e.alloc = "More is applied to invoices than was paid.";
  for (const a of allocations) { const b = bills.find((x) => x.id === a.billId); if (!b) e.alloc = "An invoice no longer exists."; else if (a.amount > billOutstanding(b, allocs) + 0.005) e.alloc = `${b.supplierRef || b.id}: only ₹${billOutstanding(b, allocs)} is outstanding.`; }
  return e;
}

/* ── Row mappers ─────────────────────────────────────────────────────────── */
/* eslint-disable @typescript-eslint/no-explicit-any */
const n = (v: any) => (v == null ? 0 : Number(v));
export const rowToBill = (r: any): SupplierBill => ({
  id: r.id, kind: r.kind, vendorId: r.vendor_id ?? "", vendorName: r.vendor_name ?? "", supplierRef: r.supplier_ref ?? "",
  billDate: r.bill_date ?? "", dueDate: r.due_date ?? "", poRef: r.po_ref ?? "", grnRefs: Array.isArray(r.grn_refs) ? r.grn_refs : [], returnRef: r.return_ref ?? "",
  proformaId: r.proforma_id ?? "", subtotal: n(r.subtotal), tax: n(r.tax), total: n(r.total), status: r.status ?? "open", voidReason: r.void_reason ?? "",
  fileUrl: r.file_url ?? "", notes: r.notes ?? "", settleAs: r.settle_as === "refund" ? "refund" : "offset", createdByName: r.created_by_name ?? "", createdAt: r.created_at ?? "",
});
export const billToRow = (b: SupplierBill) => ({
  id: b.id, kind: b.kind, vendor_id: b.vendorId || null, vendor_name: b.vendorName, supplier_ref: b.supplierRef, bill_date: b.billDate, due_date: b.dueDate || null,
  po_ref: b.poRef || null, grn_refs: b.grnRefs, return_ref: b.returnRef || null, proforma_id: b.proformaId || null, subtotal: b.subtotal, tax: b.tax, total: b.total,
  status: b.status, settle_as: b.settleAs, file_url: b.fileUrl || null, notes: b.notes || null, created_by_name: b.createdByName || null,
});
export const rowToPayment = (r: any): SupplierPayment => ({
  id: r.id, vendorId: r.vendor_id ?? "", vendorName: r.vendor_name ?? "", amount: n(r.amount), mode: r.mode, account: r.account ?? "", accountId: r.account_id ?? "", reference: r.reference ?? "",
  paidAt: r.paid_at ?? "", poRef: r.po_ref ?? "", proformaId: r.proforma_id ?? "", note: r.note ?? "", status: r.status ?? "posted", voidReason: r.void_reason ?? "",
  createdByName: r.created_by_name ?? "", createdAt: r.created_at ?? "", storeId: r.branch_id ?? "",
});
export const rowToAlloc = (r: any): Allocation => ({ id: r.id, sourceType: r.source_type, sourceId: r.source_id, billId: r.bill_id, amount: n(r.amount), createdAt: r.created_at ?? "" });
export const rowToAccount = (r: any): FinanceAccount => ({
  id: r.id, name: r.name ?? "", kind: r.kind ?? "bank", detail: r.detail ?? "", openingBalance: n(r.opening_balance), active: r.active !== false,
  isCashInHand: !!r.is_cash_in_hand, openingDate: r.opening_date ?? "", holderName: r.holder_name ?? "", accountNumber: r.account_number ?? "", ifsc: r.ifsc ?? "",
  bankName: r.bank_name ?? "", branchName: r.branch_name ?? "", upiId: r.upi_id ?? "",
});
/** Bank details are only written when the caller supplied them, so an older edit form (Payables → Accounts) never wipes them. */
export const accountToRow = (a: FinanceAccount) => ({
  id: a.id, name: a.name.trim(), kind: a.kind, detail: a.detail || null, opening_balance: a.openingBalance, active: a.active, updated_at: new Date().toISOString(),
  ...(a.openingDate !== undefined ? { opening_date: a.openingDate || null } : {}),
  ...(a.holderName !== undefined ? { holder_name: a.holderName || null } : {}),
  ...(a.accountNumber !== undefined ? { account_number: a.accountNumber || null } : {}),
  ...(a.ifsc !== undefined ? { ifsc: a.ifsc || null } : {}),
  ...(a.bankName !== undefined ? { bank_name: a.bankName || null } : {}),
  ...(a.branchName !== undefined ? { branch_name: a.branchName || null } : {}),
  ...(a.upiId !== undefined ? { upi_id: a.upiId || null } : {}),
});
export const rowToRefund = (r: any): SupplierRefund => ({ id: r.id, vendorName: r.vendor_name ?? "", creditNoteId: r.credit_note_id ?? "", amount: n(r.amount), mode: r.mode, accountId: r.account_id ?? "", reference: r.reference ?? "", receivedAt: r.received_at ?? "", note: r.note ?? "", status: r.status ?? "posted", voidReason: r.void_reason ?? "", createdByName: r.created_by_name ?? "", storeId: r.branch_id ?? "" });
export const nextAccountId = (existing: { id: string }[]): string => nextSeq("FA", existing);
export const nextRefundId = (existing: { id: string }[]): string => nextSeq("SR", existing);
