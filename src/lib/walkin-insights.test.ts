import assert from "node:assert/strict";
import test from "node:test";
import type { Invoice, Ticket, WalkIn } from "@/lib/mock-data";
import type { Lead } from "@/lib/leads-data";
import { computeWalkInArrivals, summarizeWalkIns, walkInBilled, walkInOutcome } from "@/lib/walkin-insights";

const walkIn = (id: string, p: Partial<WalkIn> = {}): WalkIn => ({
  id, date: "2024-06-10", time: "11:00", customer: "C", phone: "1", source: "Organic", category: "Phone",
  model: "M", reasons: [], status: "visitor", invoiceValue: 0, businessValue: 0, ...p,
} as WalkIn);
const lead = (id: string, p: Partial<Lead> = {}): Lead => ({
  id, fulfilmentRoute: "STORE_VISIT", routedAt: "2024-06-10T08:00:00.000Z", linkedWalkInId: "", linkedTicketId: "", linkedInvoiceId: "", ...p,
} as unknown as Lead);

test("outcome needs a real ticket link to count as converted", () => {
  assert.equal(walkInOutcome(walkIn("a", { status: "visitor" })), "visitor");
  assert.equal(walkInOutcome(walkIn("b", { status: "waiting", linkedTicketId: "T1" })), "converted");
  assert.equal(walkInOutcome(walkIn("c", { status: "closed" })), "lost");
});

test("summary splits direct vs sent by Sales and computes conversion", () => {
  const s = summarizeWalkIns([
    walkIn("1", { linkedLeadId: "L1", linkedTicketId: "T1" }),
    walkIn("2", { status: "enquiry" }),
    walkIn("3"),
    walkIn("4", { status: "enquiry", followUpDate: "2020-01-01", followUpStatus: "pending" }),
  ]);
  assert.deepEqual([s.total, s.fromLeads, s.direct, s.converted, s.enquiry, s.visitor, s.followUpsDue], [4, 1, 3, 1, 2, 1, 1]);
  assert.equal(s.conversionRate, 0.25);
});

test("billed counts only real invoices on converted walk-in tickets", () => {
  const tickets = [{ id: "T1" }, { id: "T2" }] as Ticket[];
  const inv = (id: string, ticketId: string, total: number, p: Partial<Invoice> = {}) =>
    ({ id, ticketId, total, status: "paid", documentType: "invoice", ...p }) as Invoice;
  const r = walkInBilled(
    [walkIn("1", { linkedTicketId: "T1" })], tickets,
    [inv("I1", "T1", 500), inv("I2", "T1", 300, { status: "cancelled" }), inv("I3", "T1", 200, { documentType: "proforma" }), inv("I4", "T2", 900)],
  );
  assert.deepEqual(r, { billed: 500, invoiced: 1 });
});

test("arrivals: arrived via walk-in or linked ticket, rate and median time", () => {
  const leads = [lead("L1"), lead("L2"), lead("L3", { linkedTicketId: "T9" }), lead("L4"), lead("L5", { fulfilmentRoute: "PICKUP_DROP" })];
  const walkIns = [
    walkIn("w1", { linkedLeadId: "L1", date: "2024-06-10", time: "10:00" }),
    walkIn("w2", { linkedLeadId: "L2", date: "2024-06-10", time: "12:00", linkedTicketId: "T2" }),
    walkIn("w3"),
  ];
  const a = computeWalkInArrivals({ cohort: leads, walkIns, period: { from: null, to: null } });
  assert.equal(a.routed.length, 4);
  assert.equal(a.arrived.length, 3);
  assert.equal(a.notArrived.length, 1);
  assert.equal(a.ticketed.length, 2);
  assert.equal(a.arrivalRate, 0.75);
  assert.equal(a.medianHoursToArrive, null); // only 2 timed samples
  assert.equal(a.periodWalkIns.total, 3);
});

test("visits merge walk-in records with Walk-In tickets, counting a converted visit once", async () => {
  const { buildWalkInVisits, summarizeVisits, visitsBilled } = await import("@/lib/walkin-insights");
  const tk = (id: string, type: string, p: Partial<Ticket> = {}) =>
    ({ id, ticketNo: `T-${id}`, customer: "C", createdAt: "2024-06-10T14:30:00", recordType: "ticket", devices: [{ id: `d${id}`, type, brand: "B", model: "M" }], ...p }) as unknown as Ticket;
  const walkIns = [walkIn("w1", { linkedTicketId: "T1" }), walkIn("w2", { status: "enquiry" })];
  const tickets = [
    tk("T1", "walkin"),                              // converted from w1: same visit, not double counted
    tk("T2", "walkin", { linkedLeadId: "L9" }),      // Walk-In ticket, sent by Sales
    tk("T3", "Walk-In"),                             // custom spelling
    tk("T4", "pickup"),                              // not a counter visit
    tk("T5", "walkin", { recordType: "warranty" }),  // warranty excluded
    tk("T6", "walkin", { linkedWalkInId: "w2" }),    // linked to a walk-in record
  ];
  const v = buildWalkInVisits(walkIns, tickets);
  assert.deepEqual(v.map((x) => x.ref).sort(), ["T-T2", "T-T3", "w1", "w2"].sort());
  const s = summarizeVisits(v);
  assert.deepEqual([s.total, s.fromTickets, s.fromLeads, s.converted, s.enquiry], [4, 2, 1, 3, 1]);
  const billed = visitsBilled(v, [
    { id: "I1", ticketId: "T1", total: 100, status: "paid", documentType: "invoice" },
    { id: "I2", ticketId: "T2", total: 200, status: "paid", documentType: "invoice" },
    { id: "I3", ticketId: "T4", total: 999, status: "paid", documentType: "invoice" },
  ] as Invoice[]);
  assert.deepEqual(billed, { billed: 300, invoiced: 2 });
  assert.equal(v.find((x) => x.ref === "T-T2")!.time, "14:30");
});
