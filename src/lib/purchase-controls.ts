/* Purchasing controls (pure): PO approval threshold and over-receipt. Mirrors the database guards in migration 0141
   (po_approval_guard, grn_over_receipt_guard) so the UI can explain a refusal BEFORE any stock is posted. */
import { docValue, type DocLine, type InvDoc } from "@/lib/inventory-ops";

/** Does this PO have to be approved before it can be sent? (limit null / 0 = no approval step) */
export const poNeedsApproval = (po: Pick<InvDoc, "lines" | "data">, limit: number | null | undefined): boolean =>
  !!limit && limit > 0 && docValue(po as InvDoc) > limit;

export type OverReceipt = { itemId: string; name: string; ordered: number; before: number; thisReceipt: number; over: number };
const sumQty = (lines: DocLine[], itemId: string) => lines.filter((l) => l.itemId === itemId).reduce((n, l) => n + (l.qty || 0), 0);

/** Lines of a GRN that would take the total received above what its purchase order ordered. [] = fine (or no PO). */
export function overReceipts(grn: InvDoc, docs: InvDoc[]): OverReceipt[] {
  if (grn.type !== "grn" || !grn.ref) return [];
  const po = docs.find((d) => d.id === grn.ref && d.type === "purchase_order");
  if (!po) return [];
  const others = docs.filter((d) => d.type === "grn" && d.ref === grn.ref && d.status === "posted" && d.id !== grn.id);
  const out: OverReceipt[] = [];
  for (const id of new Set(grn.lines.map((l) => l.itemId))) {
    const ordered = sumQty(po.lines, id), before = others.reduce((n, g) => n + sumQty(g.lines, id), 0), now = sumQty(grn.lines, id);
    if (before + now > ordered + 0.0001) out.push({ itemId: id, name: grn.lines.find((l) => l.itemId === id)?.name ?? id, ordered, before, thisReceipt: now, over: Math.round((before + now - ordered) * 1000) / 1000 });
  }
  return out;
}
