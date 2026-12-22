/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Customer Master · Origin + touchpoints (derived, never stored).

   ONE clear answer to "where did this customer come from?":
     Walk-In · Sales · Field · Direct Billing · Imported · Manual

   • Origin = the FIRST door the person came through. It prefers the immutable
     `captureSource` stamped on create. Legacy rows with no stamp are inferred
     from their earliest real record, so old walk-ins do not read as "Manual".
   • Touchpoints = everything linked to the person today (walk-ins, leads,
     field jobs, tickets, invoices), matched by customerId, falling back to the
     normalized phone for records saved before customer-capture existed.

   Nothing here writes to the database or changes the stored provenance.
   ────────────────────────────────────────────────────────────────────────── */
import { normalizeCustomerPhone, type Customer } from "@/lib/customer-data";
import { walkInAt } from "@/lib/walkin-insights";
import { getTicketType, type Invoice, type Ticket, type WalkIn } from "@/lib/mock-data";
import type { Lead } from "@/lib/leads-data";
import type { FieldJob } from "@/lib/field-data";

export type OriginKey = "walk_in" | "sales" | "field" | "direct" | "import" | "manual";

export const ORIGIN_ORDER: OriginKey[] = ["walk_in", "sales", "field", "direct", "import", "manual"];

export const ORIGIN_META: Record<OriginKey, { label: string; hint: string; tone: string }> = {
  walk_in: { label: "Walk-In", hint: "Came to the store counter", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  sales: { label: "Sales", hint: "Came from a lead captured by Sales", tone: "bg-violet-50 text-violet-700 ring-violet-200" },
  field: { label: "Field", hint: "Pickup & Drop or On-site job created directly", tone: "bg-sky-50 text-sky-700 ring-sky-200" },
  direct: { label: "Direct Billing", hint: "Ticket or invoice created straight away", tone: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  import: { label: "Imported", hint: "Added from a file import", tone: "bg-slate-50 text-slate-600 ring-slate-200" },
  manual: { label: "Manual", hint: "Added with the Add Customer button", tone: "bg-zinc-50 text-zinc-600 ring-zinc-200" },
};

export interface CustomerTouchpoints {
  walkIns: WalkIn[];
  leads: Lead[];
  fieldJobs: FieldJob[];
  tickets: Ticket[];
  invoices: Invoice[];
}

type Channel = "walk_in" | "sales" | "field" | "direct";

interface Bucket {
  walkIns: WalkIn[];
  leads: Lead[];
  fieldJobs: FieldJob[];
  tickets: Ticket[];
  invoices: Invoice[];
}
const emptyBucket = (): Bucket => ({ walkIns: [], leads: [], fieldJobs: [], tickets: [], invoices: [] });

function ms(iso?: string | null): number {
  if (!iso) return NaN;
  const t = new Date(iso).getTime();
  return isNaN(t) ? NaN : t;
}

export interface CustomerTouchIndex {
  touchpoints: (c: Pick<Customer, "id" | "mobile" | "altMobile">) => CustomerTouchpoints;
  originOf: (c: Customer) => OriginKey;
}

export function buildCustomerTouchIndex(input: {
  walkIns: WalkIn[]; leads: Lead[]; fieldJobs: FieldJob[]; tickets: Ticket[]; invoices: Invoice[];
}): CustomerTouchIndex {
  const byId = new Map<string, Bucket>();
  const byPhone = new Map<string, Bucket>();
  const bucket = (m: Map<string, Bucket>, k: string) => {
    let b = m.get(k);
    if (!b) { b = emptyBucket(); m.set(k, b); }
    return b;
  };
  const place = <K extends keyof Bucket>(kind: K, rec: Bucket[K][number], customerId?: string, phone?: string) => {
    if (customerId) { (bucket(byId, customerId)[kind] as unknown[]).push(rec); return; }
    const p = normalizeCustomerPhone(phone || "");
    if (p) (bucket(byPhone, p)[kind] as unknown[]).push(rec);
  };
  for (const w of input.walkIns) place("walkIns", w, w.customerId, w.phone);
  for (const l of input.leads) place("leads", l, l.customerId, l.number);
  for (const j of input.fieldJobs) place("fieldJobs", j, j.customerId, j.phone);
  for (const t of input.tickets) place("tickets", t, t.customerId, t.phone);
  for (const i of input.invoices) place("invoices", i, i.customerId, i.phone);

  const touchpoints: CustomerTouchIndex["touchpoints"] = (c) => {
    const a = byId.get(c.id);
    const phones = [c.mobile, c.altMobile].map((p) => normalizeCustomerPhone(p || "")).filter(Boolean);
    const seen = new Set<string>();
    const out: CustomerTouchpoints = { walkIns: [], leads: [], fieldJobs: [], tickets: [], invoices: [] };
    const add = (b?: Bucket) => {
      if (!b) return;
      (Object.keys(out) as (keyof Bucket)[]).forEach((k) => {
        for (const r of b[k] as { id: string }[]) {
          const key = `${k}:${r.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          (out[k] as unknown[]).push(r);
        }
      });
    };
    add(a);
    for (const p of new Set(phones)) add(byPhone.get(p));
    return out;
  };

  const earliest = (t: CustomerTouchpoints): { channel: Channel; at: number } | null => {
    const cands: { channel: Channel; at: number }[] = [];
    const min = (vals: number[]) => { const v = vals.filter((n) => !isNaN(n) && n > 0); return v.length ? Math.min(...v) : NaN; };
    // A ticket with Lead Type "Walk-In" is a counter visit, same as a walk-in record.
    const walkInTickets = t.tickets.filter((x) => getTicketType(x) === "walkin");
    const otherTickets = t.tickets.filter((x) => getTicketType(x) !== "walkin");
    const w = min([...t.walkIns.map((x) => walkInAt(x)), ...walkInTickets.map((x) => ms(x.createdAt))]);
    const l = min(t.leads.map((x) => ms(x.createdAt)));
    const f = min(t.fieldJobs.map((x) => ms(x.createdAt)));
    const d = min([...otherTickets.map((x) => ms(x.createdAt)), ...t.invoices.map((x) => ms(x.createdAt))]);
    if (!isNaN(w)) cands.push({ channel: "walk_in", at: w });
    if (!isNaN(l)) cands.push({ channel: "sales", at: l });
    if (!isNaN(f)) cands.push({ channel: "field", at: f });
    if (!isNaN(d)) cands.push({ channel: "direct", at: d });
    cands.sort((a, b) => a.at - b.at);
    return cands[0] ?? null;
  };

  const originOf: CustomerTouchIndex["originOf"] = (c) => {
    const t = touchpoints(c);
    switch (c.captureSource) {
      case "walk_in": return "walk_in";
      case "field": return "field";
      case "ticket": {
        // Saved before walk-in stamping: if their first ticket was a Walk-In
        // ticket, they came to the counter.
        const first = [...t.tickets].sort((a, b) => ms(a.createdAt) - ms(b.createdAt))[0];
        return first && getTicketType(first) === "walkin" ? "walk_in" : "direct";
      }
      case "invoice":
      case "pos": return "direct";
      case "import": return "import";
      case "manual": return "manual";
      case "lead": {
        // Field jobs created without a lead used to stamp "lead". Correct that
        // one case: no lead references the person but a lead-less field job does.
        if (t.leads.length === 0 && t.fieldJobs.some((j) => !j.leadId)) return "field";
        return "sales";
      }
      default: break;
    }
    // Legacy rows with no stamp: use the marketing source, then the earliest record.
    if (c.source === "sales") return "sales";
    if (c.source === "direct_walkin") return "walk_in";
    return earliest(t)?.channel ?? "manual";
  };

  return { touchpoints, originOf };
}

/** Plain-text summary of other touchpoints, e.g. "2 walk-ins · 1 lead". */
export function touchpointSummary(t: CustomerTouchpoints): string {
  const part = (n: number, one: string, many: string) => (n > 0 ? `${n} ${n === 1 ? one : many}` : "");
  return [
    part(t.walkIns.length, "walk-in", "walk-ins"),
    part(t.leads.length, "lead", "leads"),
    part(t.fieldJobs.length, "field job", "field jobs"),
  ].filter(Boolean).join(" · ");
}

/* ─── Data check: records that are not tied to any Customer Master row ─── */

export interface UnlinkedAudit {
  /** No customerId and no customer has that phone: a real gap in the master. */
  orphan: { walkIns: number; leads: number; fieldJobs: number; tickets: number; invoices: number };
  /** No customerId, but the phone matches a customer. Shown on that customer already. */
  phoneMatched: number;
  totalOrphans: number;
}

export function auditUnlinkedRecords(
  customers: Pick<Customer, "id" | "mobile" | "altMobile">[],
  input: { walkIns: WalkIn[]; leads: Lead[]; fieldJobs: FieldJob[]; tickets: Ticket[]; invoices: Invoice[] },
): UnlinkedAudit {
  const phones = new Set<string>();
  for (const c of customers) {
    for (const p of [c.mobile, c.altMobile]) { const n = normalizeCustomerPhone(p || ""); if (n) phones.add(n); }
  }
  const orphan = { walkIns: 0, leads: 0, fieldJobs: 0, tickets: 0, invoices: 0 };
  let phoneMatched = 0;
  const check = (kind: keyof typeof orphan, customerId: string | undefined | null, phone: string | undefined) => {
    if (customerId) return;
    const n = normalizeCustomerPhone(phone || "");
    if (!n) return; // no phone and no customer: nothing to match on, not counted as a gap
    if (phones.has(n)) phoneMatched += 1; else orphan[kind] += 1;
  };
  for (const w of input.walkIns) check("walkIns", w.customerId, w.phone);
  for (const l of input.leads) check("leads", l.customerId, l.number);
  for (const j of input.fieldJobs) check("fieldJobs", j.customerId, j.phone);
  for (const t of input.tickets) check("tickets", t.customerId, t.phone);
  for (const i of input.invoices) check("invoices", i.customerId, i.phone);
  return { orphan, phoneMatched, totalOrphans: Object.values(orphan).reduce((a, b) => a + b, 0) };
}
