/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Walk-In insights (shared by Reports and Lead Intelligence).

   Walk-Ins are captured at the store. They are analysed in two places:
     • Reports → Walk-Ins: store-wide volume, outcomes, peak hours, billing.
     • Lead Intelligence → Walk-In arrivals: did the customers Sales routed to
       a store actually come, and how quickly.

   Everything is derived from real records (walk-ins, tickets, invoices,
   leads). Nothing is stored as a counter.
   ────────────────────────────────────────────────────────────────────────── */
import { getRecordType, getTicketType, getTicketDevices, isProforma, type Invoice, type Ticket, type WalkIn } from "@/lib/mock-data";
import type { Lead } from "@/lib/leads-data";

export type WalkInOutcome = "converted" | "enquiry" | "visitor" | "in_progress" | "lost";

export const WALKIN_OUTCOME_LABEL: Record<WalkInOutcome, string> = {
  converted: "Converted to Ticket",
  enquiry: "Enquiry",
  visitor: "Visitor only",
  in_progress: "In progress",
  lost: "Lost / closed",
};

/** A walk-in is "converted" only with a real ticket link or a converted status. */
export function walkInOutcome(w: WalkIn): WalkInOutcome {
  if (w.linkedTicketId || w.ticketId || w.status === "converted_ticket" || w.status === "converted_invoice") return "converted";
  switch (w.status) {
    case "enquiry": return "enquiry";
    case "visitor": return "visitor";
    case "lost":
    case "closed": return "lost";
    default: return "in_progress";
  }
}

/** Instant (ms) the walk-in happened. `date` is YYYY-MM-DD, `time` is HH:mm. */
export function walkInAt(w: Pick<WalkIn, "date" | "time" | "createdAt">): number {
  if (w.date) {
    const t = new Date(`${w.date.slice(0, 10)}T${(w.time || "00:00").slice(0, 5)}:00`).getTime();
    if (!isNaN(t)) return t;
  }
  const c = w.createdAt ? new Date(w.createdAt).getTime() : NaN;
  return isNaN(c) ? 0 : c;
}

/** True when Sales sent this customer (the walk-in carries the lead link). */
export function isFromLead(w: Pick<WalkIn, "linkedLeadId">): boolean {
  return !!w.linkedLeadId;
}

/* ─── Walk-in visits: walk-in records + tickets with Lead Type "Walk-In" ───
   With the Walk-In screen hidden, staff log counter customers straight on a
   ticket with Lead Type = Walk-In. Both are counter visits. A ticket that was
   CONVERTED from a walk-in record is the same visit and is counted once (as
   the walk-in record). Warranty records are excluded. */

export interface WalkInVisit {
  key: string;
  kind: "walkin" | "ticket";
  /** WK-001 for a walk-in record, the ticket number for a Walk-In ticket. */
  ref: string;
  at: number;
  date: string;
  time: string;
  customer: string;
  device: string;
  category: string;
  source: string;
  branchId?: string | null;
  fromLead: boolean;
  outcome: WalkInOutcome;
  salesPersonName: string;
  /** Ticket that carries the billing (linked ticket, or the ticket itself). */
  ticketId: string;
  followUpDue: boolean;
  statusLabel: string;
}

function pad(n: number) { return String(n).padStart(2, "0"); }

export function walkInTicketVisits(tickets: Ticket[], walkIns: WalkIn[]): Ticket[] {
  const fromWalkIn = new Set<string>();
  for (const w of walkIns) { const id = w.linkedTicketId || w.ticketId; if (id) fromWalkIn.add(id); }
  return tickets.filter((t) =>
    getRecordType(t) !== "warranty"
    && getTicketType(t) === "walkin"
    && !t.linkedWalkInId
    && !fromWalkIn.has(t.id),
  );
}

