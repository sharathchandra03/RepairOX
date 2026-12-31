import test from "node:test";
import assert from "node:assert/strict";
import { ALL_ACCOUNTS, buildBook, drCr, ledgerAmount, ledgerPrintHtml, periodBounds } from "./ledger-book";
import type { AccountEntry } from "./cash-bank";
import type { FinanceAccount, SupplierPayment } from "./supplier-payables";

const bank: FinanceAccount = { id: "FA-0001", name: "HDFC", kind: "bank", detail: "", openingBalance: 1000, active: true };
const cash: FinanceAccount = { id: "FA-CASH", name: "Cash in hand", kind: "cash", detail: "", openingBalance: 200, active: true, isCashInHand: true };
const e = (o: Partial<AccountEntry>): AccountEntry => ({
  id: "CB-1", accountId: "FA-0001", date: "2026-01-10", kind: "payment_in", direction: "in", amount: 500, mode: "upi", party: "Ram", refType: "", refId: "", refLabel: "INV-1", sourceKey: "",
  remarks: "", transferGroup: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-01-10T10:00:00Z", storeId: "", category: "", ...o,
});
const sp = (o: Partial<SupplierPayment>): SupplierPayment => ({
  id: "SP-1", vendorId: "", vendorName: "Acme", amount: 300, mode: "upi", account: "", accountId: "FA-0001", reference: "", paidAt: "2026-01-11T09:00:00Z", poRef: "", proformaId: "", note: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-01-11T09:00:00Z", ...o,
});

test("opening carries everything before the period; debit = received, credit = paid", () => {
  const b = buildBook({ accounts: [bank], entries: [e({ date: "2026-01-02", amount: 100 }), e({ id: "CB-2" })], payments: [sp({})], refunds: [], accountId: "FA-0001", from: "2026-01-10", to: "2026-01-31" });
  assert.equal(b.opening, 1100);
  assert.equal(b.debit, 500); assert.equal(b.credit, 300);
  assert.equal(b.closing, 1300);
  assert.deepEqual(b.days.map((d) => [d.date, d.opening, d.closing]), [["2026-01-10", 1100, 1600], ["2026-01-11", 1600, 1300]]);
});
test("void rows and rows outside the period are left out; closing = opening + debit − credit", () => {
  const b = buildBook({ accounts: [bank], entries: [e({ status: "void" }), e({ id: "CB-3", date: "2026-03-01" })], payments: [], refunds: [], accountId: "FA-0001", from: "2026-01-01", to: "2026-01-31" });
  assert.equal(b.count, 0); assert.equal(b.closing, b.opening + b.debit - b.credit);
});
test("All accounts adds every active account's opening and the unlinked rows", () => {
  const b = buildBook({ accounts: [bank, cash, { ...bank, id: "FA-2", name: "Old", active: false, openingBalance: 9999 }], entries: [e({ accountId: "", amount: 50 })], payments: [], refunds: [], accountId: ALL_ACCOUNTS, from: "2026-01-01", to: "2026-01-31" });
  assert.equal(b.opening, 1200); assert.equal(b.closing, 1250);
});
test("period bounds", () => {
  assert.deepEqual(periodBounds("custom", "2026-02-01", "2026-02-10"), { from: "2026-02-01", to: "2026-02-10" });
  assert.deepEqual(periodBounds("all", "", "", "2025-12-01", "2026-01-05").from, "2025-12-01");
});
test("formatting and print output", () => {
  assert.equal(ledgerAmount(1234567.5), "12,34,567.50");
  assert.equal(drCr(-5), "5.00 Cr");
  const b = buildBook({ accounts: [bank], entries: [e({ party: "<b>x</b>" })], payments: [], refunds: [], accountId: "FA-0001", from: "2026-01-01", to: "2026-01-31" });
  const html = ledgerPrintHtml(b, { company: "Shop", address: "", contact: "", accountLabel: "HDFC", showAccount: false, printedBy: "" });
  assert.ok(html.includes("Closing balance c/f") && html.includes("&lt;b&gt;x&lt;/b&gt;") && !html.includes("<b>x</b>"));
});
test("store ledger: only that store's rows, no opening balances; all-shops keeps everything", () => {
  const entries = [e({ id: "CB-1", storeId: "S1", amount: 500 }), e({ id: "CB-2", storeId: "S2", amount: 700 }), e({ id: "CB-3", storeId: "", amount: 90 }), e({ id: "CB-4", storeId: "S1", date: "2026-01-02", amount: 40 })];
  const args = { accounts: [bank], entries, payments: [sp({ storeId: "S2" })], refunds: [], accountId: ALL_ACCOUNTS, from: "2026-01-10", to: "2026-01-31" };
  const all = buildBook(args);
  assert.equal(all.opening, 1000 + 40); assert.equal(all.debit, 500 + 700 + 90); assert.equal(all.credit, 300);
  const s1 = buildBook({ ...args, storeIds: ["S1"] });
  assert.equal(s1.opening, 40); assert.equal(s1.debit, 500); assert.equal(s1.credit, 0); assert.equal(s1.closing, 540);
  const s2 = buildBook({ ...args, storeIds: ["S2"] });
  assert.equal(s2.opening, 0); assert.equal(s2.debit, 700); assert.equal(s2.credit, 300); assert.equal(s2.closing, 400);
  const mine = buildBook({ ...args, storeIds: ["S1", "S2"] });
  assert.equal(mine.count, s1.count + s2.count);
  assert.equal(buildBook({ ...args, storeIds: [] }).count, 0);
});
