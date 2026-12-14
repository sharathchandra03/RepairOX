/* ──────────────────────────────────────────────────────────────────────────
   Inventory operations — domain model + workflow definitions (Phases 2–3).

   ONE document table (`inventory_docs`) carries every workflow so each new
   process doesn't need its own table, page and context. A document has typed
   header fields, a `lines` array and a `data` bag for type-specific fields.
   What a status change DOES to stock is declared here (`effect`) and executed by
   `use-inventory-actions.ts`.
   ────────────────────────────────────────────────────────────────────────── */
import type { PartyAddress, PartyContact } from "@/lib/supplier-profile";

export type DocType =
  | "purchase_order" | "grn" | "vendor_return" | "transfer"
  | "stock_count" | "write_off" | "old_part" | "warranty_claim";

export type DocLine = {
  itemId: string;
  name: string;
  qty: number;
  /** Purchasing docs only (cost-gated at RLS). */
  unitCost?: number;
  /** PO: units received so far. */
  received?: number;
  /** Stock count: system quantity at count time and what was counted. */
  system?: number;
  counted?: number;
  /** Transfer: destination item that receives the units (defaults to itemId). */
  toItemId?: string;
  reason?: string;
  /** Transfer: per-line comment. Stock audit: counter's note. */
  comment?: string;
  /** Stock audit: who counted (name + server-stamped staff id), when, and review flags. */
  countedBy?: string;
  countedById?: string;
  countedAt?: string;
  /** Stock audit: system quantity when the audit started (`system` is refreshed when the item is counted). */
  systemStart?: number;
  /** Stock audit: a reviewer asked for this line to be counted again. */
  recount?: boolean;
  recountNote?: string;
  /** Stock audit: scope labels cached for filtering/reports. */
  category?: string;
  brand?: string;
  location?: string;
  /** PO: line details (all optional so other workflows are unaffected). */
  description?: string;
  hsn?: string;
  uom?: string;
  taxPct?: number;
  /** Purchasing docs: optional selling price per unit (before GST) and its GST %, captured when the document's "Selling price" columns are switched on. */
  sellPrice?: number;
  sellTaxPct?: number;
  /* Purchase Return (v2) lines — one line per physical Unit ID, or one qty line for non-tracked stock. */
  /** Stable id of this line inside the return (workflow actions address lines by it). */
  key?: string;
  unit?: DocLineUnit;
  /** Quantity-based lines: the receiving document the stock came from. */
  purchaseRef?: string;
  /** Vendor-side result for this line. See lib/vendor-return.ts (LineOutcome). */
  outcome?: string;
  ack?: { note?: string | null; at: string; by: string };
  settlement?: { resolution: string; amount?: number | null; ref?: string | null; received: boolean; at: string; by: string; note?: string | null };
  replacement?: { unitCodes: string[]; at: string; by: string };
  back?: { disposition: string; condition?: string | null; note?: string | null; at: string; by: string };
};

/** The physical piece a Purchase Return line refers to (Unit ID = inventory_serials row). */
export type DocLineUnit = {
  unitId: string;
  unitCode: string;
  serial?: string;
  /** Original purchase document (GRN / Direct Purchase) the unit arrived on, and its PO if any. */
  purchaseRef?: string;
  poRef?: string;
  purchaseDate?: string;
  condition?: string;
  warranty?: string;
  store?: string;
  /** Item-specific inspection remark. */
  inspection?: string;
};

