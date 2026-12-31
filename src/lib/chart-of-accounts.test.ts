import test from "node:test";
import assert from "node:assert/strict";
import { buildChart, chartTotals, removeBlocker, validateHeadName, type ChartInput } from "./chart-of-accounts";

const base = (o: Partial<ChartInput> = {}): ChartInput => ({
  invoices: [], expenses: [], categories: [], accounts: [], unlinked: { balance: 0, count: 0 }, entries: [], bills: [], allocations: [], employeeEntries: [], inPeriod: () => true, ...o,
});
const exp = (o: object) => ({ id: "x", status: "active", category: "Rent", amount: 100, date: "2026-01-02", ...o }) as never;
const head = (h: ReturnType<typeof buildChart>, name: string) => h.find((x) => x.name === name)!;

test("sales exclude GST and GST is shown as a liability", () => {
  const h = buildChart(base({ invoices: [{ id: "I1", total: 118, tax: 18, paidAmount: 100, createdAt: "2026-01-02" }] }));
  assert.equal(head(h, "Sales & service revenue").amount, 100);
  assert.equal(head(h, "GST collected on sales").amount, 18);
  assert.equal(head(h, "Accounts receivable").amount, 18);
});

test("one expense head per category; cancelled and out-of-period are ignored; unknown category is grouped", () => {
  const h = buildChart(base({
    categories: [{ id: "c1", label: "Rent", createdAt: "" }],
    expenses: [exp({}), exp({ amount: 50 }), exp({ status: "cancelled", amount: 999 }), exp({ category: "Old", amount: 7 })],
  }));
  assert.equal(head(h, "Rent").amount, 150);
  assert.equal(head(h, "Uncategorised expenses").amount, 7);
  const none = buildChart(base({ categories: [{ id: "c1", label: "Rent", createdAt: "" }], expenses: [exp({})], inPeriod: () => false }));
  assert.equal(head(none, "Rent").amount, 0);
});

test("profit is income less expenses and totals add up", () => {
  const h = buildChart(base({ invoices: [{ id: "I1", total: 1000, tax: 0, paidAmount: 1000, createdAt: "d" }], categories: [{ id: "c1", label: "Rent", createdAt: "" }], expenses: [exp({ amount: 400 })] }));
  const t = chartTotals(h);
  assert.equal(t.income, 1000); assert.equal(t.expense, 400); assert.equal(t.net, 600);
  assert.equal(head(h, "Profit / loss for the period").amount, 600);
});

test("accounts become asset heads; unlinked shows only when present", () => {
  const accounts = [{ id: "FA-CASH", name: "Cash in hand", kind: "cash" as const, active: true, isCashInHand: true, balance: 500 }, { id: "FA-1", name: "HDFC", kind: "bank" as const, active: true, balance: 1500 }];
  assert.equal(chartTotals(buildChart(base({ accounts }))).cashAndBank, 2000);
  assert.equal(buildChart(base({ accounts })).some((x) => x.name === "Unlinked transactions"), false);
  assert.equal(buildChart(base({ accounts, unlinked: { balance: 10, count: 1 } })).some((x) => x.name === "Unlinked transactions"), true);
});

test("only an unused expense category head can be removed", () => {
  const h = buildChart(base({ categories: [{ id: "c1", label: "Rent", createdAt: "" }, { id: "c2", label: "Fuel", createdAt: "" }], expenses: [exp({})] }));
  assert.match(removeBlocker(head(h, "Rent"), [exp({})]), /1 expense/);
  assert.equal(removeBlocker(head(h, "Fuel"), [exp({})]), "");
  assert.match(removeBlocker(head(h, "Accounts payable"), []), /Built-in/);
});

test("head name validation", () => {
  const cats = [{ id: "c1", label: "Rent", createdAt: "" }];
  assert.ok(validateHeadName("  ", cats)); assert.ok(validateHeadName("rent", cats)); assert.equal(validateHeadName("Packaging", cats), "");
});
