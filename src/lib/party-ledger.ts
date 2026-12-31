/* ──────────────────────────────────────────────────────────────────────────
   Party ledgers — the books' view of ONE customer, ONE supplier or ONE employee (pure, no React).
   Same convention as the Daily Ledger and Tally: every line has a debit and a credit and a running balance.
     • Customer  Dr = invoice raised, Refund paid out.          Cr = money received.           Balance Dr = they owe us.
     • Supplier  Cr = purchase / supplier invoice, refund in.   Dr = payment made, credit note. Balance Cr = we owe them.
     • Employee  Dr = salary paid, advance, loan.               Cr = salary due, repayment.    Balance Dr = they owe us,
                                                                                               Cr = we owe them salary.
   Each builder returns RAW lines (no balance); `runLedger` sorts them, carries the opening balance and totals.
   ────────────────────────────────────────────────────────────────────────── */
import type { AccountEntry } from "@/lib/cash-bank";
import { docValue, type InvDoc } from "@/lib/inventory-ops";
import { legacyGrnPaid, payModeLabel, unbilledReceipts, type Allocation, type SupplierBill, type SupplierPayment, type SupplierRefund } from "@/lib/supplier-payables";
import { isProforma, type Invoice, type InvoiceRefund } from "@/lib/mock-data";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const norm = (s: string) => s.trim().toLowerCase();
/** ISO datetime → local calendar day (YYYY-MM-DD). A plain date stays as it is. */
export const dayOf = (iso: string): string => {
  if (!iso) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export type LedgerSide = "dr" | "cr";
export type RawLine = {
  key: string; date: string; at?: string; voucher: string; no: string; particulars: string; narration?: string;
  debit: number; credit: number; href?: string; storeId?: string; mode?: string;
};
export type LedgerLine = RawLine & { balance: number };
export type PartyLedger = { side: LedgerSide; lines: LedgerLine[]; opening: number; debit: number; credit: number; closing: number; from: string; to: string };

/** Sorts (same moment: debits first, so an invoice never trails its own receipt), carries the opening balance of everything before `from`, and totals the period. Balance is positive on the ledger's own side. */
export function runLedger(raw: RawLine[], side: LedgerSide, from = "", to = ""): PartyLedger {
  const sign = side === "dr" ? 1 : -1;
  const sorted = [...raw].filter((l) => l.debit > 0 || l.credit > 0).sort((a, b) => a.date.localeCompare(b.date) || (a.at ?? "").localeCompare(b.at ?? "") || Number(a.debit > 0 ? 0 : 1) - Number(b.debit > 0 ? 0 : 1) || a.key.localeCompare(b.key));
  let bal = 0;
  const lines: LedgerLine[] = [];
  let opening = 0, debit = 0, credit = 0;
  for (const l of sorted) {
    bal = r2(bal + sign * (l.debit - l.credit));
    if (from && l.date < from) { opening = bal; continue; }
    if (to && l.date > to) continue;
    lines.push({ ...l, balance: bal });
    debit = r2(debit + l.debit); credit = r2(credit + l.credit);
  }
  const closing = lines.length ? lines[lines.length - 1].balance : opening;
  return { side, lines, opening, debit, credit, closing: to && !lines.length ? opening : closing, from, to };
}
const ledgerAmount = (n: number): string => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
/** "12,500.00 Dr" — the balance with its side. A negative balance sits on the opposite side. */
export const sideBalance = (bal: number, side: LedgerSide): string => `${ledgerAmount(bal)} ${bal >= 0 ? (side === "dr" ? "Dr" : "Cr") : (side === "dr" ? "Cr" : "Dr")}`;
export { ledgerAmount as ledgerMoney };

/* ── Customer ───────────────────────────────────────────────────────────── */
const digits = (s: string | undefined) => (s ?? "").replace(/\D/g, "").slice(-10);
/** One ledger per customer: the linked Customer Master id, else the phone number. An invoice with neither (a plain walk-in) is its own ledger. */
export const customerKeyOf = (i: Pick<Invoice, "id" | "customerId" | "phone">): string => (i.customerId ? `c:${i.customerId}` : digits(i.phone).length >= 7 ? `p:${digits(i.phone)}` : `i:${i.id}`);
/** Invoices that count in a customer's books: issued, not a proforma, not cancelled. */
export const isLedgerInvoice = (i: Invoice): boolean => i.status !== "draft" && i.status !== "cancelled" && !isProforma(i);

export function customerLines(o: { invoices: Invoice[]; entries: AccountEntry[]; refunds: InvoiceRefund[] }): RawLine[] {
  const out: RawLine[] = [];
  for (const inv of o.invoices) {
    const store = inv.branchId ?? "";
    out.push({ key: `inv:${inv.id}`, date: dayOf(inv.createdAt), at: inv.createdAt, voucher: "Sales", no: inv.id, particulars: `Invoice ${inv.id}`, narration: [inv.ticketId ? `Ticket ${inv.ticketId}` : "", inv.invoiceType === "business" ? "Business invoice" : ""].filter(Boolean).join(" · "), debit: r2(inv.total), credit: 0, href: `/invoice/${inv.id}`, storeId: store });
    let net = 0;
    for (const e of o.entries) {
      if (e.status !== "posted" || e.refType !== "invoice" || e.refId !== inv.id) continue;
      if (e.kind === "payment_in") { net += e.amount; out.push({ key: `e:${e.id}`, date: e.date, at: e.createdAt, voucher: "Receipt", no: e.id, particulars: `Payment against ${inv.id}`, narration: e.remarks, debit: 0, credit: e.amount, href: `/invoice/${inv.id}`, storeId: e.storeId || store, mode: e.mode }); }
      else if (e.kind === "payment_out") { net -= e.amount; out.push({ key: `e:${e.id}`, date: e.date, at: e.createdAt, voucher: "Payment", no: e.id, particulars: `Payment reduced on ${inv.id}`, narration: e.remarks, debit: e.amount, credit: 0, href: `/invoice/${inv.id}`, storeId: e.storeId || store, mode: e.mode }); }
    }
    // Money the invoice says was paid, but Cash & Bank never saw (taken before the books existed): one line so the ledger agrees with the invoice.
    const gap = r2((inv.paidAmount || 0) - net);
    if (gap > 0.004) out.push({ key: `gap:${inv.id}`, date: dayOf(inv.createdAt), at: inv.createdAt, voucher: "Receipt", no: "—", particulars: `Payment recorded on ${inv.id}`, narration: "Taken before it was posted to Cash & Bank", debit: 0, credit: gap, href: `/invoice/${inv.id}`, storeId: store, mode: inv.paymentMode });
    else if (gap < -0.004) out.push({ key: `gap:${inv.id}`, date: dayOf(inv.createdAt), at: inv.createdAt, voucher: "Journal", no: "—", particulars: `Payment adjustment on ${inv.id}`, narration: "Cash & Bank holds more than the invoice shows as paid", debit: -gap, credit: 0, href: `/invoice/${inv.id}`, storeId: store });
  }
  const ids = new Set(o.invoices.map((i) => i.id));
  for (const r of o.refunds) {
    if (!ids.has(r.invoiceId) || r.status !== "succeeded" || !(r.refundAmount > 0)) continue;
    out.push({ key: `rf:${r.id}`, date: dayOf(r.processedAt || r.createdAt || ""), at: r.processedAt || r.createdAt, voucher: "Refund", no: r.refundNo || r.id, particulars: `Refund on ${r.invoiceId}`, narration: r.reasonComment || r.reasonCode, debit: r.refundAmount, credit: 0, href: `/invoice/${r.invoiceId}`, storeId: r.branchId ?? "", mode: r.method });
  }
  return out;
}

/* ── Supplier ───────────────────────────────────────────────────────────── */
export function supplierLines(o: { vendor: string; bills: SupplierBill[]; payments: SupplierPayment[]; refunds: SupplierRefund[]; docs: InvDoc[] }): RawLine[] {
  const v = norm(o.vendor);
  const mine = (n: string) => norm(n) === v;
  const out: RawLine[] = [];
  const myBills = o.bills.filter((b) => mine(b.vendorName));
  for (const b of myBills) {
    if (b.status === "void" || b.kind === "proforma") continue;
    const ref = [b.supplierRef ? `Supplier no. ${b.supplierRef}` : "", b.poRef ? `PO ${b.poRef}` : "", b.grnRefs.length ? `GRN ${b.grnRefs.join(", ")}` : ""].filter(Boolean).join(" · ");
    if (b.kind === "invoice") out.push({ key: `b:${b.id}`, date: dayOf(b.billDate), at: b.createdAt, voucher: "Purchase", no: b.id, particulars: `Supplier invoice ${b.supplierRef || b.id}`, narration: ref, debit: 0, credit: b.total, href: `/accounts/payables/${b.id}` });
    else out.push({ key: `b:${b.id}`, date: dayOf(b.billDate), at: b.createdAt, voucher: "Debit note", no: b.id, particulars: `Credit note ${b.supplierRef || b.id}`, narration: [b.returnRef ? `Return ${b.returnRef}` : "", b.settleAs === "refund" ? "Supplier pays back in cash" : "Offset against invoices"].filter(Boolean).join(" · "), debit: b.total, credit: 0, href: `/accounts/payables/${b.id}` });
  }
  // Goods received but not invoiced yet are already owed: they enter the books as a purchase until the invoice replaces them.
  for (const d of unbilledReceipts(o.docs.filter((x) => mine(x.party)), myBills)) {
    out.push({ key: `g:${d.id}`, date: dayOf(d.createdAt), at: d.createdAt, voucher: "Purchase", no: d.id, particulars: `Goods received ${d.id}`, narration: `${d.ref ? `PO ${d.ref}` : "Direct purchase"} · invoice pending`, debit: 0, credit: docValue(d), href: `/inventory/docs/${d.id}` });
    const earlier = legacyGrnPaid(d);
    if (earlier > 0) out.push({ key: `gp:${d.id}`, date: dayOf(d.createdAt), at: d.createdAt, voucher: "Payment", no: d.id, particulars: `Paid earlier on ${d.id}`, narration: "Paid before supplier payments were tracked here", debit: earlier, credit: 0, href: `/inventory/docs/${d.id}` });
  }
  for (const p of o.payments) {
    if (!mine(p.vendorName) || p.status !== "posted") continue;
    out.push({ key: `p:${p.id}`, date: dayOf(p.paidAt), at: p.createdAt || p.paidAt, voucher: "Payment", no: p.id, particulars: `Payment ${p.reference ? `· ${p.reference}` : ""}`.trim(), narration: [p.poRef ? `PO ${p.poRef}` : "", p.proformaId ? `Proforma ${p.proformaId}` : "", p.note].filter(Boolean).join(" · "), debit: p.amount, credit: 0, storeId: p.storeId ?? "", mode: payModeLabel(p.mode) });
  }
  for (const r of o.refunds) {
    if (!mine(r.vendorName) || r.status !== "posted") continue;
    out.push({ key: `r:${r.id}`, date: dayOf(r.receivedAt), at: r.receivedAt, voucher: "Receipt", no: r.id, particulars: `Refund received for ${r.creditNoteId}`, narration: r.note || r.reference, debit: 0, credit: r.amount, storeId: r.storeId ?? "", mode: payModeLabel(r.mode) });
  }
  return out;
}

/* ── Purchase breakdown (what we ordered, received, were billed and paid) ─ */
export type PurchaseLine = { name: string; qty: number; received: number; unitCost: number; taxPct: number; amount: number };
export type PurchaseGroup = {
  id: string; kind: "po" | "direct"; date: string; status: string; lines: PurchaseLine[];
  /** Order value (PO) or receipt value (direct purchase): the document's own total. */
  value: number; extras: number;
  grns: { id: string; date: string; value: number }[];
  bills: { id: string; supplierRef: string; total: number; paid: number }[];
  billed: number; paid: number; outstanding: number;
};
export function purchaseGroups(o: { vendor: string; docs: InvDoc[]; bills: SupplierBill[]; payments: SupplierPayment[]; allocations: Allocation[] }): PurchaseGroup[] {
  const v = norm(o.vendor);
  const mine = o.docs.filter((d) => norm(d.party) === v && d.status !== "cancelled" && d.status !== "draft");
  const pos = mine.filter((d) => d.type === "purchase_order");
  const grns = mine.filter((d) => d.type === "grn");
  const bills = o.bills.filter((b) => norm(b.vendorName) === v && b.kind === "invoice" && b.status !== "void");
  // docValue() counts tax only when the document stored a grand total; the item rows follow the same rule so they add up to it.
  const lineOf = (d: InvDoc, l: InvDoc["lines"][number], received: number): PurchaseLine => {
    const unitCost = l.unitCost || 0, taxPct = l.taxPct || 0;
    return { name: l.name, qty: l.qty || 0, received, unitCost, taxPct, amount: r2((l.qty || 0) * unitCost * (typeof d.data.grandTotal === "number" ? 1 + taxPct / 100 : 1)) };
  };
  const paidOn = (bs: SupplierBill[], poIds: string[]) => {
    const ids = new Set(bs.map((b) => b.id));
    const viaBills = o.allocations.filter((a) => a.sourceType === "payment" && ids.has(a.billId)).reduce((n, a) => n + a.amount, 0);
    const adv = o.payments.filter((p) => p.status === "posted" && p.poRef && poIds.includes(p.poRef)).reduce((n, p) => n + Math.max(0, p.amount - o.allocations.filter((a) => a.sourceType === "payment" && a.sourceId === p.id).reduce((s, a) => s + a.amount, 0)), 0);
    return r2(viaBills + adv);
  };
  const groups: PurchaseGroup[] = [];
  const used = new Set<string>();
  for (const po of pos) {
    const myGrns = grns.filter((g) => g.ref === po.id);
    myGrns.forEach((g) => used.add(g.id));
    const got = new Map<string, number>();
    for (const g of myGrns) for (const l of g.lines) got.set(l.itemId, (got.get(l.itemId) ?? 0) + (l.qty || 0));
    const lines = po.lines.map((l) => lineOf(po, l, got.get(l.itemId) ?? l.received ?? 0));
    const value = docValue(po);
    const myBills = bills.filter((b) => b.poRef === po.id || b.grnRefs.some((g) => myGrns.some((m) => m.id === g)));
    const billed = r2(myBills.reduce((n, b) => n + b.total, 0));
    const paid = paidOn(myBills, [po.id]);
    groups.push({
      id: po.id, kind: "po", date: dayOf(po.createdAt), status: po.status, lines, value, extras: r2(value - lines.reduce((n, l) => n + l.amount, 0)),
      grns: myGrns.map((g) => ({ id: g.id, date: dayOf(g.createdAt), value: docValue(g) })),
      bills: myBills.map((b) => ({ id: b.id, supplierRef: b.supplierRef, total: b.total, paid: r2(o.allocations.filter((a) => a.sourceType === "payment" && a.billId === b.id).reduce((n, a) => n + a.amount, 0)) })),
      billed, paid, outstanding: r2(Math.max(0, (billed || value) - paid)),
    });
  }
  for (const g of grns.filter((x) => !used.has(x.id) && !x.ref)) {
    const lines = g.lines.map((l) => lineOf(g, l, l.qty || 0));
    const value = docValue(g);
    const myBills = bills.filter((b) => b.grnRefs.includes(g.id));
    const billed = r2(myBills.reduce((n, b) => n + b.total, 0));
    const paid = r2(paidOn(myBills, []) + (myBills.length ? 0 : legacyGrnPaid(g)));
    groups.push({
      id: g.id, kind: "direct", date: dayOf(g.createdAt), status: g.status, lines, value, extras: r2(value - lines.reduce((n, l) => n + l.amount, 0)),
      grns: [{ id: g.id, date: dayOf(g.createdAt), value }],
      bills: myBills.map((b) => ({ id: b.id, supplierRef: b.supplierRef, total: b.total, paid: r2(o.allocations.filter((a) => a.sourceType === "payment" && a.billId === b.id).reduce((n, a) => n + a.amount, 0)) })),
      billed, paid, outstanding: r2(Math.max(0, (billed || value) - paid)),
    });
  }
  return groups.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

/* ── Employee ───────────────────────────────────────────────────────────── */
export type EmployeeEntryKind = "salary_due" | "salary_paid" | "advance" | "loan" | "repayment" | "adjustment";
export type EmployeeEntry = {
  id: string; staffId: string; date: string; kind: EmployeeEntryKind; direction: "dr" | "cr"; amount: number; period: string; mode: string;
  accountId: string; accountEntryId: string; storeId: string; remarks: string; status: "posted" | "void"; voidReason: string; createdByName: string; createdAt: string;
};
export const EMPLOYEE_KIND_LABEL: Record<EmployeeEntryKind, string> = {
  salary_due: "Salary due", salary_paid: "Salary paid", advance: "Salary advance", loan: "Loan", repayment: "Repayment", adjustment: "Adjustment",
};
export const monthLabel = (period: string): string => {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" }) : period;
};
export const rowToEmployeeEntry = (r: any): EmployeeEntry => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
  id: r.id, staffId: r.staff_id, date: String(r.entry_date ?? "").slice(0, 10), kind: r.kind, direction: r.direction, amount: Number(r.amount ?? 0), period: r.period ?? "", mode: r.mode ?? "",
  accountId: r.account_id ?? "", accountEntryId: r.account_entry_id ?? "", storeId: r.store_id ?? "", remarks: r.remarks ?? "", status: r.status ?? "posted", voidReason: r.void_reason ?? "",
  createdByName: r.created_by_name ?? "", createdAt: r.created_at ?? "",
});
export function employeeLines(entries: EmployeeEntry[]): RawLine[] {
  return entries.filter((e) => e.status === "posted").map((e) => {
    const particulars = e.kind === "salary_due" ? `Salary for ${monthLabel(e.period)}` : e.kind === "salary_paid" ? `Salary paid${e.period ? ` for ${monthLabel(e.period)}` : ""}` : EMPLOYEE_KIND_LABEL[e.kind];
    const voucher = e.kind === "salary_paid" || e.kind === "advance" || e.kind === "loan" ? "Payment" : e.kind === "repayment" ? "Receipt" : "Journal";
    return { key: `el:${e.id}`, date: e.date, at: e.createdAt, voucher, no: e.id, particulars, narration: e.remarks, debit: e.direction === "dr" ? e.amount : 0, credit: e.direction === "cr" ? e.amount : 0, storeId: e.storeId, mode: e.mode };
  });
}
export type EmployeeSummary = { salaryDue: number; salaryPaid: number; advances: number; loans: number; repaid: number; balance: number };
export function employeeSummary(entries: EmployeeEntry[]): EmployeeSummary {
  const s = { salaryDue: 0, salaryPaid: 0, advances: 0, loans: 0, repaid: 0, balance: 0 };
  for (const e of entries) {
    if (e.status !== "posted") continue;
    if (e.kind === "salary_due") s.salaryDue += e.amount; else if (e.kind === "salary_paid") s.salaryPaid += e.amount;
    else if (e.kind === "advance") s.advances += e.amount; else if (e.kind === "loan") s.loans += e.amount; else if (e.kind === "repayment") s.repaid += e.amount;
    s.balance += e.direction === "dr" ? e.amount : -e.amount;
  }
  return { salaryDue: r2(s.salaryDue), salaryPaid: r2(s.salaryPaid), advances: r2(s.advances), loans: r2(s.loans), repaid: r2(s.repaid), balance: r2(s.balance) };
}
