import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths, computeBillTotals, countOccurrences, nextRunFor, normalizePhone, occurrenceDate, parseBillInput,
} from "./automated-bills";

test("month maths clamps month ends without drifting", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(occurrenceDate("2026-01-31", 1, "month", 2), "2026-03-31");
});
test("counts weekly invoices over a year", () => {
  assert.equal(countOccurrences("2026-12-29", "2027-12-29", 1, "week"), 53);
});
test("open-ended count is null; next run is null after the end date", () => {
  assert.equal(countOccurrences("2026-01-01", null, 1, "month"), null);
  assert.equal(nextRunFor("2026-01-01", "2026-02-15", 1, "month", 2), null);
  assert.equal(nextRunFor("2026-01-01", "2026-03-15", 1, "month", 2), "2026-03-01");
});
test("discount applies before tax", () => {
  assert.deepEqual(computeBillTotals([{ name: "A", qty: 2, price: 500 }], 18, 100), { subtotal: 1000, discount: 100, tax: 162, total: 1062 });
});
test("phone gets the country code", () => {
  assert.equal(normalizePhone("98765 43210"), "919876543210");
  assert.equal(normalizePhone("+91 98765 43210"), "919876543210");
});
const base = {
  customerName: "Priya", phone: "9876543210", email: "p@x.in", items: [{ name: "AMC", qty: 1, price: 999 }],
  startDate: "2026-01-01", repeatEvery: 1, repeatUnit: "month", paymentTermsDays: 7,
  channels: { email: true, whatsapp: false, sms: false },
};
test("parseBillInput accepts a valid bill", () => assert.equal(parseBillInput(base).ok, true));
test("email channel needs an email", () => assert.equal(parseBillInput({ ...base, email: "" }).ok, false));
test("end date can't precede start", () => assert.equal(parseBillInput({ ...base, endDate: "2025-01-01" }).ok, false));
test("too many invoices is rejected", () => assert.equal(parseBillInput({ ...base, repeatUnit: "day", endDate: "2035-01-01" }).ok, false));
