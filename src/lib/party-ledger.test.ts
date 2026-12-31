import test from "node:test";
import assert from "node:assert/strict";
import { customerKeyOf, customerLines, employeeLines, employeeSummary, isLedgerInvoice, purchaseGroups, runLedger, sideBalance, supplierLines, type EmployeeEntry } from "./party-ledger";
import { netOwed, vendorSummaries, type Allocation, type SupplierBill, type SupplierPayment, type SupplierRefund } from "./supplier-payables";
import type { AccountEntry } from "./cash-bank";
import type { InvDoc } from "./inventory-ops";
import type { Invoice, InvoiceRefund } from "./mock-data";

/* ── Customer ── */
const inv = (o: Partial<Invoice>): Invoice => ({ id: "INV001", invoiceType: "retail", customer: "Ram", phone: "98765 43210", status: "sent", createdAt: "2026-01-05T10:00:00", dueDate: "2026-01-20", paidAmount: 0, items: [], subtotal: 1000, discount: 0, tax: 0, total: 1000, ...o } as Invoice);
const ent = (o: Partial<AccountEntry>): AccountEntry => ({
  id: "CB-00001", accountId: "FA-CASH", date: "2026-01-06", kind: "payment_in", direction: "in", amount: 400, mode: "cash", party: "Ram", refType: "invoice", refId: "INV001", refLabel: "INV001", sourceKey: "",
  remarks: "", transferGroup: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-01-06T10:00:00Z", storeId: "S1", category: "", ...o,
});
test("customer key: linked id, else phone, else the invoice itself", () => {
  assert.equal(customerKeyOf({ id: "I1", customerId: "C9", phone: "1" }), "c:C9");
  assert.equal(customerKeyOf({ id: "I1", phone: "+91 98765-43210" }), "p:9876543210");
  assert.equal(customerKeyOf({ id: "I1", phone: "" }), "i:I1");
});
test("customer ledger: invoice debits, receipts credit, balance = what they owe", () => {
  const raw = customerLines({ invoices: [inv({ paidAmount: 400 })], entries: [ent({})], refunds: [] });
  const l = runLedger(raw, "dr");
  assert.deepEqual(l.lines.map((x) => [x.voucher, x.debit, x.credit, x.balance]), [["Sales", 1000, 0, 1000], ["Receipt", 0, 400, 600]]);
  assert.equal(l.closing, 600);
  assert.equal(sideBalance(l.closing, "dr"), "600.00 Dr");
});
test("customer ledger: a payment Cash & Bank never saw is added so the ledger matches the invoice", () => {
  const l = runLedger(customerLines({ invoices: [inv({ paidAmount: 1000 })], entries: [ent({ amount: 400 })], refunds: [] }), "dr");
  assert.equal(l.closing, 0); assert.equal(l.lines.length, 3);
});
test("customer ledger: an invoice and its payment taken before posting share a moment; the invoice comes first", () => {
  const l = runLedger(customerLines({ invoices: [inv({ paidAmount: 1000 })], entries: [], refunds: [] }), "dr");
  assert.deepEqual(l.lines.map((x) => [x.voucher, x.balance]), [["Sales", 1000], ["Receipt", 0]]);
});
test("customer ledger: void rows are ignored, a payment reduction is a debit, refunds are debits", () => {
  const refund = { id: "R1", refundNo: "RF-1", invoiceId: "INV001", status: "succeeded", refundAmount: 100, processedAt: "2026-01-09T10:00:00", method: "cash" } as InvoiceRefund;
  const l = runLedger(customerLines({ invoices: [inv({ paidAmount: 300 })], entries: [ent({ amount: 500 }), ent({ id: "CB-2", kind: "payment_out", direction: "out", amount: 200 }), ent({ id: "CB-3", status: "void" })], refunds: [refund, { ...refund, id: "R2", status: "pending" }] }), "dr");
  assert.equal(l.closing, 1000 - 500 + 200 + 100);
});
test("drafts, cancelled invoices and proformas are not in a customer's books", () => {
  assert.equal(isLedgerInvoice(inv({ status: "draft" })), false);
  assert.equal(isLedgerInvoice(inv({ status: "cancelled" })), false);
  assert.equal(isLedgerInvoice(inv({})), true);
});
test("period: opening carries everything before the start", () => {
  const raw = customerLines({ invoices: [inv({ paidAmount: 400 })], entries: [ent({})], refunds: [] });
  const l = runLedger(raw, "dr", "2026-01-06", "2026-01-31");
  assert.equal(l.opening, 1000); assert.equal(l.lines.length, 1); assert.equal(l.closing, 600); assert.equal(l.credit, 400);
  assert.equal(runLedger(raw, "dr", "2026-02-01", "2026-02-28").closing, 600);
});

