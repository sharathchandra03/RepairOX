import {
  getInvoiceDevices,
  getRecordType,
  getTicketDevices,
  isProforma,
  type Invoice,
  type Ticket,
  type WalkIn,
} from "@/lib/mock-data";
import { isInDashboardDateRange, type DashboardDatePreset } from "@/lib/date-filter";
import type { FieldJob } from "@/lib/field-data";
import type { Lead } from "@/lib/leads-data";

export type StoreOrderType = "pickup" | "onsite" | "walkin";
export type StoreOrderMetric = "assigned" | "received" | "organic" | "total";

export interface StoreAssignmentInput {
  kind: "lead" | "field";
  id: string;
  refNo: string;
  customer: string;
  device: string;
  at: string;
  linkedTicketId: string;
  lead?: Lead;
  job?: FieldJob;
}

export interface StoreOrderDetail {
  key: string;
  type: StoreOrderType;
  source: "assignment" | "ticket" | "invoice";
  reference: string;
  operationalReference: string;
  customer: string;
  device: string;
  at: string;
  amount: number;
}

export interface StoreOrderStatusRow {
  type: StoreOrderType;
  assigned: number;
  received: number;
  organic: number;
  total: number;
  details: Record<StoreOrderMetric, StoreOrderDetail[]>;
}

export interface StoreOrdersStatusInput {
  assignments: StoreAssignmentInput[];
  tickets: Ticket[];
  invoices: Invoice[];
  walkIns: WalkIn[];
  datePreset: DashboardDatePreset;
  customRange?: { start: Date | null; end: Date | null };
}

type Assignment = StoreAssignmentInput & { key: string; type: StoreOrderType };

function fieldOrderType(job?: FieldJob): StoreOrderType | null {
  if (!job) return null;
  if (job.leadType === "onsite") return "onsite";
  if (job.leadType === "pickup") return "pickup";
  return null;
}

/** Only Sales-routed Field work belongs in Assigned. Ad-hoc Field work is organic. */
function assignmentType(item: StoreAssignmentInput): StoreOrderType | null {
  if (item.kind === "lead") return "walkin";
  const type = fieldOrderType(item.job);
  if (!type) return null;
  return item.job?.leadId || item.job?.salesPersonId ? type : null;
}

export function ticketOrderType(ticket: Ticket): StoreOrderType {
  for (const device of getTicketDevices(ticket)) {
    const type = String(device.type || "").toLowerCase();
    if (type === "pickup") return "pickup";
    if (type === "onsite" || type === "on-site") return "onsite";
    if (type === "walkin" || type === "walk-in") return "walkin";
  }
  return "walkin";
}

function invoiceDevice(invoice: Invoice): string {
  const first = getInvoiceDevices(invoice)[0];
  return [first?.brand, first?.model].filter(Boolean).join(" ") || "Service";
}

function ticketDevice(ticket: Ticket): string {
  const first = getTicketDevices(ticket)[0];
  return [first?.brand || ticket.device, first?.model || ticket.model].filter(Boolean).join(" ") || "Service";
}

function inRange(at: string, preset: DashboardDatePreset, customRange?: { start: Date | null; end: Date | null }): boolean {
  if (!at) return preset === "all";
  return isInDashboardDateRange(at, preset, customRange);
}

function newestFirst(a: StoreOrderDetail, b: StoreOrderDetail): number {
  return (b.at || "").localeCompare(a.at || "");
}

/**
 * Derive the Store Orders Status funnel from authoritative relationships.
 *
 * Assigned = Sales-routed Lead/Field assignments created in the selected range.
 * Received = those assignments that produced a real Ticket or Invoice in range.
 * Organic = real Tickets/Invoices in range with no Sales-routed assignment.
 * Total = Assigned + Organic (Received is a subset of Assigned, never added twice).
 * A Ticket and its linked Invoice count once.
 */
