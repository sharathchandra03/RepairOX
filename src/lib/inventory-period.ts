/* Period-based pieces of the Stock Summary (movement, losses, movers).
   The rest of the dashboard is a snapshot "as of now"; only these three follow the period strip. */
import type { InventoryItem, StockMovement } from "@/lib/inventory-data";
import type { InvDoc } from "@/lib/inventory-ops";
import type { ListDatePreset } from "@/lib/date-filter";
import { parseMovementDate, type MovementDay } from "@/lib/inventory-analytics";

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export type PeriodRange = { start: Date; end: Date; label: string };

const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Inclusive day range for a standard-strip preset. `earliest` is used for "All". */
export function periodRange(preset: ListDatePreset, customFrom: string, customTo: string, earliest: Date | null, now = new Date()): PeriodRange {
  const today = startOfDay(now);
  const ymd = (v: string) => { const [y, m, d] = v.split("-").map(Number); return y && m && d ? new Date(y, m - 1, d) : null; };
  let start = today, end = today, label = "Today";
  switch (preset) {
    case "yesterday": start = end = new Date(today.getTime() - DAY); label = "Yesterday"; break;
    case "thismonth": start = new Date(today.getFullYear(), today.getMonth(), 1); label = "This month"; break;
    case "lastmonth": start = new Date(today.getFullYear(), today.getMonth() - 1, 1); end = new Date(today.getFullYear(), today.getMonth(), 0); label = "Last month"; break;
    case "thisyear": start = new Date(today.getFullYear(), 0, 1); label = "This year"; break;
    case "all": start = earliest ? startOfDay(earliest) : today; label = "All time"; break;
    case "custom": {
      const f = ymd(customFrom), t = ymd(customTo);
      if (f && t) { start = f <= t ? f : t; end = f <= t ? t : f; label = `${fmt(start)} – ${fmt(end)}`; } else { start = new Date(today.getFullYear(), today.getMonth(), 1); label = "This month"; }
      break;
    }
    default: label = "Today";
  }
  return { start, end, label };
}

/** Day-by-day buckets for spans up to ~2 months, month-by-month beyond that. */
export function movementSeriesRange(movements: StockMovement[], range: PeriodRange): MovementDay[] {
  const days = Math.round((range.end.getTime() - range.start.getTime()) / DAY) + 1;
  const monthly = days > 62;
  const buckets: MovementDay[] = [];
  const keyOf = (d: Date) => (monthly ? d.getFullYear() * 12 + d.getMonth() : Math.round((startOfDay(d).getTime() - range.start.getTime()) / DAY));
  const index = new Map<number, number>();
  if (monthly) {
    for (let d = new Date(range.start.getFullYear(), range.start.getMonth(), 1); d <= range.end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      index.set(keyOf(d), buckets.length);
      buckets.push({ label: d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" }), Inward: 0, Outward: 0, Return: 0, Adjustment: 0 });
    }
  } else {
    for (let i = 0; i < days; i++) {
      const d = new Date(range.start.getTime() + i * DAY);
      index.set(i, i);
      buckets.push({ label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }), Inward: 0, Outward: 0, Return: 0, Adjustment: 0 });
    }
  }
  for (const mv of movements) {
    const d = parseMovementDate(mv.date);
    if (!d) continue;
    const day = startOfDay(d);
    if (day < range.start || day > range.end) continue;
    const idx = index.get(keyOf(d));
    if (idx === undefined) continue;
    if (mv.type === "Inward" || mv.type === "Outward" || mv.type === "Return" || mv.type === "Adjustment") buckets[idx][mv.type] += mv.items || 0;
  }
  return buckets;
}

export function earliestMovement(movements: StockMovement[]): Date | null {
  let min: Date | null = null;
  for (const mv of movements) {
    const d = parseMovementDate(mv.date);
    if (d && (!min || d < min)) min = d;
  }
  return min;
}

const inRange = (iso: string, range: PeriodRange) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t >= range.start.getTime() && t < range.end.getTime() + DAY;
};

/** Approved / posted write-offs created in the period, grouped by reason. */
export function lossesInRange(docs: InvDoc[], items: InventoryItem[], valueOf: (it: InventoryItem) => number, range: PeriodRange) {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const map = new Map<string, { reason: string; units: number; value: number; entries: number }>();
  for (const d of docs.filter((x) => x.type === "write_off" && (x.status === "approved" || x.status === "posted") && inRange(x.createdAt, range))) {
    const reason = d.party || "Other";
    const row = map.get(reason) ?? { reason, units: 0, value: 0, entries: 0 };
    row.entries++;
    const recorded = typeof d.data.unitCost === "number" ? d.data.unitCost : 0;
    for (const l of d.lines) {
      const it = itemById.get(l.itemId);
      row.units += l.qty || 0;
      row.value += (l.qty || 0) * (recorded || (it ? valueOf(it) : 0));
    }
    map.set(reason, row);
  }
  const losses = [...map.values()].sort((a, b) => b.value - a.value || b.units - a.units);
  return { losses, lossUnits: losses.reduce((n, r) => n + r.units, 0), lossValue: losses.reduce((n, r) => n + r.value, 0) };
}

type InvoiceLike = { status?: string; documentType?: string; createdAt: string; items?: { sku?: string; qty?: number; kind?: string }[] };

/** Units billed per SKU in the period (finalized, non-proforma invoices, goods only). */
export function soldInRange(invoices: InvoiceLike[], range: PeriodRange): Map<string, number> {
  const out = new Map<string, number>();
  for (const inv of invoices) {
    if (inv.status === "draft" || inv.status === "cancelled" || inv.documentType === "proforma") continue;
    if (!inRange(inv.createdAt, range)) continue;
    for (const line of inv.items ?? []) {
      if (!line.sku || line.kind === "service") continue;
      out.set(line.sku, (out.get(line.sku) ?? 0) + (line.qty || 0));
    }
  }
  return out;
}

/** Fast = most units sold in the period. Slow = in stock but nothing sold, biggest tied-up value first. */
export function moversInRange(items: InventoryItem[], sold: Map<string, number>, valueOf: (it: InventoryItem) => number) {
  const rows = items.map((item) => ({ item, sold: sold.get(item.id) ?? 0 }));
  const fastAll = rows.filter((r) => r.sold > 0).sort((a, b) => b.sold - a.sold);
  const slowAll = rows.filter((r) => r.sold === 0 && (r.item.currentStock ?? 0) > 0)
    .sort((a, b) => Math.max(b.item.currentStock ?? 0, 0) * valueOf(b.item) - Math.max(a.item.currentStock ?? 0, 0) * valueOf(a.item));
  return { fast: fastAll.slice(0, 5), slow: slowAll.slice(0, 5), fastCount: fastAll.length, slowCount: slowAll.length };
}
