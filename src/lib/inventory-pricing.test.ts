import test from "node:test";
import assert from "node:assert/strict";
import { commissionFor, findBelowMinimum, promoActive, unitPriceFor } from "./inventory-pricing";
import type { InventoryItem } from "./inventory-data";

const item = (o: Partial<InventoryItem> = {}): InventoryItem => ({
  id: "SKU1", name: "Screen", category: "x", type: "Product", kind: "part", mode: "Both", uom: "Piece", store: "", active: true, currentStock: 5,
  defaultPrice: 1000, regularBuyingPrice: 0, wholesaleBuyingPrice: 0, regularSellingPrice: 1000, sellingPrice: 1000, mrp: 0, dealerPrice: 0, distributorPrice: 0,
  hsnCode: "", tax: 18, minStock: 0, maxStock: 0, reservedStock: 0, soldUnits: 0, purchasedUnits: 0, ...o,
});
const d = (s: string) => new Date(`${s}T12:00:00`);

test("standard price when no rules", () => assert.deepEqual(unitPriceFor(item()).basis, "standard"));
test("promo applies inside its dates, both ends included", () => {
  const it = item({ promoPrice: 800, promoStart: "2026-03-01", promoEnd: "2026-03-31" });
  assert.equal(unitPriceFor(it, { today: d("2026-03-01") }).price, 800);
  assert.equal(unitPriceFor(it, { today: d("2026-03-31") }).price, 800);
  assert.equal(unitPriceFor(it, { today: d("2026-04-01") }).price, 1000);
  assert.equal(unitPriceFor(it, { today: d("2026-02-28") }).price, 1000);
});
test("open-ended promo", () => assert.equal(promoActive(item({ promoPrice: 900 }), d("2030-01-01")), true));
test("promo never raises the price", () => assert.equal(unitPriceFor(item({ promoPrice: 1200 })).price, 1000));
test("group price, lowest of several groups", () => {
  const it = item({ groupPrices: { A: 900, B: 850, C: 1100 } });
  const r = unitPriceFor(it, { groupIds: ["A", "B", "Z"] });
  assert.equal(r.price, 850); assert.equal(r.basis, "group"); assert.equal(r.groupId, "B");
});
test("group price can be above standard (agreed rate)", () => assert.equal(unitPriceFor(item({ groupPrices: { A: 1100 } }), { groupIds: ["A"] }).price, 1100));
test("promo beats group only when lower", () => {
  const it = item({ groupPrices: { A: 900 }, promoPrice: 800 });
  assert.equal(unitPriceFor(it, { groupIds: ["A"] }).basis, "promo");
  assert.equal(unitPriceFor(item({ groupPrices: { A: 700 }, promoPrice: 800 }), { groupIds: ["A"] }).basis, "group");
});
test("service uses service charge", () => assert.equal(unitPriceFor(item({ kind: "service", type: "Service", serviceCharge: 500, sellingPrice: undefined })).price, 500));
test("commission percent and fixed", () => {
  assert.equal(commissionFor({ commissionType: "percent", commissionValue: 5 }, 2000, 2), 100);
  assert.equal(commissionFor({ commissionType: "fixed", commissionValue: 30 }, 2000, 3), 90);
  assert.equal(commissionFor({ commissionType: "none", commissionValue: 5 }, 2000, 2), 0);
});
test("below minimum, with invoice discount spread across lines", () => {
  const items = [item({ minPrice: 900 })];
  assert.equal(findBelowMinimum([{ sku: "SKU1", name: "Screen", qty: 2, total: 2000 }], items, 0).length, 0);
  assert.equal(findBelowMinimum([{ sku: "SKU1", name: "Screen", qty: 2, total: 1700 }], items, 0).length, 1);
  // 2000 line, 15% invoice discount -> 850 per unit
  const r = findBelowMinimum([{ sku: "SKU1", name: "Screen", qty: 2, total: 1000 }, { sku: "X", name: "other", qty: 1, total: 1000 }], items, 300);
  assert.equal(r.length, 1); assert.equal(r[0].netUnit, 425);
  assert.equal(findBelowMinimum([{ sku: "NONE", name: "free text", qty: 1, total: 1 }], items, 0).length, 0);
});
