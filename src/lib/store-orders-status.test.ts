import assert from "node:assert/strict";
import test from "node:test";
import type { Invoice, Ticket, WalkIn } from "@/lib/mock-data";
import type { FieldJob } from "@/lib/field-data";
import { deriveStoreOrdersStatus, type StoreAssignmentInput } from "@/lib/store-orders-status";

function ticket(id: string, patch: Partial<Ticket> = {}): Ticket {
  return {
    id,
    ticketNo: `T-${id}`,
    customer: "Customer",
    phone: "9999999999",
    device: "Phone",
    model: "Model",
    issue: "Issue",
    status: "in_progress",
    priority: "normal",
    technician: "",
    createdAt: "2024-06-10T10:00:00.000Z",
    amount: 1000,
    recordType: "ticket",
    devices: [{
      id: `D-${id}`, brand: "Brand", model: "Model", imei: "", imeiType: "imei", category: "phone",
      type: "walkin", source: "", assignedBy: "", assignedTo: "", issue: "Issue", description: "",
      jobType: "service", priority: "normal", warranty: "", resolutionMinutes: 60, accessories: "", notes: "",
      estimate: 0, parts: [], qc: {}, status: "in_progress",
    }],
    ...patch,
  };
}

function invoice(id: string, patch: Partial<Invoice> = {}): Invoice {
  return {
    id,
    invoiceType: "retail",
    customer: "Customer",
    phone: "9999999999",
    status: "paid",
    createdAt: "2024-06-10T11:00:00.000Z",
    dueDate: "2024-06-10T11:00:00.000Z",
    paidAmount: 1000,
    items: [],
    subtotal: 1000,
    discount: 0,
    tax: 0,
    total: 1000,
    documentType: "invoice",
    ...patch,
  };
}

function fieldJob(id: string, patch: Partial<FieldJob> = {}): FieldJob {
  return {
    id, jobNo: `FJ-${id}`, leadId: "L-1", leadNo: "L-001", customerId: "C-1", linkedTicketId: "",
    linkedTicketDeviceId: "", linkedInvoiceId: "", leadType: "pickup", source: "Sales", customer: "Customer",
    phone: "9999999999", email: "", device: "Phone", modelId: "", category: "", issue: "Issue", branch: "Store",
    salesPersonId: "S-1", salesPersonName: "Agent", fieldManagerId: "", fieldManagerName: "", ninjaId: "",
    ninjaName: "", dropNinjaId: "", dropNinjaName: "", pickupAddress: "", pickupDate: "2024-06-09",
    pickupTime: "10:00", dropAddress: "", dropDate: "", dropTime: "", status: "assigned", notes: "",
    deliveryConfirmed: false, createdAt: "2024-06-09T10:00:00.000Z", updatedAt: "2024-06-09T10:00:00.000Z",
    ...patch,
  };
}

const range = { start: new Date("2024-06-01T00:00:00.000Z"), end: new Date("2024-06-30T23:59:59.999Z") };

test("derives assigned, received, organic and total without double-counting invoices", () => {
  const job = fieldJob("1", { linkedTicketId: "pickup-ticket" });
  const assignments: StoreAssignmentInput[] = [{
    kind: "field", id: job.id, refNo: job.jobNo, customer: job.customer, device: job.device,
    at: job.createdAt, linkedTicketId: job.linkedTicketId, job,
  }, {
    kind: "lead", id: "lead-1", refNo: "L-001", customer: "Lead Customer", device: "Laptop",
    at: "2024-06-08T09:00:00.000Z", linkedTicketId: "lead-ticket",
  }];
  const linkedTicket = ticket("pickup-ticket", {
    linkedFieldJobId: job.id,
    devices: [{ ...ticket("base").devices![0], id: "D-pickup", type: "pickup" }],
  });
  const leadTicket = ticket("lead-ticket", {
    linkedLeadId: "lead-1",
    devices: [{ ...ticket("base").devices![0], id: "D-lead", type: "walkin" }],
  });
  const directTicket = ticket("direct", {
    devices: [{ ...ticket("base").devices![0], id: "D-direct", type: "walkin" }],
  });
  const linkedInvoice = invoice("INV-1", { ticketId: linkedTicket.id });

  const rows = deriveStoreOrdersStatus({
    assignments,
    tickets: [linkedTicket, leadTicket, directTicket],
    invoices: [linkedInvoice],
    walkIns: [] as WalkIn[],
    datePreset: "custom",
    customRange: range,
  });

  const pickup = rows.find((row) => row.type === "pickup")!;
  const walkin = rows.find((row) => row.type === "walkin")!;
  assert.deepEqual(
    { assigned: pickup.assigned, received: pickup.received, organic: pickup.organic, total: pickup.total },
    { assigned: 1, received: 1, organic: 0, total: 1 },
  );
  assert.deepEqual(
    { assigned: walkin.assigned, received: walkin.received, organic: walkin.organic, total: walkin.total },
    { assigned: 1, received: 1, organic: 1, total: 2 },
  );
});

test("treats an ad-hoc field job as organic rather than Sales-assigned", () => {
  const job = fieldJob("2", { leadId: "", salesPersonId: "", linkedTicketId: "adhoc" });
  const assignments: StoreAssignmentInput[] = [{
    kind: "field", id: job.id, refNo: job.jobNo, customer: job.customer, device: job.device,
    at: job.createdAt, linkedTicketId: job.linkedTicketId, job,
  }];
  const adhocTicket = ticket("adhoc", {
    linkedFieldJobId: job.id,
    devices: [{ ...ticket("base").devices![0], id: "D-onsite", type: "onsite" }],
  });

  const onsite = deriveStoreOrdersStatus({
    assignments,
    tickets: [adhocTicket],
    invoices: [],
    walkIns: [],
    datePreset: "custom",
    customRange: range,
  }).find((row) => row.type === "onsite")!;

  assert.deepEqual(
    { assigned: onsite.assigned, received: onsite.received, organic: onsite.organic, total: onsite.total },
    { assigned: 0, received: 0, organic: 1, total: 1 },
  );
});
