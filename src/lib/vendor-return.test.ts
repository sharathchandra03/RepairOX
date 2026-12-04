import test from "node:test";
import assert from "node:assert/strict";
import {
  availableActions, batchCandidates, canCompleteReturn, deriveReturnStatus, emptyDraft, mapLegacyReason, matchesPurchaseRefs,
  returnTotals, secondaryOptions, unitCandidates, unitToLine, validateStep,
} from "./vendor-return";
import type { DocLine, InvDoc, Serial } from "./inventory-ops";
import type { InventoryItem } from "./inventory-data";

const item = (o: Partial<InventoryItem> = {}): InventoryItem => ({ id: "IPH-1", name: "iPhone screen", category: "Display", store: "Main", currentStock: 5, reservedStock: 0, trackUnits: true, tax: 18, warrantyMonths: 6, ...o } as InventoryItem);
const serial = (o: Partial<Serial> = {}): Serial => ({ id: "u1", itemId: "IPH-1", serial: "", status: "in_stock", ticketId: "", vendor: "Acme", receivedDoc: "GRN-0001", notes: "", createdAt: "", unitCode: "IPH-1-U0001", ...o });
const grn = (o: Partial<InvDoc> = {}): InvDoc => ({ id: "GRN-0001", type: "grn", status: "posted", party: "Acme", ref: "PO-0001", lines: [{ itemId: "IPH-1", name: "x", qty: 5, unitCost: 100, taxPct: 12 }], data: {}, createdBy: "", createdAt: "2026-01-10T00:00:00Z", updatedAt: "", ...o });
const ret = (o: Partial<InvDoc> = {}): InvDoc => ({ id: "RMA-0002", type: "vendor_return", status: "pending_approval", party: "Acme", ref: "", lines: [{ itemId: "IPH-1", name: "x", qty: 1, unit: { unitId: "u1", unitCode: "IPH-1-U0001" } }], data: { v2: true }, createdBy: "", createdAt: "", updatedAt: "", ...o });

test("a vendor's unit is eligible and carries the ORIGINAL purchase cost + tax", () => {
  const [c] = unitCandidates({ vendorName: "Acme", items: [item()], serials: [serial()], docs: [grn()] });
  assert.equal(c.eligible, true);
  assert.equal(c.purchase.cost, 100);
  assert.equal(c.purchase.taxPct, 12);
  assert.equal(c.purchase.poRef, "PO-0001");
  const line = unitToLine(c, "Defective Item");
  assert.equal(line.unitCost, 100);
  assert.equal(line.unit?.purchaseRef, "GRN-0001");
});

test("a unit bought from vendor A is never offered for vendor B", () => {
  assert.equal(unitCandidates({ vendorName: "Other", items: [item()], serials: [serial()], docs: [grn()] }).length, 0);
});

test("sold, reserved, at-vendor and other-return units are ineligible with a reason", () => {
  const mk = (status: Serial["status"]) => unitCandidates({ vendorName: "Acme", items: [item()], serials: [serial({ status })], docs: [grn()] })[0];
  for (const s of ["sold", "installed", "rma", "return_reserved", "returned", "scrapped"] as const) {
    assert.equal(mk(s).eligible, false, s);
    assert.ok(mk(s).reason);
  }
  const claimed = unitCandidates({ vendorName: "Acme", items: [item()], serials: [serial()], docs: [grn(), ret()] })[0];
  assert.equal(claimed.eligible, false);
  assert.match(claimed.reason ?? "", /RMA-0002/);
  const own = unitCandidates({ vendorName: "Acme", items: [item()], serials: [serial()], docs: [grn(), ret()], excludeDocId: "RMA-0002" })[0];
  assert.equal(own.eligible, true);
  const draft = unitCandidates({ vendorName: "Acme", items: [item()], serials: [serial()], docs: [grn(), ret({ status: "draft" })] })[0];
  assert.equal(draft.eligible, true);
  assert.ok(draft.warning);
});