/* ── Supplier ── */
const bill = (o: Partial<SupplierBill>): SupplierBill => ({ id: "SI-0001", kind: "invoice", vendorId: "", vendorName: "Acme", supplierRef: "A-77", billDate: "2026-01-03", dueDate: "2026-02-03", poRef: "PO-1", grnRefs: ["GRN-1"], returnRef: "", proformaId: "", subtotal: 1000, tax: 180, total: 1180, status: "open", voidReason: "", fileUrl: "", notes: "", settleAs: "offset", createdByName: "", createdAt: "2026-01-03T09:00:00Z", ...o });
const pay = (o: Partial<SupplierPayment>): SupplierPayment => ({ id: "SP-0001", vendorId: "", vendorName: "Acme", amount: 500, mode: "upi", account: "", accountId: "", reference: "UTR1", paidAt: "2026-01-10T09:00:00Z", poRef: "PO-1", proformaId: "", note: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-01-10T09:00:00Z", ...o });
const doc = (o: Partial<InvDoc>): InvDoc => ({ id: "PO-1", type: "purchase_order", status: "sent", party: "Acme", ref: "", lines: [{ itemId: "I1", name: "Screen", qty: 10, unitCost: 100, taxPct: 18 }], data: {}, createdBy: "", createdAt: "2026-01-02T09:00:00Z", updatedAt: "", ...o } as InvDoc);
const grn = (o: Partial<InvDoc>): InvDoc => doc({ id: "GRN-1", type: "grn", status: "posted", ref: "PO-1", lines: [{ itemId: "I1", name: "Screen", qty: 8, unitCost: 100, taxPct: 18 }], createdAt: "2026-01-03T08:00:00Z", ...o });
const alloc = (o: Partial<Allocation>): Allocation => ({ id: "A1", sourceType: "payment", sourceId: "SP-0001", billId: "SI-0001", amount: 500, createdAt: "", ...o });

test("supplier ledger: purchases credit, payments debit, balance = what we owe", () => {
  const raw = supplierLines({ vendor: "acme ", bills: [bill({})], payments: [pay({})], refunds: [], docs: [doc({}), grn({})] });
  const l = runLedger(raw, "cr");
  assert.deepEqual(l.lines.map((x) => [x.voucher, x.debit, x.credit, x.balance]), [["Purchase", 0, 1180, 1180], ["Payment", 500, 0, 680]]);
});
test("supplier ledger: goods received but not invoiced are owed; the invoice replaces them", () => {
  const unbilled = supplierLines({ vendor: "Acme", bills: [], payments: [], refunds: [], docs: [grn({ lines: [{ itemId: "I1", name: "Screen", qty: 8, unitCost: 100 }], data: { paidAmount: 100 } })] });
  assert.equal(runLedger(unbilled, "cr").closing, 700);
  const billed = supplierLines({ vendor: "Acme", bills: [bill({})], payments: [], refunds: [], docs: [grn({})] });
  assert.equal(billed.filter((x) => x.voucher === "Purchase").length, 1);
});
test("supplier ledger agrees with the Payables 'net owed' figure", () => {
  const bills = [bill({}), bill({ id: "SI-0002", supplierRef: "A-78", total: 2000, poRef: "", grnRefs: [] }), bill({ id: "SCN-0001", kind: "credit_note", total: 300, poRef: "", grnRefs: [], returnRef: "VR-1" }), bill({ id: "SI-void", status: "void", total: 99999 })];
  const payments = [pay({}), pay({ id: "SP-0002", amount: 2500, poRef: "" }), pay({ id: "SP-0003", amount: 77, status: "void" })];
  const allocations = [alloc({}), alloc({ id: "A2", sourceId: "SP-0002", billId: "SI-0002", amount: 2000 }), alloc({ id: "A3", sourceType: "credit_note", sourceId: "SCN-0001", billId: "SI-0001", amount: 300 })];
  const docs = [doc({}), grn({}), grn({ id: "GRN-9", ref: "", createdAt: "2026-01-12T08:00:00Z" })];
  const refunds: SupplierRefund[] = [];
  const s = vendorSummaries(bills, payments, allocations, docs, Date.now(), refunds).find((x) => x.vendor === "Acme")!;
  const l = runLedger(supplierLines({ vendor: "Acme", bills, payments, refunds, docs }), "cr");
  assert.equal(l.closing, netOwed(s));
});
test("purchase breakdown: ordered vs received items, billed, paid and still owed", () => {
  const g = purchaseGroups({ vendor: "Acme", docs: [doc({ data: { grandTotal: 1180 } }), grn({}), grn({ id: "GRN-9", ref: "", lines: [{ itemId: "I2", name: "Battery", qty: 2, unitCost: 250 }] })], bills: [bill({})], payments: [pay({})], allocations: [alloc({})] });
  assert.equal(g.length, 2);
  const po = g.find((x) => x.id === "PO-1")!;
  assert.equal(po.kind, "po"); assert.equal(po.lines[0].qty, 10); assert.equal(po.lines[0].received, 8); assert.equal(po.lines[0].amount, 1180);
  assert.equal(po.value, 1180); assert.equal(po.billed, 1180); assert.equal(po.paid, 500); assert.equal(po.outstanding, 680);
  const d = g.find((x) => x.id === "GRN-9")!;
  assert.equal(d.kind, "direct"); assert.equal(d.value, 500); assert.equal(d.billed, 0); assert.equal(d.outstanding, 500);
});

/* ── Employee ── */
const el = (o: Partial<EmployeeEntry>): EmployeeEntry => ({ id: "EL-00001", staffId: "S", date: "2026-07-01", kind: "advance", direction: "dr", amount: 5000, period: "", mode: "cash", accountId: "", accountEntryId: "", storeId: "S1", remarks: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-07-01T10:00:00Z", ...o });
test("employee ledger: advance, salary due and salary paid net to zero when the advance is recovered from the salary", () => {
  const entries = [el({}), el({ id: "EL-2", kind: "salary_due", direction: "cr", amount: 30000, period: "2026-07", date: "2026-07-31" }), el({ id: "EL-3", kind: "salary_paid", amount: 25000, period: "2026-07", date: "2026-07-31", createdAt: "2026-07-31T11:00:00Z" })];
  const l = runLedger(employeeLines(entries), "dr");
  assert.deepEqual(l.lines.map((x) => x.balance), [5000, -25000, 0]);
  assert.equal(l.closing, 0);
  const s = employeeSummary(entries);
  assert.equal(s.balance, 0); assert.equal(s.advances, 5000); assert.equal(s.salaryPaid, 25000); assert.equal(s.salaryDue, 30000);
});
test("employee ledger: loans are recoverable until repaid; void rows are ignored", () => {
  const entries = [el({ kind: "loan", amount: 20000 }), el({ id: "EL-2", kind: "repayment", direction: "cr", amount: 5000 }), el({ id: "EL-3", kind: "repayment", direction: "cr", amount: 999, status: "void" })];
  const l = runLedger(employeeLines(entries), "dr");
  assert.equal(l.closing, 15000); assert.equal(sideBalance(l.closing, "dr"), "15,000.00 Dr");
  assert.equal(sideBalance(-2500, "dr"), "2,500.00 Cr");
  assert.equal(employeeSummary(entries).balance, 15000);
});