export function buildWalkInVisits(walkIns: WalkIn[], tickets: Ticket[], statusLabelOf?: (w: WalkIn) => string, now: number = Date.now()): WalkInVisit[] {
  const out: WalkInVisit[] = walkIns.map((w) => {
    const outcome = walkInOutcome(w);
    let followUpDue = false;
    if (w.followUpDate && w.followUpStatus !== "done" && outcome !== "converted") {
      const due = new Date(`${w.followUpDate}T${(w.followUpTime || "09:00").slice(0, 5)}:00`).getTime();
      followUpDue = !isNaN(due) && due <= now;
    }
    return {
      key: `w:${w.id}`, kind: "walkin", ref: w.walkInNumber || w.id, at: walkInAt(w),
      date: w.date || "", time: w.time || "", customer: w.customer || "",
      device: w.model || "", category: w.category || "", source: w.source || "",
      branchId: w.branchId, fromLead: isFromLead(w), outcome,
      salesPersonName: w.salesPersonName || "", ticketId: w.linkedTicketId || w.ticketId || "",
      followUpDue, statusLabel: statusLabelOf ? statusLabelOf(w) : w.status,
    };
  });
  for (const t of walkInTicketVisits(tickets, walkIns)) {
    const at = new Date(t.createdAt).getTime();
    const d = isNaN(at) ? null : new Date(at);
    const dev = getTicketDevices(t)[0];
    const estimate = getRecordType(t) === "estimate";
    out.push({
      key: `t:${t.id}`, kind: "ticket", ref: t.ticketNo || t.id, at: isNaN(at) ? 0 : at,
      date: d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "",
      time: d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : "",
      customer: t.customer || "",
      device: [dev?.brand || t.device, dev?.model || t.model].filter(Boolean).join(" "),
      category: dev?.category || t.device || "", source: t.source || dev?.source || "",
      branchId: t.branchId, fromLead: !!t.linkedLeadId,
      outcome: estimate ? "enquiry" : "converted",
      salesPersonName: "", ticketId: estimate ? "" : t.id, followUpDue: false,
      statusLabel: estimate ? "Estimate (Walk-In ticket)" : "Walk-In ticket",
    });
  }
  return out;
}

export function summarizeVisits(visits: WalkInVisit[]): WalkInSummary & { fromTickets: number } {
  const s = {
    total: visits.length, fromLeads: 0, direct: 0, converted: 0, enquiry: 0, visitor: 0,
    inProgress: 0, lost: 0, conversionRate: 0, followUpsDue: 0, fromTickets: 0,
  };
  for (const v of visits) {
    if (v.fromLead) s.fromLeads += 1; else s.direct += 1;
    if (v.kind === "ticket") s.fromTickets += 1;
    if (v.outcome === "converted") s.converted += 1;
    else if (v.outcome === "enquiry") s.enquiry += 1;
    else if (v.outcome === "visitor") s.visitor += 1;
    else if (v.outcome === "lost") s.lost += 1;
    else s.inProgress += 1;
    if (v.followUpDue) s.followUpsDue += 1;
  }
  s.conversionRate = s.total > 0 ? s.converted / s.total : 0;
  return s;
}

/** Billed on the tickets behind these visits (finalized, non-proforma invoices). */
export function visitsBilled(visits: WalkInVisit[], invoices: Invoice[]): { billed: number; invoiced: number } {
  const ids = new Set(visits.map((v) => v.ticketId).filter(Boolean));
  let billed = 0, invoiced = 0;
  for (const inv of invoices) {
    if (!inv.ticketId || !ids.has(inv.ticketId)) continue;
    if (isProforma(inv) || inv.status === "cancelled" || inv.status === "draft") continue;
    billed += Number(inv.total || 0);
    invoiced += 1;
  }
  return { billed, invoiced };
}

export interface WalkInSummary {
  total: number;
  fromLeads: number;
  direct: number;
  converted: number;
  enquiry: number;
  visitor: number;
  inProgress: number;
  lost: number;
  /** converted ÷ total, 0..1 */
  conversionRate: number;
  followUpsDue: number;
}

export function summarizeWalkIns(walkIns: WalkIn[], now: number = Date.now()): WalkInSummary {
  const s: WalkInSummary = {
    total: walkIns.length, fromLeads: 0, direct: 0, converted: 0, enquiry: 0, visitor: 0,
    inProgress: 0, lost: 0, conversionRate: 0, followUpsDue: 0,
  };
  for (const w of walkIns) {
    if (isFromLead(w)) s.fromLeads += 1; else s.direct += 1;
    const o = walkInOutcome(w);
    if (o === "converted") s.converted += 1;
    else if (o === "enquiry") s.enquiry += 1;
    else if (o === "visitor") s.visitor += 1;
    else if (o === "lost") s.lost += 1;
    else s.inProgress += 1;
    if (w.followUpDate && w.followUpStatus !== "done" && walkInOutcome(w) !== "converted") {
      const due = new Date(`${w.followUpDate}T${(w.followUpTime || "09:00").slice(0, 5)}:00`).getTime();
      if (!isNaN(due) && due <= now) s.followUpsDue += 1;
    }
  }
  s.conversionRate = s.total > 0 ? s.converted / s.total : 0;
  return s;
}