export type InvDoc = {
  id: string;
  type: DocType;
  status: string;
  /** Vendor name / destination store / ticket reference — the "other side". */
  party: string;
  /** Linked document (GRN → PO) or ticket id. */
  ref: string;
  lines: DocLine[];
  /** Type-specific fields. Scalars, plus JSON arrays/objects (e.g. Loss & Damage history + photos). */
  data: Record<string, string | number | boolean | null | object>;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type Vendor = {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstNumber: string;
  address: string;
  paymentTerms: string;
  leadTimeDays?: number;
  notes: string;
  active: boolean;
  /** When the supplier was added (for the date filter). */
  createdAt?: string;
  /* Supplier profile (migration 0142). name = company name, email = company email, address = address line 1,
     contactPerson / contactEmail / phone = the primary contact. */
  contactEmail?: string;
  gstType?: string;
  addressLine2?: string;
  pincode?: string;
  city?: string;
  state?: string;
  country?: string;
  referenceCode?: string;
  tags?: string[];
  contacts?: PartyContact[];
  billingAddresses?: PartyAddress[];
  deliveryLocations?: PartyAddress[];
};

export type SerialStatus = "in_stock" | "installed" | "sold" | "returned" | "rma" | "scrapped" | "removed" | "return_reserved";
export type Serial = {
  id: string;
  itemId: string;
  serial: string;
  status: SerialStatus;
  ticketId: string;
  vendor: string;
  receivedDoc: string;
  notes: string;
  createdAt: string;
  /** Auto Unit ID, e.g. PRT-000012-U0003. One per physical piece. */
  unitCode?: string;
  condition?: string;
  location?: string;
  /** When the unit left stock, and whether `ticketId` is a ticket or an invoice. */
  usedAt?: string;
  usedType?: string;
};

/** One supplier of one SKU. A SKU can have many; at most one is preferred. */
export type ItemSupplier = {
  id: string;
  itemId: string;
  vendorId: string;
  vendorName: string;
  supplierSku: string;
  /** Agreed / last purchase cost. Only visible to purchasing roles (RLS). */
  unitCost?: number;
  leadTimeDays?: number;
  isPreferred: boolean;
  lastPurchasedAt?: string;
  notes: string;
};

export const SERIAL_STATUS_LABEL: Record<SerialStatus, string> = {
  in_stock: "In stock", installed: "Installed", sold: "Sold", returned: "Returned", rma: "At vendor (RMA)", scrapped: "Scrapped", removed: "Removed", return_reserved: "Reserved for vendor return",
};

/* ── Workflow definitions ───────────────────────────────────────────────── */

export type Tone = "neutral" | "info" | "warning" | "success" | "danger" | "violet";

/** What a transition does to stock. Executed by use-inventory-actions. */
type DocEffect =
  | "grn_in"            // + each line qty at its unit cost, update the linked PO
  | "out"               // − each line qty (vendor return sent, transfer dispatched)
  | "transfer_in"       // + each line qty into the destination item
  | "count_variance"    // post (counted − system) per line
  | "replacement_in"    // + qty back at weighted-average cost
  | "writeoff_out";     // − approved loss / damage quantity (cost layers depleted)

export type DocAction = { label: string; to: string; effect?: DocEffect; tone?: "primary" | "danger" | "outline"; needs?: "approve" | "adjust" | "transfer" | "purchase" };

export type DocMeta = {
  type: DocType;
  prefix: string;
  label: string;
  plural: string;
  route: string;
  partyLabel: string;
  statuses: Record<string, { label: string; tone: Tone }>;
  initial: string;
  /** Does the document carry unit costs (purchasing docs)? */
  hasCost: boolean;
  actions: (status: string) => DocAction[];
};

export const DOC_META: Record<DocType, DocMeta> = {
  purchase_order: {
    type: "purchase_order", prefix: "PO", label: "Purchase Order", plural: "Purchase Orders", route: "/inventory/purchase-orders",
    partyLabel: "Vendor", initial: "draft", hasCost: true,
    statuses: {
      draft: { label: "Draft", tone: "neutral" }, pending_approval: { label: "Awaiting approval", tone: "warning" }, approved: { label: "Approved", tone: "violet" }, sent: { label: "Sent to vendor", tone: "info" },
      partial: { label: "Partially received", tone: "warning" }, received: { label: "Received", tone: "success" },
      closed: { label: "Closed", tone: "neutral" }, cancelled: { label: "Cancelled", tone: "danger" },
    },
    // Above the approval limit (Settings) a draft goes to "Awaiting approval" instead of straight to "sent" (the page swaps the action;
    // migration 0141 enforces it). Approval needs a DIFFERENT approver (owners may approve their own).
    actions: (s) => s === "draft" ? [{ label: "Mark as sent", to: "sent", needs: "purchase" }, { label: "Cancel PO", to: "cancelled", tone: "danger", needs: "purchase" }]
      : s === "pending_approval" ? [{ label: "Approve", to: "approved", needs: "approve" }, { label: "Send back to draft", to: "draft", tone: "outline", needs: "approve" }, { label: "Cancel PO", to: "cancelled", tone: "danger", needs: "purchase" }]
      : s === "approved" ? [{ label: "Mark as sent", to: "sent", needs: "purchase" }, { label: "Cancel PO", to: "cancelled", tone: "danger", needs: "purchase" }]
      : s === "sent" || s === "partial" ? [{ label: "Close PO", to: "closed", tone: "outline", needs: "purchase" }, { label: "Cancel PO", to: "cancelled", tone: "danger", needs: "purchase" }]
      : [],
  },
  grn: {
    type: "grn", prefix: "GRN", label: "Goods Received Note", plural: "Receive Stock (GRN)", route: "/inventory/receive-stock",
    partyLabel: "Vendor", initial: "draft", hasCost: true,
    statuses: { draft: { label: "Draft", tone: "neutral" }, posted: { label: "Saved to Stock", tone: "success" } },
    actions: (s) => s === "draft" ? [{ label: "Save to Stock", to: "posted", effect: "grn_in", needs: "purchase" }] : [],
  },
  vendor_return: {
    type: "vendor_return", prefix: "RMA", label: "Purchase Return", plural: "Purchase Returns", route: "/inventory/vendor-returns",
    partyLabel: "Vendor", initial: "draft", hasCost: false,
    // Legacy returns use draft → sent → credited | replaced | closed (generic actions below).
    // v2 returns (data.v2) move ONLY through the workflow RPC: lib/vendor-return.ts + migration 0138.
    statuses: {
      draft: { label: "Draft", tone: "neutral" }, pending_approval: { label: "Pending approval", tone: "warning" },
      approval_rejected: { label: "Approval rejected", tone: "danger" }, return_pending: { label: "Return pending", tone: "violet" },
      sent: { label: "Dispatched", tone: "info" }, vendor_received: { label: "Vendor received", tone: "info" },
      partially_accepted: { label: "Partially accepted", tone: "warning" }, vendor_rejected: { label: "Vendor rejected", tone: "danger" },
      settlement_pending: { label: "Settlement pending", tone: "warning" }, completed: { label: "Completed", tone: "success" },
      cancelled: { label: "Cancelled", tone: "neutral" },
      credited: { label: "Credit received", tone: "success" }, replaced: { label: "Replaced", tone: "success" }, closed: { label: "Closed", tone: "neutral" },
    },
    actions: (s) => s === "draft" ? [{ label: "Send to vendor (remove stock)", to: "sent", effect: "out", needs: "purchase" }]
      : s === "sent" ? [{ label: "Credit received", to: "credited", needs: "purchase" }, { label: "Replacement received", to: "replaced", effect: "replacement_in", needs: "purchase" }, { label: "Close (no credit)", to: "closed", tone: "outline", needs: "purchase" }]
      : [],
  },
  transfer: {
    type: "transfer", prefix: "TRF", label: "Store Transfer", plural: "Stock Transfers", route: "/inventory/stock-movement",
    partyLabel: "To store", initial: "requested", hasCost: false,
    statuses: {
      requested: { label: "Requested", tone: "warning" }, in_transit: { label: "In transit", tone: "info" },
      received: { label: "Received", tone: "success" }, cancelled: { label: "Cancelled", tone: "danger" },
    },
    actions: (s) => s === "requested" ? [{ label: "Dispatch (remove from source)", to: "in_transit", effect: "out", needs: "transfer" }, { label: "Cancel", to: "cancelled", tone: "danger", needs: "transfer" }]
      : s === "in_transit" ? [{ label: "Receive at destination", to: "received", effect: "transfer_in", needs: "transfer" }] : [],
  },
  stock_count: {
    type: "stock_count", prefix: "CNT", label: "Stock Audit", plural: "Stock Audits", route: "/inventory/stock-count",
    partyLabel: "Scope", initial: "draft", hasCost: false,
    // Stock moves ONLY on "approved" (effect count_variance). Workflow + keys: lib/stock-audit.ts, migration 0128.
    statuses: {
      draft: { label: "Counting", tone: "warning" }, submitted: { label: "Awaiting approval", tone: "info" },
      approved: { label: "Approved · stock corrected", tone: "success" }, rejected: { label: "Rejected", tone: "danger" },
      cancelled: { label: "Cancelled", tone: "neutral" },
    },
    actions: (s) => s === "draft" ? [{ label: "Submit for approval", to: "submitted", needs: "adjust" }, { label: "Cancel audit", to: "cancelled", tone: "danger", needs: "approve" }]
      : s === "submitted" ? [{ label: "Approve & correct stock", to: "approved", effect: "count_variance", needs: "approve" }, { label: "Request recount", to: "draft", tone: "outline", needs: "approve" }, { label: "Reject", to: "rejected", tone: "danger", needs: "approve" }, { label: "Cancel audit", to: "cancelled", tone: "danger", needs: "approve" }] : [],
  },
  write_off: {
    type: "write_off", prefix: "WO", label: "Write-off", plural: "Write-offs", route: "/inventory/loss-damage",
    partyLabel: "Reason", initial: "reported", hasCost: false,
    // Loss & Damage workflow. Stock moves ONLY on "approved" (effect writeoff_out).
    // "posted" = a write-off recorded before the workflow existed (already moved stock).
    statuses: {
      reported: { label: "Pending approval", tone: "warning" }, verified: { label: "Verified · pending approval", tone: "info" },
      investigating: { label: "Under investigation", tone: "violet" }, quarantined: { label: "Quarantined · repairable", tone: "violet" },
      approved: { label: "Approved · stock written off", tone: "danger" }, restored: { label: "Restored to stock", tone: "success" },
      rejected: { label: "Rejected", tone: "neutral" }, posted: { label: "Posted", tone: "danger" },
    },
    actions: (s) => s === "reported" ? [
        { label: "Verify", to: "verified", needs: "approve" },
        { label: "Investigate", to: "investigating", tone: "outline", needs: "approve" },
        { label: "Reject", to: "rejected", tone: "danger", needs: "approve" },
      ]
      : s === "investigating" ? [
        { label: "Verify", to: "verified", needs: "approve" },
        { label: "Reject", to: "rejected", tone: "danger", needs: "approve" },
      ]
      : s === "verified" ? [
        { label: "Approve write-off", to: "approved", effect: "writeoff_out", needs: "approve" },
        { label: "Quarantine for repair", to: "quarantined", tone: "outline", needs: "approve" },
        { label: "Investigate", to: "investigating", tone: "outline", needs: "approve" },
        { label: "Reject", to: "rejected", tone: "danger", needs: "approve" },
      ]
      : s === "quarantined" ? [
        { label: "Write off", to: "approved", effect: "writeoff_out", needs: "approve" },
        { label: "Repaired · usable again", to: "restored", tone: "outline", needs: "approve" },
      ]
      : [],
  },
  old_part: {
    type: "old_part", prefix: "OLD", label: "Old Part Return", plural: "Old Part Returns", route: "/inventory/old-parts",
    partyLabel: "Ticket", initial: "pending", hasCost: false,
    statuses: {
      pending: { label: "Pending return", tone: "warning" }, returned_vendor: { label: "Returned to vendor", tone: "success" },
      scrapped: { label: "Scrapped", tone: "neutral" }, recycled: { label: "Recycled / e-waste", tone: "violet" },
    },
    actions: (s) => s === "pending" ? [{ label: "Returned to vendor", to: "returned_vendor", needs: "adjust" }, { label: "Scrapped", to: "scrapped", tone: "outline", needs: "adjust" }, { label: "Recycled / e-waste", to: "recycled", tone: "outline", needs: "adjust" }] : [],
  },
  warranty_claim: {
    type: "warranty_claim", prefix: "WCL", label: "Warranty Part Claim", plural: "Warranty Part Claims", route: "/inventory/warranty-parts",
    partyLabel: "Vendor", initial: "raised", hasCost: false,
    statuses: {
      raised: { label: "Raised", tone: "warning" }, sent: { label: "Sent to vendor", tone: "info" },
      approved: { label: "Approved", tone: "violet" }, replaced: { label: "Replacement received", tone: "success" }, rejected: { label: "Rejected", tone: "danger" },
    },
    actions: (s) => s === "raised" ? [{ label: "Mark sent to vendor", to: "sent", needs: "adjust" }, { label: "Reject", to: "rejected", tone: "danger", needs: "adjust" }]
      : s === "sent" ? [{ label: "Vendor approved", to: "approved", needs: "adjust" }, { label: "Vendor rejected", to: "rejected", tone: "danger", needs: "adjust" }]
      : s === "approved" ? [{ label: "Replacement received (add stock)", to: "replaced", effect: "replacement_in", needs: "adjust" }] : [],
  },
};

/** Next display number for a doc type: PO-0007. */
export function nextDocId(type: DocType, existing: { id: string; type: DocType }[], prefixOverride?: string): string {
  const prefix = prefixOverride ?? DOC_META[type].prefix;
  let max = 0;
  for (const d of existing) {
    if (d.type !== type) continue;
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(d.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}

export function nextVendorId(existing: { id: string }[]): string {
  let max = 0;
  for (const v of existing) {
    const m = /^VND-(\d+)$/.exec(v.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `VND-${String(max + 1).padStart(4, "0")}`;
}

export const docUnits = (d: InvDoc) => d.lines.reduce((s, l) => s + (l.qty || 0), 0);
export const docValue = (d: InvDoc) =>
  // A PO built in the full PO editor stores its grand total (tax, discount, charges included).
  typeof d.data.grandTotal === "number" ? d.data.grandTotal : d.lines.reduce((s, l) => s + (l.qty || 0) * (l.unitCost || 0), 0);

/* ── Row mappers (snake_case DB ↔ camelCase app) ────────────────────────── */
/* eslint-disable @typescript-eslint/no-explicit-any */
export const rowToDoc = (r: any): InvDoc => ({
  id: r.id, type: r.doc_type, status: r.status ?? "draft", party: r.party ?? "", ref: r.ref ?? "",
  lines: Array.isArray(r.lines) ? r.lines : [], data: r.data && typeof r.data === "object" ? r.data : {},
  createdBy: r.created_by_name ?? "", createdAt: r.created_at ?? "", updatedAt: r.updated_at ?? "",
});
export const docToRow = (d: InvDoc) => ({
  id: d.id, doc_type: d.type, status: d.status, party: d.party || null, ref: d.ref || null,
  lines: d.lines, data: d.data, created_by_name: d.createdBy || null, updated_at: new Date().toISOString(),
});
export const rowToVendor = (r: any): Vendor => ({
  id: r.id, name: r.name ?? "", contactPerson: r.contact_person ?? "", phone: r.phone ?? "", email: r.email ?? "",
  gstNumber: r.gst_number ?? "", address: r.address ?? "", paymentTerms: r.payment_terms ?? "",
  leadTimeDays: r.lead_time_days ?? undefined, notes: r.notes ?? "", active: r.active ?? true, createdAt: r.created_at ?? undefined,
  contactEmail: r.contact_email ?? "", gstType: r.gst_type ?? "", addressLine2: r.address_line2 ?? "", pincode: r.pincode ?? "", city: r.city ?? "", state: r.state ?? "",
  country: r.country ?? "", referenceCode: r.reference_code ?? "", tags: Array.isArray(r.tags) ? r.tags : [],
  contacts: Array.isArray(r.contacts) ? r.contacts : [], billingAddresses: Array.isArray(r.billing_addresses) ? r.billing_addresses : [],
  deliveryLocations: Array.isArray(r.delivery_locations) ? r.delivery_locations : [],
});
export const vendorToRow = (v: Vendor) => ({
  id: v.id, name: v.name, contact_person: v.contactPerson || null, phone: v.phone || null, email: v.email || null,
  gst_number: v.gstNumber || null, address: v.address || null, payment_terms: v.paymentTerms || null,
  lead_time_days: v.leadTimeDays ?? null, notes: v.notes || null, active: v.active, updated_at: new Date().toISOString(),
  contact_email: v.contactEmail || null, gst_type: v.gstType || null, address_line2: v.addressLine2 || null, pincode: v.pincode || null, city: v.city || null,
  state: v.state || null, country: v.country || null, reference_code: v.referenceCode || null, tags: v.tags ?? [],
  contacts: v.contacts ?? [], billing_addresses: v.billingAddresses ?? [], delivery_locations: v.deliveryLocations ?? [],
});
export const rowToSerial = (r: any): Serial => ({
  id: r.id, itemId: r.item_id, serial: r.serial ?? "", unitCode: r.unit_code ?? "", condition: r.condition ?? "", location: r.location ?? "", usedAt: r.used_at ?? undefined, usedType: r.used_ref_type ?? undefined, status: r.status ?? "in_stock", ticketId: r.ticket_id ?? "",
  vendor: r.vendor ?? "", receivedDoc: r.received_doc ?? "", notes: r.notes ?? "", createdAt: r.created_at ?? "",
});
export const serialToRow = (s: Serial) => ({
  id: s.id, item_id: s.itemId, serial: s.serial.trim() || null, unit_code: s.unitCode || null, condition: s.condition || null, location: s.location || null, used_at: s.usedAt ?? null, used_ref_type: s.usedType ?? null, status: s.status, ticket_id: s.ticketId || null,
  vendor: s.vendor || null, received_doc: s.receivedDoc || null, notes: s.notes || null, updated_at: new Date().toISOString(),
});

export const rowToItemSupplier = (r: any): ItemSupplier => ({
  id: r.id, itemId: r.item_id, vendorId: r.vendor_id ?? "", vendorName: r.vendor_name ?? "", supplierSku: r.supplier_sku ?? "",
  unitCost: r.unit_cost != null ? Number(r.unit_cost) : undefined, leadTimeDays: r.lead_time_days != null ? Number(r.lead_time_days) : undefined,
  isPreferred: !!r.is_preferred, lastPurchasedAt: r.last_purchased_at ?? undefined, notes: r.notes ?? "",
});
export const itemSupplierToRow = (s: ItemSupplier) => ({
  id: s.id, item_id: s.itemId, vendor_id: s.vendorId || null, vendor_name: s.vendorName, supplier_sku: s.supplierSku || null,
  unit_cost: s.unitCost ?? null, lead_time_days: s.leadTimeDays ?? null, is_preferred: s.isPreferred,
  last_purchased_at: s.lastPurchasedAt ?? null, notes: s.notes || null, updated_at: new Date().toISOString(),
});

/** Prefix for an item's Unit IDs: its SKU (the item id), e.g. IPH-0802-U0001. */
export const unitPrefix = (item: { itemCode?: string; id: string }) => item.id;

/** Build `count` Unit IDs after the highest number already used for this prefix.
 *  Used in local / demo mode; the database hands out the same format atomically. */
export function nextUnitCodes(prefix: string, existing: string[], count: number): string[] {
  let max = 0;
  const head = `${prefix}-U`;
  for (const c of existing) {
    if (!c.startsWith(head)) continue;
    const n = Number(c.slice(head.length));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return Array.from({ length: count }, (_, i) => `${head}${String(max + i + 1).padStart(4, "0")}`);
}

/** Does the item's registered-unit count match what is on the shelf? */
export function unitReconciliation(onHand: number, inStockUnits: number): { missing: number; extra: number } {
  return { missing: Math.max(0, onHand - inStockUnits), extra: Math.max(0, inStockUnits - onHand) };
}

/** A supplier can print several part numbers for the same SKU; they are kept comma-separated. */
export const supplierSkuCodes = (s: Pick<ItemSupplier, "supplierSku">): string[] =>
  s.supplierSku.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
export const joinSupplierSkus = (codes: string[]): string => [...new Set(codes.map((c) => c.trim()).filter(Boolean))].join(", ");

/** Lower-cased supplier part numbers per item, for search ("which of our SKUs is vendor code X?"). */
export function supplierSkuIndex(list: ItemSupplier[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const s of list) {
    const codes = supplierSkuCodes(s).map((c) => c.toLowerCase());
    if (codes.length) m.set(s.itemId, [...(m.get(s.itemId) ?? []), ...codes]);
  }
  return m;
}
