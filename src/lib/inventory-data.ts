/* ──────────────────────────────────────────────────────────────────────────
   Inventory Management — mock data + domain model
   Lives separate from mock-data.ts to keep the CRM core lean and to make the
   inventory module self-contained. All money values are INR (formatINR).
   ────────────────────────────────────────────────────────────────────────── */

/* ── Stock health classification ──────────────────────────────────────────
   Derived from currentStock vs min/max levels. Drives badges, filters and
   the dashboard health overview. */
export type StockHealth =
  | "negative"
  | "low"
  | "reorder"
  | "optimum"
  | "high"
  | "excess";

export const STOCK_HEALTH_LABEL: Record<StockHealth, string> = {
  negative: "Negative Stock",
  low: "Low Stock",
  reorder: "Reorder",
  optimum: "Optimum",
  high: "High Stock",
  excess: "Excess Stock",
};

/* tone keys map to Badge tones / chip classes used across the module */
export const STOCK_HEALTH_TONE: Record<
  StockHealth,
  { badge: "neutral" | "brand" | "success" | "warning" | "danger" | "info" | "violet"; dot: string; bar: string }
> = {
  negative: { badge: "danger", dot: "bg-rose-500", bar: "bg-rose-500" },
  low: { badge: "warning", dot: "bg-amber-500", bar: "bg-amber-500" },
  reorder: { badge: "info", dot: "bg-blue-500", bar: "bg-blue-500" },
  optimum: { badge: "success", dot: "bg-emerald-500", bar: "bg-emerald-500" },
  high: { badge: "violet", dot: "bg-violet-500", bar: "bg-violet-500" },
  excess: { badge: "brand", dot: "bg-[#4361EE]", bar: "bg-[#4361EE]" },
};

export function classifyStock(current: number, min: number, max: number): StockHealth {
  if (current < 0) return "negative";
  if (current === 0 || current < min) return "low";
  if (current < min * 1.5) return "reorder";
  if (current > max) return "excess";
  if (current > max * 0.85) return "high";
  return "optimum";
}

/* ── Item Master ──────────────────────────────────────────────────────── */
type ItemType = "Product" | "Service";
type ItemMode = "Buy" | "Sell" | "Both";

/* NEW canonical Item Type source of truth (replaces the user-facing
   Product/Service + Buy/Sell/Both controls). `type`/`mode` below are RETAINED
   for backward compatibility and kept in sync on write. See inv-design §1.1. */
export type ItemKind = "part" | "service";

export type InventoryItem = {
  id: string;            // SKU / Item ID (free-text PK; NOT the PRT-/SRV- code)
  // NEW Item Type source of truth. Always populated by rowToInventoryItem (with
  // a legacy item_type fallback); left optional on the interface so the legacy
  // form builders that still set only `type`/`mode` keep compiling until the
  // form rework lands in a later feature (NFR-2 — legacy rows/writers load).
  kind?: ItemKind;
  name: string;
  category: string;
  type: ItemType;        // legacy mirror, kept in sync
  mode: ItemMode;        // legacy, retained + defaulted "Both", no longer user-facing
  uom: string;
  store: string;
  active: boolean;
  currentStock: number;
  defaultPrice: number;
  regularBuyingPrice: number;
  wholesaleBuyingPrice: number;
  regularSellingPrice: number;
  mrp: number;
  dealerPrice: number;
  distributorPrice: number;
  hsnCode: string;
  tax: number;           // GST % on the selling price (SP)
  costTax?: number;      // GST % on the cost price (CP); defaults to `tax` when absent
  minStock: number;
  maxStock: number;
  reservedStock: number;  // reserved by tickets (not yet consumed)
  soldUnits: number;     // for top-selling
  purchasedUnits: number;// for top-purchased

  // ── Redesign additions (inv-design §2.1). All optional-friendly so legacy
  //    rows still load (NFR-2). CP / Standard Labour Cost live on the
  //    cost-scoped inventory_item_costs table, merged in on read.
  itemCode?: string;             // permanent server-generated PRT-000001 (parts)
  serviceCode?: string;          // permanent server-generated SRV-000001 (services)
  barcode?: string;              // optional scanning id
  brandModel?: string;           // optional "Brand / compatible device or model"
  vendor?: string;               // optional supplier / vendor (free-text label)
  description?: string;
  costPrice?: number;            // CP — internal default cost/unit (parts); from inventory_item_costs
  sellingPrice?: number;         // SP — customer default price/unit (parts)
  serviceCharge?: number;        // customer-facing default SP (services)
  standardLabourCost?: number;   // estimated internal cost (services); from inventory_item_costs
  costState?: "configured" | "not_configured"; // derived on read
  trackStock?: boolean;          // parts only; false ⇒ sellable non-stock good
  billingBasis?: string;         // service unit / billing basis (reuses uom channel)
  migrationFlag?: string;        // backfill flag: unrecognised_item_type | service_with_stock
  color?: string;                // part colour (0143), e.g. Black, Blue
  grade?: string;                // part grade: OEM / Premium / OLED / Incell / Refurbished …
  variantGroup?: string;         // groups grades of the same part (e.g. "iPhone 16 Pro Max · Display")
  warrantyMonths?: number;       // warranty offered on this SKU
  // ── 0133 additions
  condition?: string;            // New / Refurbished / Used / Open box
  physicalLocation?: string;     // shelf / bin inside the store
  trackUnits?: boolean;          // every received piece gets its own Unit ID
  avgJobMinutes?: number;        // service: average job time
  flagNote?: string;             // service: internal note shown to staff
  attachedParts?: string[];      // service: SKUs of parts normally used
  showOnPos?: boolean;
  showOnWidget?: boolean;
  // ── 0135 price rules
  promoPrice?: number;           // promotional unit price (before GST)
  promoStart?: string;           // YYYY-MM-DD, inclusive
  promoEnd?: string;             // YYYY-MM-DD, inclusive
  minPrice?: number;             // lowest unit price a bill may use
  groupPrices?: Record<string, number>; // customer_group id -> fixed unit price
  commissionType?: "none" | "percent" | "fixed";
  commissionValue?: number;
  images?: string[];             // first = main photo
  variantLabel?: string;         // e.g. "Red · 256GB" inside variantGroup
};