export function deriveStoreOrdersStatus(input: StoreOrdersStatusInput): StoreOrderStatusRow[] {
  const { assignments, tickets, invoices, walkIns, datePreset, customRange } = input;
  const validAssignments: Assignment[] = assignments.flatMap((item) => {
    const type = assignmentType(item);
    if (!type) return [];
    const assignedAt = item.kind === "field"
      ? (item.job?.assignedAt || item.job?.createdAt || item.at)
      : (item.lead?.routedAt || item.at);
    return [{ ...item, at: assignedAt, key: `${item.kind}:${item.id}`, type }];
  });

  const assignmentByKey = new Map(validAssignments.map((a) => [a.key, a]));
  const assignmentByLead = new Map<string, Assignment>();
  const assignmentByField = new Map<string, Assignment>();
  const assignmentByTicket = new Map<string, Assignment>();
  const assignmentByInvoice = new Map<string, Assignment>();
  for (const assignment of validAssignments) {
    if (assignment.kind === "lead") assignmentByLead.set(assignment.id, assignment);
    else assignmentByField.set(assignment.id, assignment);
    const ticketId = assignment.linkedTicketId || assignment.lead?.linkedTicketId || assignment.job?.linkedTicketId || "";
    const invoiceId = assignment.lead?.linkedInvoiceId || assignment.job?.linkedInvoiceId || "";
    if (ticketId) assignmentByTicket.set(ticketId, assignment);
    if (invoiceId) assignmentByInvoice.set(invoiceId, assignment);
  }

  const walkInLead = new Map(walkIns.filter((w) => w.linkedLeadId).map((w) => [w.id, w.linkedLeadId as string]));
  const ticketById = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const allFieldByInvoice = new Map<string, FieldJob>();
  for (const item of assignments) {
    if (item.kind === "field" && item.job?.linkedInvoiceId) allFieldByInvoice.set(item.job.linkedInvoiceId, item.job);
  }

  const assignmentForTicket = (ticket: Ticket): Assignment | undefined => {
    if (assignmentByTicket.has(ticket.id)) return assignmentByTicket.get(ticket.id);
    if (ticket.linkedFieldJobId && assignmentByField.has(ticket.linkedFieldJobId)) return assignmentByField.get(ticket.linkedFieldJobId);
    if (ticket.linkedLeadId && assignmentByLead.has(ticket.linkedLeadId)) return assignmentByLead.get(ticket.linkedLeadId);
    const leadId = ticket.linkedWalkInId ? walkInLead.get(ticket.linkedWalkInId) : undefined;
    return leadId ? assignmentByLead.get(leadId) : undefined;
  };

  const assignmentForInvoice = (invoice: Invoice): Assignment | undefined => {
    if (assignmentByInvoice.has(invoice.id)) return assignmentByInvoice.get(invoice.id);
    const ticketId = invoice.ticketId || invoice.sourceTicketId || "";
    if (!ticketId) return undefined;
    const ticket = ticketById.get(ticketId);
    return assignmentByTicket.get(ticketId) || (ticket ? assignmentForTicket(ticket) : undefined);
  };

  const assignedDetails = new Map<StoreOrderType, StoreOrderDetail[]>([
    ["pickup", []], ["onsite", []], ["walkin", []],
  ]);
  for (const assignment of validAssignments) {
    if (!inRange(assignment.at, datePreset, customRange)) continue;
    assignedDetails.get(assignment.type)!.push({
      key: assignment.key,
      type: assignment.type,
      source: "assignment",
      reference: assignment.refNo,
      operationalReference: "",
      customer: assignment.customer,
      device: assignment.device,
      at: assignment.at,
      amount: 0,
    });
  }

  const receivedByAssignment = new Map<string, StoreOrderDetail>();
  const organicByService = new Map<string, StoreOrderDetail>();
  const realTickets = tickets.filter((ticket) => getRecordType(ticket) === "ticket");
  const rangedTickets = realTickets.filter((ticket) => inRange(ticket.createdAt, datePreset, customRange));

  for (const ticket of rangedTickets) {
    const assignment = assignmentForTicket(ticket);
    const type = assignment?.type || ticketOrderType(ticket);
    const detail: StoreOrderDetail = {
      key: assignment?.key || `ticket:${ticket.id}`,
      type,
      source: "ticket",
      reference: assignment?.refNo || (ticket.ticketNo || ticket.id),
      operationalReference: ticket.ticketNo || ticket.id,
      customer: ticket.customer,
      device: ticketDevice(ticket),
      at: ticket.createdAt,
      amount: Number(ticket.amount || 0),
    };
    if (assignment) receivedByAssignment.set(assignment.key, detail);
    else organicByService.set(`ticket:${ticket.id}`, detail);
  }

  const rangedInvoices = invoices.filter((invoice) =>
    !isProforma(invoice) && invoice.status !== "cancelled" && inRange(invoice.createdAt, datePreset, customRange)
  );
  for (const invoice of rangedInvoices) {
    const ticketId = invoice.ticketId || invoice.sourceTicketId || "";
    const ticket = ticketId ? ticketById.get(ticketId) : undefined;
    const assignment = assignmentForInvoice(invoice);
    const directField = allFieldByInvoice.get(invoice.id);
    const type = assignment?.type || (ticket ? ticketOrderType(ticket) : fieldOrderType(directField) || "walkin");
    const detail: StoreOrderDetail = {
      key: assignment?.key || (ticketId ? `ticket:${ticketId}` : `invoice:${invoice.id}`),
      type,
      source: "invoice",
      reference: assignment?.refNo || (ticket?.ticketNo || invoice.id),
      operationalReference: invoice.id,
      customer: invoice.customer,
      device: ticket ? ticketDevice(ticket) : invoiceDevice(invoice),
      at: invoice.createdAt,
      amount: Number(invoice.total || 0),
    };
    if (assignment) {
      // One assigned customer counts once even when both Ticket and Invoice exist.
      if (!receivedByAssignment.has(assignment.key)) receivedByAssignment.set(assignment.key, detail);
    } else {
      const serviceKey = ticketId ? `ticket:${ticketId}` : `invoice:${invoice.id}`;
      // One direct service order counts once even when it later receives an Invoice.
      if (!organicByService.has(serviceKey)) organicByService.set(serviceKey, detail);
    }
  }

  const receivedDetails = new Map<StoreOrderType, StoreOrderDetail[]>([
    ["pickup", []], ["onsite", []], ["walkin", []],
  ]);
  for (const [key, detail] of receivedByAssignment) {
    if (assignmentByKey.has(key)) receivedDetails.get(detail.type)!.push(detail);
  }

  const organicDetails = new Map<StoreOrderType, StoreOrderDetail[]>([
    ["pickup", []], ["onsite", []], ["walkin", []],
  ]);
  for (const detail of organicByService.values()) organicDetails.get(detail.type)!.push(detail);

  return (["pickup", "onsite", "walkin"] as StoreOrderType[]).map((type) => {
    const assigned = assignedDetails.get(type)!.sort(newestFirst);
    const received = receivedDetails.get(type)!.sort(newestFirst);
    const organic = organicDetails.get(type)!.sort(newestFirst);
    const total = [...assigned, ...organic].sort(newestFirst);
    return {
      type,
      assigned: assigned.length,
      received: received.length,
      organic: organic.length,
      total: total.length,
      details: { assigned, received, organic, total },
    };
  });
}