test("quantity items: limited by what the vendor delivered and by sellable stock", () => {
  const it = item({ trackUnits: false, currentStock: 3 });
  const [b] = batchCandidates({ vendorName: "Acme", items: [it], serials: [], docs: [grn()] }, (i) => i.currentStock - i.reservedStock);
  assert.equal(b.maxQty, 3);
  const used = ret({ status: "return_pending", lines: [{ itemId: "IPH-1", name: "x", qty: 2, purchaseRef: "GRN-0001" }] });
  const [b2] = batchCandidates({ vendorName: "Acme", items: [item({ trackUnits: false, currentStock: 9 })], serials: [], docs: [grn(), used] }, (i) => i.currentStock);
  assert.equal(b2.maxQty, 3);
});

test("purchase reference filter matches GRN or its PO; empty means all", () => {
  const p = { ref: "GRN-0001", poRef: "PO-0001", date: "", taxPct: 0 };
  assert.equal(matchesPurchaseRefs(p, []), true);
  assert.equal(matchesPurchaseRefs(p, ["PO-0001"]), true);
  assert.equal(matchesPurchaseRefs(p, ["GRN-0009"]), false);
});

test("totals use the original cost and per-line GST", () => {
  const lines: DocLine[] = [
    { itemId: "A", name: "a", qty: 1, unitCost: 100, taxPct: 18, unit: { unitId: "1", unitCode: "A-U1" } },
    { itemId: "A", name: "a", qty: 1, unitCost: 150, taxPct: 18, unit: { unitId: "2", unitCode: "A-U2" } },
    { itemId: "B", name: "b", qty: 3, unitCost: 10, taxPct: 0 },
  ];
  const t = returnTotals(lines);
  assert.deepEqual([t.skus, t.items, t.qty, t.value, t.tax, t.total], [2, 3, 5, 280, 45, 325]);
});

test("derived status follows item outcomes (mirrors vr_derive_status)", () => {
  const s = (...o: string[]) => deriveReturnStatus(o.map((outcome) => ({ outcome })));
  assert.equal(s("pending_inspection", "accepted"), "vendor_received");
  assert.equal(s("accepted", "accepted", "accepted", "rejected", "pending_inspection"), "vendor_received");
  assert.equal(s("accepted", "accepted", "accepted", "rejected"), "partially_accepted");
  assert.equal(s("rejected", "rejected_received"), "vendor_rejected");
  assert.equal(s("credit_note_pending", "refund_received"), "settlement_pending");
  assert.equal(canCompleteReturn([{ outcome: "refund_received" }, { outcome: "rejected_received" }]), true);
  assert.equal(canCompleteReturn([{ outcome: "refund_received" }, { outcome: "rejected" }]), false);
});

test("actions offered match the state", () => {
  const a = (status: string, outcomes: string[] = []) => availableActions({ status, lines: outcomes.map((outcome) => ({ itemId: "x", name: "x", qty: 1, outcome })) }).map((x) => x.action);
  assert.deepEqual(a("draft"), ["submit", "cancel"]);
  assert.deepEqual(a("return_pending"), ["dispatch", "cancel"]);
  assert.ok(!a("sent", ["pending_inspection"]).includes("cancel"));
  assert.deepEqual(a("partially_accepted", ["accepted", "rejected"]), ["settle", "receive_back"]);
  assert.ok(a("settlement_pending", ["refund_received"]).includes("complete"));
  assert.deepEqual(a("completed"), []);
});

test("wizard validation gates each step", () => {
  const d = emptyDraft();
  assert.ok(validateStep(0, d).vendor);
  d.vendorName = "Acme";
  assert.deepEqual(validateStep(0, d), {});
  assert.ok(validateStep(1, d).primaryReason);
  d.primaryReason = "defective";
  assert.ok(validateStep(1, d).secondaryReason);
  d.secondaryReason = "Not working";
  assert.ok(validateStep(1, d).defectDescription);
  d.defectDescription = "No display";
  assert.deepEqual(validateStep(1, d), {});
  assert.ok(validateStep(2, d).lines);
  assert.ok(validateStep(3, d).resolution && validateStep(3, d).dispatchMethod);
  d.primaryReason = "other"; d.secondaryReason = "";
  assert.ok(validateStep(1, d).description);
  assert.equal(secondaryOptions("other").length, 0);
});

test("legacy reasons map onto the new categories", () => {
  assert.equal(mapLegacyReason("Dead on arrival"), "defective");
  assert.equal(mapLegacyReason("Excess / not needed"), "excess_stock");
  assert.equal(mapLegacyReason("something odd"), "other");
});
