import assert from "node:assert/strict";
import test from "node:test";
import type { Customer } from "@/lib/customer-data";
import type { Invoice, Ticket, WalkIn } from "@/lib/mock-data";
import type { Lead } from "@/lib/leads-data";
import type { FieldJob } from "@/lib/field-data";
import { auditUnlinkedRecords, buildCustomerTouchIndex } from "@/lib/customer-origin";

const cust = (id: string, mobile: string, p: Partial<Customer> = {}) => ({ id, mobile, altMobile: "", fullName: id, ...p }) as Customer;
const none = { walkIns: [] as WalkIn[], leads: [] as Lead[], fieldJobs: [] as FieldJob[], tickets: [] as Ticket[], invoices: [] as Invoice[] };

test("stamped provenance wins and maps to the six origins", () => {
  const idx = buildCustomerTouchIndex(none);
  assert.equal(idx.originOf(cust("a", "9000000001", { captureSource: "walk_in" })), "walk_in");
  assert.equal(idx.originOf(cust("b", "9000000002", { captureSource: "lead" })), "sales");
  assert.equal(idx.originOf(cust("c", "9000000003", { captureSource: "ticket" })), "direct");
  assert.equal(idx.originOf(cust("d", "9000000004", { captureSource: "invoice" })), "direct");
  assert.equal(idx.originOf(cust("e", "9000000005", { captureSource: "import" })), "import");
  assert.equal(idx.originOf(cust("f", "9000000006", { captureSource: "manual" })), "manual");
});

test("legacy customer with no stamp is inferred from the earliest record, not 'Manual'", () => {
  const walkIns = [{ id: "w1", customerId: "", phone: "+91 90000 00007", date: "2024-01-05", time: "10:00" }] as unknown as WalkIn[];
  const tickets = [{ id: "t1", customerId: "", phone: "9000000007", createdAt: "2024-03-01T10:00:00.000Z" }] as unknown as Ticket[];
  const idx = buildCustomerTouchIndex({ ...none, walkIns, tickets });
  const c = cust("g", "9000000007");
  assert.equal(idx.originOf(c), "walk_in");
  const t = idx.touchpoints(c);
  assert.equal(t.walkIns.length, 1);
  assert.equal(t.tickets.length, 1);
});

test("a customer wrongly stamped 'lead' by a direct field job reads as Field", () => {
  const fieldJobs = [{ id: "j1", customerId: "h", leadId: "", phone: "", createdAt: "2024-02-01T00:00:00.000Z" }] as unknown as FieldJob[];
  const idx = buildCustomerTouchIndex({ ...none, fieldJobs });
  assert.equal(idx.originOf(cust("h", "9000000008", { captureSource: "lead" })), "field");
  const withLead = buildCustomerTouchIndex({ ...none, fieldJobs, leads: [{ id: "L1", customerId: "h", number: "", createdAt: "2024-01-01T00:00:00.000Z" }] as unknown as Lead[] });
  assert.equal(withLead.originOf(cust("h", "9000000008", { captureSource: "lead" })), "sales");
});

test("a record is never counted twice for one customer", () => {
  const walkIns = [{ id: "w9", customerId: "k", phone: "9000000009", date: "2024-01-01", time: "09:00" }] as unknown as WalkIn[];
  const t = buildCustomerTouchIndex({ ...none, walkIns }).touchpoints(cust("k", "9000000009"));
  assert.equal(t.walkIns.length, 1);
});

test("audit separates real orphans from phone-matched records", () => {
  const customers = [cust("m", "9000000010")];
  const walkIns = [
    { id: "a", customerId: "", phone: "9000000010" },
    { id: "b", customerId: "", phone: "9000000099" },
    { id: "c", customerId: "m", phone: "9000000010" },
  ] as unknown as WalkIn[];
  const r = auditUnlinkedRecords(customers, { ...none, walkIns });
  assert.deepEqual([r.phoneMatched, r.orphan.walkIns, r.totalOrphans], [1, 1, 1]);
});

test("Lead Type Walk-In on a ticket makes the customer a Walk-In origin", async () => {
  const { isWalkInLeadType } = await import("@/lib/mock-data");
  for (const v of ["walkin", "Walk-In", "walk in", "WALK_IN"]) assert.equal(isWalkInLeadType(v), true, v);
  for (const v of ["pickup", "onsite", "", undefined]) assert.equal(isWalkInLeadType(v as string), false, String(v));

  const tk = (id: string, type: string, createdAt: string) =>
    ({ id, customerId: "p", phone: "", createdAt, devices: [{ id: `d-${id}`, type }] }) as unknown as Ticket;
  // Stamped "ticket" before the fix, first ticket was a Walk-In ticket.
  const idx = buildCustomerTouchIndex({ ...none, tickets: [tk("t2", "pickup", "2024-05-01T00:00:00Z"), tk("t1", "walkin", "2024-01-01T00:00:00Z")] });
  assert.equal(idx.originOf(cust("p", "9000000011", { captureSource: "ticket" })), "walk_in");
  // A normal (non walk-in) first ticket stays Direct Billing.
  const idx2 = buildCustomerTouchIndex({ ...none, tickets: [tk("t3", "pickup", "2024-01-01T00:00:00Z")] });
  assert.equal(idx2.originOf(cust("p", "9000000011", { captureSource: "ticket" })), "direct");
  // Unstamped legacy customer whose earliest record is a custom "Walk-In" ticket.
  const idx3 = buildCustomerTouchIndex({ ...none, tickets: [tk("t4", "Walk-In", "2024-01-01T00:00:00Z")] });
  assert.equal(idx3.originOf(cust("p", "9000000011")), "walk_in");
});
