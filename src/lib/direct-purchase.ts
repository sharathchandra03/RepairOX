/* Direct Purchase = stock bought from a supplier with no Purchase Order.
   It is stored as a GRN document (inventory_docs, type "grn") with no PO reference.
   `data.purchaseKind` says how it was created:
     "direct"      plain direct purchase: lives ONLY in the Direct Purchase list
     "direct_grn"  created with a GRN note: lives in Direct Purchase AND Receive Stock (GRN)
   GRNs made before this field existed (no purchaseKind) show in both lists as before. */
import type { InvDoc } from "@/lib/inventory-ops";

export type PurchaseKind = "direct" | "direct_grn";

export const isDirectPurchase = (d: InvDoc) => d.type === "grn" && !d.ref;
export const docIsPlainDirect = (d: InvDoc) => d.type === "grn" && d.data.purchaseKind === "direct";
export const docIsGrnNote = (d: InvDoc) => d.type === "grn" && d.data.purchaseKind !== "direct";
/** Receive Stock (GRN) list: everything except plain direct purchases. */
export const showInGrnList = (d: InvDoc) => !docIsPlainDirect(d);
export const printUrlFor = (id: string) => `/print/inventory/${encodeURIComponent(id)}`;

/** Number series: a plain direct purchase is DP-0001 (it is not a GRN). A purchase created WITH a GRN note keeps GRN-0001. */
export const DIRECT_PREFIX = "DP";
export const prefixForKind = (kind: PurchaseKind): string | undefined => (kind === "direct" ? DIRECT_PREFIX : undefined);
