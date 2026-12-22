/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Walk-In insights (shared by Reports and Lead Intelligence).

   Walk-Ins are captured at the store. They are analysed in two places:
     • Reports → Walk-Ins: store-wide volume, outcomes, peak hours, billing.
     • Lead Intelligence → Walk-In arrivals: did the customers Sales routed to
       a store actually come, and how quickly.

   Everything is derived from real records (walk-ins, tickets, invoices,
   leads). Nothing is stored as a counter.
   ────────────────────────────────────────────────────────────────────────── */
import { isProforma, type Invoice, type Ticket, type WalkIn } from "@/lib/mock-data";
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
  periodWalkIns: WalkInSummary;
}

function isStoreRoute(l: Lead): boolean {
  return (l.fulfilmentRoute || "").toUpperCase() === "STORE_VISIT";
}

export function computeWalkInArrivals(input: {
  cohort: Lead[];
  walkIns: WalkIn[];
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
  const inPeriod = walkIns.filter((w) => {
    const t = walkInAt(w);
    return t > 0 && (period.from == null || t >= period.from) && (period.to == null || t <= period.to);
  });
  return {
    routed, arrived, notArrived, ticketed,
    arrivalRate: routed.length > 0 ? arrived.length / routed.length : 0,
    medianHoursToArrive: median,
    periodWalkIns: summarizeWalkIns(inPeriod, input.now),
  };
}
