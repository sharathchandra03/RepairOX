import test from "node:test";
import assert from "node:assert/strict";
import {
  ageing, autoAllocate, billOutstanding, billState, creditUnallocated, dueDateFor, nextBillId, paymentUnallocated, proformaPaid,
  creditNoteDue, threeWayMatch, unbilledReceipts, validateBill, validatePayment, vendorSummaries, netOwed,
  type Allocation, type SupplierBill, type SupplierPayment,
} from "./supplier-payables";
import type { InvDoc } from "./inventory-ops";

const bill = (o: Partial<SupplierBill> = {}): SupplierBill => ({ id: "SI-0001", kind: "invoice", vendorId: "", vendorName: "Acme", supplierRef: "INV-9", billDate: "2026-01-01", dueDate: "2026-01-31", poRef: "PO-0001", grnRefs: ["GRN-0001"], returnRef: "", proformaId: "", subtotal: 1000, tax: 180, total: 1180, status: "open", voidReason: "", fileUrl: "", notes: "", settleAs: "offset", createdByName: "", createdAt: "", ...o });
const pay = (o: Partial<SupplierPayment> = {}): SupplierPayment => ({ id: "SP-0001", vendorId: "", vendorName: "Acme", amount: 500, mode: "upi", account: "", accountId: "", reference: "", paidAt: "", poRef: "", proformaId: "", note: "", status: "posted", voidReason: "", createdByName: "", createdAt: "", ...o });
const al = (billId: string, amount: number, sourceId = "SP-0001", sourceType: Allocation["sourceType"] = "payment"): Allocation => ({ id: `${billId}${sourceId}${amount}`, sourceType, sourceId, billId, amount, createdAt: "" });
const grn = (id: string, total: number, o: Partial<InvDoc> = {}): InvDoc => ({ id, type: "grn", status: "posted", party: "Acme", ref: "PO-0001", lines: [{ itemId: "A", name: "a", qty: 1, unitCost: total }], data: { grandTotal: total }, createdBy: "", createdAt: "", updatedAt: "", ...o });
const po = (total: number, recv = 1): InvDoc => ({ id: "PO-0001", type: "purchase_order", status: "sent", party: "Acme", ref: "", lines: [{ itemId: "A", name: "a", qty: 1, unitCost: total, received: recv }], data: { grandTotal: total }, createdBy: "", createdAt: "", updatedAt: "" });

test("outstanding = total − payments − credit notes; partial then paid", () => {
  const b = bill();
  assert.equal(billOutstanding(b, []), 1180);
  assert.equal(billOutstanding(b, [al("SI-0001", 500)]), 680);
  assert.equal(billOutstanding(b, [al("SI-0001", 500), al("SI-0001", 180, "SCN-1", "credit_note"), al("SI-0001", 500, "SP-2")]), 0);
});

test("a proforma and a credit note are never a liability", () => {
  assert.equal(billOutstanding(bill({ kind: "proforma" }), []), 0);
  assert.equal(billOutstanding(bill({ kind: "credit_note" }), []), 0);
  assert.equal(billOutstanding(bill({ status: "void" }), []), 0);
});

test("an advance stays unallocated until applied; void payments hold nothing", () => {
  const p = pay({ amount: 1000 });
  assert.equal(paymentUnallocated(p, []), 1000);
  assert.equal(paymentUnallocated(p, [al("SI-0001", 400)]), 600);
  assert.equal(paymentUnallocated(pay({ status: "void" }), []), 0);
  assert.equal(creditUnallocated(bill({ id: "SCN-1", kind: "credit_note", total: 300 }), [al("SI-0001", 100, "SCN-1", "credit_note")]), 200);
  assert.equal(proformaPaid(bill({ id: "PF-1", kind: "proforma" }), [pay({ proformaId: "PF-1", amount: 250 }), pay({ id: "SP-2", proformaId: "PF-1", amount: 50, status: "void" })]), 250);
});

test("state: overdue the day after due date, partial, paid", () => {
  const now = new Date("2026-02-15").getTime();
  assert.equal(billState(bill(), [], now), "overdue");
  assert.equal(billState(bill({ dueDate: "2026-03-30" }), [al("SI-0001", 10)], now), "partial");
  assert.equal(billState(bill({ dueDate: "2026-03-30" }), [], now), "unpaid");
  assert.equal(billState(bill(), [al("SI-0001", 1180)], now), "paid");
  assert.equal(billState(bill({ status: "void" }), [], now), "void");
});

test("due date follows supplier terms", () => {
  assert.equal(dueDateFor("2026-01-01", "Net 30"), "2026-01-31");
  assert.equal(dueDateFor("2026-01-01", "30 days"), "2026-01-31");
  assert.equal(dueDateFor("2026-01-01", ""), "2026-01-01");
});

test("ageing buckets", () => {
  const now = new Date("2026-04-01").getTime();
  const a = ageing([bill({ id: "a", dueDate: "2026-05-01", total: 10 }), bill({ id: "b", dueDate: "2026-03-20", total: 20 }), bill({ id: "c", dueDate: "2026-02-10", total: 30 }), bill({ id: "d", dueDate: "2025-12-01", total: 40 })], [], now);
  assert.deepEqual(a, { current: 10, d1_30: 20, d31_60: 30, d61_90: 0, d90: 40 });
});

