"use client";
/* Inventory usage log (table inventory_usage, migration 0146/0147).
   One row = an item (Part or Service) used / returned / replaced because of one document.
   The log is written ONLY by the database (see the migration); the app just reads it. */
import { useCallback, useEffect, useState } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

export type UsageEvent = "ticket_use" | "invoice_sale" | "customer_return" | "purchase_return" | "replacement_received";

export const USAGE_EVENT_LABEL: Record<UsageEvent, string> = {
  ticket_use: "Used on ticket",
  invoice_sale: "Billed on invoice",
  customer_return: "Customer return",
  purchase_return: "Purchase return",
  replacement_received: "Supplier replacement",
};

export type UsageRow = {
  id: string;
  branchId: string | null;
  itemId: string;
  itemName: string;
  kind: "part" | "service";
  event: UsageEvent;
  direction: "out" | "in";
  qty: number;
  uom: string;
  ticketId: string;
  invoiceId: string;
  docId: string;
  unitCodes: string[];
  usedBy: string;
  technician: string;
  restocked: boolean | null;
  note: string;
  backfilled: boolean;
  at: string;
};

const fromRow = (r: any): UsageRow => ({
  id: r.id,
  branchId: r.branch_id ?? null,
  itemId: r.item_id,
  itemName: r.item_name ?? "",
  kind: r.item_kind === "service" ? "service" : "part",
  event: r.event,
  direction: r.direction === "in" ? "in" : "out",
  qty: Number(r.qty ?? 0),
  uom: r.uom ?? "",
  ticketId: r.ticket_id ?? "",
  invoiceId: r.invoice_id ?? "",
  docId: r.doc_id ?? "",
  unitCodes: r.unit_codes ?? [],
  usedBy: r.used_by_name ?? "",
  technician: r.technician ?? "",
  restocked: r.restocked ?? null,
  note: r.note ?? "",
  backfilled: !!r.backfilled,
  at: r.occurred_at,
});

/** The document that caused a row, as a label + link. */
export function usageReference(r: UsageRow): { label: string; href: string } | null {
  if (r.ticketId && (r.event === "ticket_use" || !r.invoiceId)) return { label: r.ticketId, href: `/tickets/${encodeURIComponent(r.ticketId)}` };
  if (r.invoiceId) return { label: r.invoiceId, href: `/invoice/${encodeURIComponent(r.invoiceId)}` };
  if (r.docId) return { label: r.docId, href: `/inventory/docs/${encodeURIComponent(r.docId)}` };
  return null;
}

/** Everything the signed-in user may see (RLS decides: own store, or all stores with multi-store access). */
export function useInventoryUsage() {
  const [rows, setRows] = useState<UsageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) { setRows([]); setLoading(false); return; }
    setLoading(true);
    const PAGE = 1000;
    const all: UsageRow[] = [];
    for (let from = 0; from < 50000; from += PAGE) {
      const { data, error: err } = await supabase.from("inventory_usage").select("*").order("occurred_at", { ascending: false }).range(from, from + PAGE - 1);
      if (err) { setError(err.message); break; }
      all.push(...(data ?? []).map(fromRow));
      if (!data || data.length < PAGE) break;
    }
    setRows(all);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { rows, loading, error, reload: load };
}

/** Per-item totals, per unit of measure. Used = ticket + invoice; Net used = Used − customer returns. */
export type UsageSummary = {
  itemId: string; itemName: string; kind: "part" | "service"; uom: string;
  used: number; customerReturned: number; netUsed: number; supplierReturned: number; replaced: number; docs: number; last: string;
};
export function summariseUsage(rows: UsageRow[]): UsageSummary[] {
  const m = new Map<string, UsageSummary & { set: Set<string> }>();
  for (const r of rows) {
    const k = `${r.itemId}|${r.uom}`;
    const s = m.get(k) ?? { itemId: r.itemId, itemName: r.itemName, kind: r.kind, uom: r.uom, used: 0, customerReturned: 0, netUsed: 0, supplierReturned: 0, replaced: 0, docs: 0, last: r.at, set: new Set<string>() };
    if (r.event === "ticket_use" || r.event === "invoice_sale") { s.used += r.qty; s.set.add(r.ticketId || r.invoiceId || r.id); }
    else if (r.event === "customer_return") s.customerReturned += r.qty;
    else if (r.event === "purchase_return") s.supplierReturned += r.qty;
    else if (r.event === "replacement_received") s.replaced += r.qty;
    s.netUsed = s.used - s.customerReturned;
    if (r.at > s.last) s.last = r.at;
    m.set(k, s);
  }
  return [...m.values()].map(({ set, ...s }) => ({ ...s, docs: set.size })).sort((a, b) => b.used - a.used || a.itemName.localeCompare(b.itemName));
}