export const CATEGORIES = [
  "Display Modules", "Batteries", "Charging Ports", "Cameras", "Logic Boards",
  "Accessories", "Tools & Consumables", "Speakers & Mics", "Back Glass", "Services",
];
export const UOMS = ["Piece", "Set", "Box", "Pack", "Metre", "Unit", "Hour"];


// Deterministic generator (no Math.random at module load — stable SSR/CSR).

// Real data lives in Supabase (store `inventory` collection). No seed items.
export const inventoryItems: InventoryItem[] = [];

export function itemHealth(it: InventoryItem): StockHealth {
  return classifyStock(it.currentStock, it.minStock, it.maxStock);
}




/* ── Stock Movement ───────────────────────────────────────────────────── */
export type MovementType = "Transfer" | "Inward" | "Outward" | "Adjustment" | "Return";
export type MovementStatus = "completed" | "in-transit" | "draft" | "cancelled";
export const MOVEMENT_STATUS_LABEL: Record<MovementStatus, string> = {
  completed: "Completed",
  "in-transit": "In Transit",
  draft: "Draft",
  cancelled: "Cancelled",
};
export const MOVEMENT_STATUS_TONE: Record<MovementStatus, "success" | "info" | "neutral" | "danger"> = {
  completed: "success",
  "in-transit": "info",
  draft: "neutral",
  cancelled: "danger",
};

export type StockMovement = {
  docNumber: string;
  fromStore: string;
  toStore: string;
  items: number;
  date: string;
  user: string;
  type: MovementType;
  status: MovementStatus;
};

export const stockMovements: StockMovement[] = [];

/* ── Barcode register ─────────────────────────────────────────────────── */
export type BarcodeStatus = "active" | "consumed" | "expired" | "returned";
export const BARCODE_STATUS_LABEL: Record<BarcodeStatus, string> = {
  active: "Active",
  consumed: "Consumed",
  expired: "Expired",
  returned: "Returned",
};
export const BARCODE_STATUS_TONE: Record<BarcodeStatus, "success" | "neutral" | "danger" | "warning"> = {
  active: "success",
  consumed: "neutral",
  expired: "danger",
  returned: "warning",
};

export type BarcodeRow = {
  itemId: string;
  itemName: string;
  qtyOut: number;
  balanceQty: number;
  returnQty: number;
  createdBy: string;
  creationDate: string;
  mfgDate: string;
  expiryDate: string;
  info1: string;
  info2: string;
  fromStore: string;
  toStore: string;
  lastModifiedBy: string;
  lastModifiedDate: string;
  status: BarcodeStatus;
};



/* ── Smart recommendations (dashboard) ────────────────────────────────── */