test("auto-allocate pays the oldest invoice first and never over-pays", () => {
  const bills = [bill({ id: "new", dueDate: "2026-03-01", total: 500 }), bill({ id: "old", dueDate: "2026-01-01", total: 300 })];
  assert.deepEqual(autoAllocate(400, bills, []), [{ billId: "old", amount: 300 }, { billId: "new", amount: 100 }]);
  assert.deepEqual(autoAllocate(5000, bills, []), [{ billId: "old", amount: 300 }, { billId: "new", amount: 500 }]);
});

test("received-but-not-invoiced goods are tracked; an invoice covers them", () => {
  const docs = [grn("GRN-0001", 1000), grn("GRN-0002", 500, { data: { grandTotal: 500, paidAmount: 200 } })];
  assert.equal(unbilledReceipts(docs, []).length, 2);
  assert.deepEqual(unbilledReceipts(docs, [bill({ grnRefs: ["GRN-0001"] })]).map((d) => d.id), ["GRN-0002"]);
  const s = vendorSummaries([], [], [], docs)[0];
  assert.equal(s.unbilled, 1000 + 300);   // 500 less ₹200 already paid under the old GRN payment
});

test("vendor summary: advances and credit notes reduce what is owed", () => {
  const bills = [bill({ total: 1000 }), bill({ id: "SCN-1", kind: "credit_note", supplierRef: "", total: 100 })];
  const s = vendorSummaries(bills, [pay({ amount: 300 })], [], [])[0];
  assert.deepEqual([s.outstanding, s.advances, s.credits, netOwed(s)], [1000, 300, 100, 600]);
});

test("three-way match flags what does not agree", () => {
  const ok = threeWayMatch(po(1180), [grn("GRN-0001", 1180)], { total: 1180, grnRefs: ["GRN-0001"], poRef: "PO-0001" });
  assert.equal(ok.ok, true);
  const over = threeWayMatch(po(1180), [grn("GRN-0001", 1180)], { total: 1500, grnRefs: ["GRN-0001"], poRef: "PO-0001" });
  assert.ok(over.flags.some((f) => f.level === "bad" && /MORE than the goods received/.test(f.text)));
  assert.ok(over.flags.some((f) => /MORE than the purchase order/.test(f.text)));
  const none = threeWayMatch(po(1180), [], { total: 1180, grnRefs: [], poRef: "PO-0001" });
  assert.ok(none.flags.some((f) => /No goods received/.test(f.text)));
  const part = threeWayMatch(po(2000, 0), [grn("GRN-0001", 1000)], { total: 1000, grnRefs: ["GRN-0001"], poRef: "PO-0001" });
  assert.ok(part.flags.some((f) => /not arrived/.test(f.text)));
});

test("validation: duplicate supplier invoice number, over-allocation", () => {
  const d = { kind: "invoice" as const, vendorName: "Acme", supplierRef: "inv-9", billDate: "2026-01-01", dueDate: "2026-01-31", subtotal: "1", tax: "0", total: "1" };
  assert.ok(validateBill(d, [bill()]).ref);
  assert.deepEqual(validateBill({ ...d, supplierRef: "NEW-1" }, [bill()]), {});
  assert.ok(validateBill({ ...d, total: "0", supplierRef: "X" }, []).total);
  assert.ok(validatePayment(100, [{ billId: "SI-0001", amount: 200 }], [bill()], []).alloc);
  assert.ok(validatePayment(2000, [{ billId: "SI-0001", amount: 1500 }], [bill()], []).alloc);
  assert.deepEqual(validatePayment(1180, [{ billId: "SI-0001", amount: 1180 }], [bill()], []), {});
});

test("numbering per document type", () => {
  assert.equal(nextBillId("invoice", [{ id: "SI-0004" }, { id: "PF-0009" }]), "SI-0005");
  assert.equal(nextBillId("proforma", [{ id: "SI-0004" }]), "PF-0001");
});

test("credit note from a purchase return is booked once, never twice", () => {
  const ret: InvDoc = { id: "RMA-0001", type: "vendor_return", status: "settlement_pending", party: "Acme", ref: "", data: { v2: true }, createdBy: "", createdAt: "", updatedAt: "",
    lines: [
      { itemId: "A", name: "a", qty: 1, settlement: { resolution: "credit_note", amount: 300, received: false, at: "", by: "" } },
      { itemId: "B", name: "b", qty: 1, settlement: { resolution: "credit_note", amount: 200, received: true, at: "", by: "" } },
      { itemId: "C", name: "c", qty: 1, settlement: { resolution: "refund", amount: 999, received: false, at: "", by: "" } },
    ] };
  assert.equal(creditNoteDue(ret, []), 500);
  const booked = bill({ id: "SCN-0001", kind: "credit_note", returnRef: "RMA-0001", total: 500 });
  assert.equal(creditNoteDue(ret, [booked]), 0);
  assert.equal(creditNoteDue(ret, [{ ...booked, status: "void" }]), 500);
  assert.equal(creditNoteDue(ret, [{ ...booked, total: 300 }]), 200);   // a later settlement adds only the difference
});