/**
 * Billed amount from the walk-ins that became tickets: real, non-proforma,
 * non-draft, non-cancelled invoices on the linked ticket. Not a typed field.
 */
export function walkInBilled(walkIns: WalkIn[], tickets: Ticket[], invoices: Invoice[]): { billed: number; invoiced: number } {
  const ticketIds = new Set<string>();
  const known = new Set(tickets.map((t) => t.id));
  for (const w of walkIns) {
    const id = w.linkedTicketId || w.ticketId;
    if (id && known.has(id)) ticketIds.add(id);
  }
  let billed = 0;
  let invoiced = 0;
  for (const inv of invoices) {
    if (!inv.ticketId || !ticketIds.has(inv.ticketId)) continue;
    if (isProforma(inv) || inv.status === "cancelled" || inv.status === "draft") continue;
    billed += Number(inv.total || 0);
    invoiced += 1;
  }
  return { billed, invoiced };
}

/** Hour-of-day label, e.g. "2 PM". */
export function hourLabel(h: number): string {
  const suffix = h >= 12 ? "PM" : "AM";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh} ${suffix}`;
}

export function walkInHour(w: Pick<WalkIn, "time">): number | null {
  const m = /^(\d{1,2}):/.exec(w.time || "");
  if (!m) return null;
  const h = Number(m[1]);
  return h >= 0 && h <= 23 ? h : null;
}

/* ─── Lead Intelligence: did the customers Sales routed to a store come? ─── */

export interface WalkInArrivals {
  /** Leads in the cohort routed to a store (Store / Walk-In route). */
  routed: Lead[];
  arrived: Lead[];
  notArrived: Lead[];
  /** Arrived leads that reached a real Ticket. */
  ticketed: Lead[];
  /** arrived ÷ routed, 0..1 */
  arrivalRate: number;
  /** Median hours from routing to the walk-in, null when fewer than 3 samples. */
  medianHoursToArrive: number | null;
  /** Store-wide walk-ins in the selected period (not limited to the cohort). */
  periodWalkIns: WalkInSummary & { fromTickets: number };
}

function isStoreRoute(l: Lead): boolean {
  return (l.fulfilmentRoute || "").toUpperCase() === "STORE_VISIT";
}

export function computeWalkInArrivals(input: {
  cohort: Lead[];
  walkIns: WalkIn[];
  /** Optional: counts Walk-In tickets in the store-wide line. */
  tickets?: Ticket[];
  period: { from: number | null; to: number | null };
  now?: number;
}): WalkInArrivals {
  const { cohort, walkIns, period } = input;
  const byLead = new Map<string, WalkIn>();
  for (const w of walkIns) {
    if (!w.linkedLeadId) continue;
    const prev = byLead.get(w.linkedLeadId);
    if (!prev || walkInAt(w) < walkInAt(prev)) byLead.set(w.linkedLeadId, w);
  }
  const routed = cohort.filter(isStoreRoute);
  const arrived: Lead[] = [];
  const notArrived: Lead[] = [];
  const ticketed: Lead[] = [];
  const hours: number[] = [];
  for (const l of routed) {
    const w = byLead.get(l.id);
    const came = !!(w || l.linkedWalkInId || l.linkedTicketId || l.linkedInvoiceId);
    if (!came) { notArrived.push(l); continue; }
    arrived.push(l);
    if (l.linkedTicketId || (w && walkInOutcome(w) === "converted")) ticketed.push(l);
    const routedAt = l.routedAt ? new Date(l.routedAt).getTime() : NaN;
    if (w && !isNaN(routedAt)) {
      const diff = walkInAt(w) - routedAt;
      if (diff >= 0) hours.push(diff / 3_600_000);
    }
  }
  hours.sort((a, b) => a - b);
  const median = hours.length >= 3
    ? (hours.length % 2 ? hours[(hours.length - 1) / 2] : (hours[hours.length / 2 - 1] + hours[hours.length / 2]) / 2)
    : null;
  const inPeriod = buildWalkInVisits(walkIns, input.tickets ?? [], undefined, input.now).filter((v) =>
    v.at > 0 && (period.from == null || v.at >= period.from) && (period.to == null || v.at <= period.to));
  return {
    routed, arrived, notArrived, ticketed,
    arrivalRate: routed.length > 0 ? arrived.length / routed.length : 0,
    medianHoursToArrive: median,
    periodWalkIns: summarizeVisits(inPeriod),
  };
}
