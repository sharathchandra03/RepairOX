import test from "node:test";
import assert from "node:assert/strict";
import { overReceipts, poNeedsApproval } from "./purchase-controls";
import type { InvDoc } from "./inventory-ops";

const doc = (o: Partial<InvDoc>): InvDoc => ({ id: "X", type: "grn", status: "draft", party: "Acme", ref: "", lines: [], data: {}, createdBy: "", createdAt: "", updatedAt: "", ...o });
const po = doc({ id: "PO-1", type: "purchase_order", status: "sent", lines: [{ itemId: "A", name: "Screen", qty: 10, unitCost: 100 }], data: { grandTotal: 1180 } });

test("approval needed only above the limit; no limit = no approval", () => {
  assert.equal(poNeedsApproval(po, null), false);
  assert.equal(poNeedsApproval(po, 0), false);
  assert.equal(poNeedsApproval(po, 1180), false);
  assert.equal(poNeedsApproval(po, 1000), true);
});

test("receiving up to the ordered quantity is fine, across several GRNs", () => {
  const g1 = doc({ id: "GRN-1", ref: "PO-1", status: "posted", lines: [{ itemId: "A", name: "Screen", qty: 6 }] });
  const g2 = doc({ id: "GRN-2", ref: "PO-1", lines: [{ itemId: "A", name: "Screen", qty: 4 }] });
  assert.deepEqual(overReceipts(g2, [po, g1, g2]), []);
});

test("receiving more than ordered is flagged with the exact excess", () => {
  const g1 = doc({ id: "GRN-1", ref: "PO-1", status: "posted", lines: [{ itemId: "A", name: "Screen", qty: 6 }] });
  const g2 = doc({ id: "GRN-2", ref: "PO-1", lines: [{ itemId: "A", name: "Screen", qty: 5 }] });
  const r = overReceipts(g2, [po, g1, g2]);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].ordered, r[0].before, r[0].thisReceipt, r[0].over], [10, 6, 5, 1]);
});

test("an item not on the PO is over-received; a GRN with no PO is never checked; re-checking itself does not count twice", () => {
  const extra = doc({ id: "GRN-3", ref: "PO-1", lines: [{ itemId: "Z", name: "Other", qty: 1 }] });
  assert.equal(overReceipts(extra, [po, extra])[0].over, 1);
  assert.deepEqual(overReceipts(doc({ id: "GRN-4", ref: "", lines: [{ itemId: "A", name: "s", qty: 99 }] }), [po]), []);
  const posted = doc({ id: "GRN-5", ref: "PO-1", status: "posted", lines: [{ itemId: "A", name: "Screen", qty: 10 }] });
  assert.deepEqual(overReceipts(posted, [po, posted]), []);
});
