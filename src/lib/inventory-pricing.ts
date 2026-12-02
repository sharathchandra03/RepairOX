/* ──────────────────────────────────────────────────────────────────────────
   Inventory price rules — the ONE place that decides what an item costs a
   customer on a bill, and what the minimum / commission rules mean.

   Unit price (before GST) for one item and one customer:
     1. start from the standard price (selling price, or service charge)
     2. if the customer belongs to a group that has a fixed price for this item,
        use it (a customer in several groups gets the LOWEST of their group prices)
     3. if a promotional price is running today and it is LOWER than the price so
        far, use it
   So a promotion never makes anything dearer, and a group price is the customer's
   own agreed rate. `basis` says which rule won, so the UI can label it.

   Minimum price is a floor for the NET unit price on a bill (after line and
   invoice discount). Commission is worked out on the net line amount (percent) or
   per unit (fixed), before GST.
   ────────────────────────────────────────────────────────────────────────── */
import type { InventoryItem } from "@/lib/inventory-data";

export type PriceBasis = "standard" | "promo" | "group";
export type UnitPrice = { price: number; basis: PriceBasis; standard: number; groupId?: string };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The item's normal price: selling price for a part, service charge for a service. */
export function standardPrice(it: InventoryItem): number {
  const isService = (it.kind ?? (it.type === "Service" ? "service" : "part")) === "service";
  if (isService) return Number(it.serviceCharge ?? it.regularSellingPrice ?? 0) || 0;
  return Number((it.sellingPrice ?? 0) > 0 ? it.sellingPrice : it.regularSellingPrice) || 0;
}

/** A promotion runs from its start date to its end date, both days included. Either end may be open. */
export function promoActive(it: InventoryItem, today: Date = new Date()): boolean {
  if (it.promoPrice == null || !(it.promoPrice >= 0)) return false;
  const t = ymd(today);
  if (it.promoStart && t < it.promoStart) return false;
  if (it.promoEnd && t > it.promoEnd) return false;
  return true;
}

export function unitPriceFor(it: InventoryItem, opts: { groupIds?: string[]; today?: Date } = {}): UnitPrice {
  const standard = standardPrice(it);
  let price = standard;
  let basis: PriceBasis = "standard";
  let groupId: string | undefined;
  const gp = it.groupPrices ?? {};
  for (const g of opts.groupIds ?? []) {
    const v = gp[g];
    if (typeof v === "number" && v >= 0 && (groupId === undefined || v < (gp[groupId] as number))) groupId = g;
  }
  if (groupId !== undefined) { price = gp[groupId] as number; basis = "group"; }
  if (promoActive(it, opts.today) && (it.promoPrice as number) < price) { price = it.promoPrice as number; basis = "promo"; groupId = undefined; }
  return { price, basis, standard, groupId };
}

export const PRICE_BASIS_LABEL: Record<PriceBasis, string> = { standard: "", promo: "Promo", group: "Group price" };

/** Commission on a bill line: percent of the net line amount, or a fixed amount per unit. */
export function commissionFor(it: Pick<InventoryItem, "commissionType" | "commissionValue">, netLineTotal: number, qty: number): number {
  const v = Number(it.commissionValue ?? 0);
  if (!(v > 0)) return 0;
  if (it.commissionType === "percent") return Math.round(Math.max(0, netLineTotal) * v) / 100;
  if (it.commissionType === "fixed") return Math.round(Math.max(0, qty) * v * 100) / 100;
  return 0;
}

export type BillLine = { sku?: string; name: string; qty: number; total: number };
export type BelowMinimum = { sku: string; name: string; netUnit: number; minPrice: number };

/** Lines whose NET unit price (after the invoice-level discount, spread in proportion
 *  to line value) is under the item's minimum price. Lines without an item or a minimum are ignored. */
export function findBelowMinimum(lines: BillLine[], items: InventoryItem[], invoiceDiscount = 0): BelowMinimum[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const subtotal = lines.reduce((s, l) => s + (l.total || 0), 0);
  const factor = subtotal > 0 ? Math.max(0, subtotal - Math.max(0, invoiceDiscount)) / subtotal : 1;
  const out: BelowMinimum[] = [];
  for (const l of lines) {
    const it = l.sku ? byId.get(l.sku) : undefined;
    if (!it || it.minPrice == null || !(l.qty > 0)) continue;
    const net = Math.round(((l.total * factor) / l.qty) * 100) / 100;
    if (net + 0.005 < it.minPrice) out.push({ sku: it.id, name: l.name || it.name, netUnit: net, minPrice: it.minPrice });
  }
  return out;
}
