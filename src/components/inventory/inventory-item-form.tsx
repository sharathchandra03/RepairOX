"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — CANONICAL Inventory Master item form (shared, single source).

   This is the ONE inventory create/edit field set + item-building logic. It is
   consumed by:
     • the full Inventory → Add Item page (app/(app)/inventory/add-item)
     • the "Add Inventory" modal opened from the Create Invoice → Products step
       (components/inventory/add-inventory-modal.tsx)

   Reusing this guarantees invoice-side inventory creation writes a REAL
   Inventory Master record with the same fields, categories, tax, HSN, stock
   levels and Item Type as the canonical page — never a miniature duplicate
   schema. Persistence is always the store's addInventoryItem /
   updateInventoryItem (DB-first); this component only collects + validates +
   builds the InventoryItem.

   Costing redesign (inv-design §2):
     • ONE Item Type control — Part / Product (part) vs Repair Service / Labour
       (service) — replaces the old Product/Service + Buy/Sell/Both tabs.
     • Explicit Cost Price (CP) + Selling Price (SP) on parts (+ Advanced
       Pricing: MRP / wholesale / dealer / distributor, stored verbatim — NO
       synthetic multiplier derivation); Service Charge + Standard Labour Cost
       on services. No price tier is ever derived from another.
     • CP / Standard Labour Cost persist to the cost-scoped inventory_item_costs
       table via the `cost` side-channel (never to inventory_items). The
       "configured" flag is a STRING-TRIM test ("0" ⇒ configured ₹0, "" ⇒ no
       cost ⇒ "not configured"), so a cost figure is never fabricated.
     • Opening stock flows ONLY through the `opening = {qty, unitCost}` channel
       → ledger layer; the built item carries 0 stock. Services never track
       stock.
     • buildInventoryItem returns { item, cost?, opening? };
       inventoryUpdateFromForm returns { patch, cost? }.

   0133 redesign (compact, section-based):
     • Short fields sit four-up on a 12-column grid and short choices (condition,
       warranty, billing basis, job time) are small chips, so nothing spans the
       row when its value is two words long.
     • Profit and margin are derived from Cost and Selling price (never stored). No markup %.
     • A SKU can have many suppliers (item-suppliers-editor); `vendor` mirrors the
       main one. `trackUnits` gives every received piece its own Unit ID.
     • Parts and Repair Services get different layouts and different pills.
   ────────────────────────────────────────────────────────────────────────── */

import { useEffect, useMemo, useRef, useState } from "react";
import { Wand2, Package, IndianRupee, Boxes, Info, Wrench, Lock, ChevronDown, Truck, Tag, Clock, Flag, X, Hash, Sparkles, ShieldCheck, Layers, Image as ImageIcon, StickyNote, Plus } from "lucide-react";
import { Input, Label, Select, Textarea, type FieldAccent } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/tabs";
import { HealthBadge } from "@/components/inventory/widgets";
import { InlineCombo } from "@/components/inventory/inline-combo";
import { ScanButton } from "@/components/inventory/barcode-scanner";
import { ChoiceChips, HeaderSwitch, SwitchRow } from "@/components/inventory/choice-chips";
import { newSupplierDraft } from "@/components/inventory/item-suppliers-editor";
import { AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { RepairsEditor } from "@/components/inventory/repairs-editor";
import { DEFAULT_GRADES } from "@/components/inventory/price-rules";
import { SupplierSkuDialog } from "@/components/inventory/supplier-sku-dialog";
import { PhotosEditor, PriceRules, VariantsEditor } from "@/components/inventory/price-rules";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { classifyStock, type InventoryItem } from "@/lib/inventory-data";
import type { ItemSupplier } from "@/lib/inventory-ops";
import { useCatalog } from "@/lib/catalog-context";
import { useStore } from "@/lib/store";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreSettings } from "@/lib/store-settings";
import { addToList, withInUse, type InventoryConfig, type InventoryListKey } from "@/lib/inventory-config";
import { CAP, allow } from "@/lib/capabilities";
import { formatINR, cn } from "@/lib/utils";

/* The cost side-channel shape consumed by addInventoryItem / updateInventoryItem
   (store.tsx). CP and Standard Labour Cost persist here, NEVER on the broadly
   readable inventory_items row (inv-design §2.1a). */
export type InventoryCostInput = { costPrice: number; standardLabourCost: number; configured: boolean };
/* Opening-stock side-channel → one ledger layer + Inward movement (parts only). */
export type InventoryOpeningInput = { qty: number; unitCost: number };

export type InventoryFormValues = {
  // identity
  kind: "part" | "service";            // Item Type source of truth; drives field rendering
  itemCode: string;                    // read-only; blank on create → server stamps PRT-000001
  serviceCode: string;                 // read-only; blank on create → server stamps SRV-000001
  name: string;
  sku: string;                         // optional external ref (NOT the id for new parts)
  barcode: string;                     // barcode / UPC
  barcodes: string[];                  // UI only: one barcode per piece when Qty > 1 (first one is saved as `barcode`)
  description: string;
  category: string;
  brandModel: string;                  // "Brand · Model" (the two pickers write this one string)
  vendor: string;                      // legacy label; on save it mirrors the main supplier
  uom: string;                         // UoM (part) / billing unit (service)
  // pricing — part
  costPrice: string;                   // CP → inventory_item_costs (§2.1a)
  sellingPrice: string;
  mrp: string;                         // part MRP · service retail (list) price
  wholesaleBuyingPrice: string;
  dealerPrice: string;
  distributorPrice: string;
  // pricing — service
  serviceCharge: string;
  standardLabourCost: string;          // → inventory_item_costs (§2.1a)
  // tax
  hsn: string;
  tax: string;                         // GST % on the selling price (SP)
  costTax: string;                     // GST % on the cost price (CP)
  // stock — part (CREATE ONLY for opening — §2.4)
  trackStock: boolean;
  currentStock: string;                // = OPENING BALANCE on CREATE only (stock already on the shelf for this SKU + supplier)
  buyingQty: string;                   // CREATE only: pieces being bought now (posted as a purchase receipt)
  openingUnitCost: string;             // Opening Stock Unit Cost (create only)
  minStock: string;
  maxStock: string;
  store: string;
  // internal
  mode: string;                        // retained, hidden, defaulted "Both"
  // ── 0133
  condition: string;                   // New / Refurbished / Used / Open box ("" = not set)
  physicalLocation: string;            // shelf / bin
  warrantyMonths: string;              // "" = no warranty
  trackUnits: boolean;                 // every received piece gets its own Unit ID
  suppliers: ItemSupplier[];           // many vendors per SKU
  jobDays: string; jobHours: string; jobMins: string;  // service: average job time
  flagNote: string;                    // service: internal note
  attachedParts: string[];             // service: SKUs normally used
  showOnPos: boolean;
  showOnWidget: boolean;
  billing: "fixed" | "hourly";         // service
  // ── 0135 price rules, photos, variants
  promoPrice: string; promoStart: string; promoEnd: string; minPrice: string;
  commissionType: "none" | "percent" | "fixed"; commissionValue: string;
  groupPrices: Record<string, string>;     // customer group id -> price
  images: string[];
  variantsOn: boolean; variantGroup: string; variantLabel: string; grade: string;
  // ── 0143 item description + repairs
  color: string;                       // part colour
  nameAuto: boolean;                   // UI only: the name follows Brand → Model → Item → Quality → Colour
  repairs: RepairDraft[];              // repair services offered with this part (saved as linked service items)
};
/** A repair offered with a part. Saved as its own service item that lists this part in attachedParts. */
export type RepairDraft = {
  key: string;                         // UI row key
  serviceId?: string;                  // set when the repair already exists
  name: string;
  charge: string;                      // what the customer pays (before GST)
  labourCost: string;                  // internal labour cost (cost-gated)
  minutes: string;                     // average job time in minutes
  warranty: string;                    // months, "" = none
  separate?: boolean;                  // a stand-alone repair, not linked to this part
  saved?: boolean;                     // UI only: saved and unchanged since
};
export const newRepairDraft = (name = "", separate = false): RepairDraft => ({ key: crypto.randomUUID(), name, charge: "", labourCost: "", minutes: "", warranty: "", separate });
/** Repair rows for an existing part: every service that lists the part in attachedParts. */
export function repairDraftsFor(partId: string, inventory: InventoryItem[]): RepairDraft[] {
  return inventory
    .filter((i) => (i.kind ?? (i.type === "Service" ? "service" : "part")) === "service" && (i.attachedParts ?? []).includes(partId))
    .map((i) => ({
      key: i.id, serviceId: i.id, name: i.name,
      charge: i.serviceCharge != null ? String(i.serviceCharge || "") : String(i.regularSellingPrice || ""),
      labourCost: i.standardLabourCost != null ? String(i.standardLabourCost || "") : "",
      minutes: i.avgJobMinutes ? String(i.avgJobMinutes) : "",
      warranty: i.warrantyMonths != null ? String(i.warrantyMonths) : "",
    }));
}
/** Item name built from the description, e.g. "Apple iPhone 15 Pro Display (Premium, Black)". */
export function buildItemName(v: Pick<InventoryFormValues, "brandModel" | "category" | "grade" | "color">): string {
  const [brand, ...rest] = v.brandModel.split(" · ");
  const model = rest.join(" ");
  // Skip the brand when the model already starts with it ("Samsung" + "Samsung A54").
  const head = [model && brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? "" : brand, model, v.category].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
  const tail = [v.grade, v.color].map((x) => x.trim()).filter(Boolean).join(", ");
  return tail ? `${head}${head ? " " : ""}(${tail})` : head;
}

export const CONDITIONS = ["New", "Refurbished", "Used", "Open box"] as const;
export const WARRANTY_CHOICES = [
  { label: "None", value: "" }, { label: "1 mo", value: "1" }, { label: "3 mo", value: "3" },
  { label: "6 mo", value: "6" }, { label: "1 yr", value: "12" }, { label: "2 yr", value: "24" },
];
/** Supplier warranty on a part. "0" = Testing only (checked on receipt, no cover after); anything else is months. */
export const PART_WARRANTY_CHOICES = [
  { label: "Testing", desc: "Test period only", value: "0" }, { label: "1 M", desc: "1 month", value: "1" }, { label: "3 M", desc: "3 months", value: "3" },
  { label: "1 Y", desc: "12 months", value: "12" },
];
const partWarrantyText = (v: string) => (v === "" ? "" : v === "0" ? "Testing only" : Number(v) % 12 === 0 && Number(v) >= 12 ? `${Number(v) / 12} year${Number(v) === 12 ? "" : "s"}` : `${v} month${v === "1" ? "" : "s"}`);
const JOB_PRESETS = [
  { label: "30 min", d: "", h: "", m: "30" }, { label: "1 hr", d: "", h: "1", m: "" },
  { label: "2 hr", d: "", h: "2", m: "" }, { label: "1 day", d: "1", h: "", m: "" },
];

export function emptyInventoryForm(d?: InventoryConfig["defaults"]): InventoryFormValues {
  return {
    kind: "part",
    itemCode: "", serviceCode: "",
    name: "", sku: "", barcode: "", barcodes: [], description: "", category: "", brandModel: "", vendor: "",
    uom: d?.unit ?? "Piece",
    costPrice: "", sellingPrice: "", mrp: "", wholesaleBuyingPrice: "", dealerPrice: "", distributorPrice: "",
    serviceCharge: "", standardLabourCost: "",
    hsn: "", tax: String(d?.gstRate ?? 0), costTax: "0",
    trackStock: d?.trackStock ?? true, currentStock: "", buyingQty: "", openingUnitCost: "", minStock: d?.minStock != null ? String(d.minStock) : "", maxStock: d?.maxStock != null ? String(d.maxStock) : "", store: "",
    mode: "Both",
    condition: "", physicalLocation: "", warrantyMonths: "", trackUnits: true, suppliers: [],
    jobDays: "", jobHours: "", jobMins: "", flagNote: "", attachedParts: [],
    showOnPos: true, showOnWidget: true, billing: "fixed",
    promoPrice: "", promoStart: "", promoEnd: "", minPrice: "", commissionType: "none", commissionValue: "", groupPrices: {}, images: [],
    variantsOn: false, variantGroup: "", variantLabel: "", grade: "",
    color: "", nameAuto: true, repairs: [],
  };
}

export function inventoryFormFromItem(item: InventoryItem, suppliers: ItemSupplier[] = []): InventoryFormValues {
  const kind = item.kind ?? (item.type === "Service" ? "service" : "part");
  const numOrBlank = (n: number | undefined) => (n === undefined || n === null ? "" : String(n || ""));
  const mins = item.avgJobMinutes ?? 0;
  const numStr = (n: number) => (n > 0 ? String(n) : "");
  // A legacy single-vendor label becomes the first (main) supplier row, so the
  // old data shows up in the new editor and is saved properly on the next edit.
  const sup = suppliers.length > 0 || !item.vendor
    ? suppliers
    : [{ id: crypto.randomUUID(), itemId: item.id, vendorId: "", vendorName: item.vendor, supplierSku: "", isPreferred: true, notes: "" } as ItemSupplier];
  return {
    kind,
    itemCode: item.itemCode ?? "",
    serviceCode: item.serviceCode ?? "",
    name: item.name,
    sku: item.id,
    barcode: item.barcode ?? "",
    barcodes: item.barcode ? [item.barcode] : [],
    description: item.description ?? "",
    category: item.category,
    brandModel: item.brandModel ?? "",
    vendor: item.vendor ?? "",
    uom: item.uom || "Piece",
    // Cost fields are undefined for a non-cost user (RLS returns no row) ⇒ blank + masked.
    costPrice: numOrBlank(item.costPrice),
    sellingPrice: numOrBlank(item.sellingPrice ?? item.regularSellingPrice),
    mrp: numOrBlank(item.mrp),
    wholesaleBuyingPrice: numOrBlank(item.wholesaleBuyingPrice),
    dealerPrice: numOrBlank(item.dealerPrice),
    distributorPrice: numOrBlank(item.distributorPrice),
    serviceCharge: numOrBlank(item.serviceCharge ?? item.regularSellingPrice),
    standardLabourCost: numOrBlank(item.standardLabourCost),
    hsn: item.hsnCode === "—" ? "" : (item.hsnCode ?? ""),
    tax: String(item.tax || "18"),
    costTax: item.costTax != null ? String(item.costTax) : String(item.tax || "0"),
    // On edit the opening fields are NOT re-editable (stock changes only via
    // Purchase/Stock In). currentStock is shown read-only; no openingUnitCost.
    trackStock: item.trackStock ?? (kind === "part"),
    currentStock: String(item.currentStock || ""),
    buyingQty: "",
    openingUnitCost: "",
    minStock: String(item.minStock || ""),
    maxStock: String(item.maxStock || ""),
    store: item.store || "",
    mode: item.mode || "Both",
    condition: item.condition ?? "",
    physicalLocation: item.physicalLocation ?? "",
    warrantyMonths: item.warrantyMonths != null ? String(item.warrantyMonths) : "",
    trackUnits: !!item.trackUnits,
    suppliers: sup,
    jobDays: numStr(Math.floor(mins / 1440)), jobHours: numStr(Math.floor((mins % 1440) / 60)), jobMins: numStr(mins % 60),
    flagNote: item.flagNote ?? "",
    attachedParts: item.attachedParts ?? [],
    showOnPos: item.showOnPos ?? true,
    showOnWidget: item.showOnWidget ?? true,
    billing: kind === "service" && item.uom === "Hour" ? "hourly" : "fixed",
    promoPrice: item.promoPrice != null ? String(item.promoPrice) : "",
    promoStart: item.promoStart ?? "", promoEnd: item.promoEnd ?? "",
    minPrice: item.minPrice != null ? String(item.minPrice) : "",
    commissionType: item.commissionType ?? "none",
    commissionValue: item.commissionValue ? String(item.commissionValue) : "",
    groupPrices: Object.fromEntries(Object.entries(item.groupPrices ?? {}).map(([k, v]) => [k, String(v)])),
    images: item.images ?? [],
    variantsOn: !!(item.variantGroup || item.variantLabel),
    variantGroup: item.variantGroup ?? "", variantLabel: item.variantLabel ?? "", grade: item.grade ?? "",
    color: item.color ?? "",
    // Keep following the description only if the saved name still matches it.
    nameAuto: !!item.name && item.name === buildItemName({ brandModel: item.brandModel ?? "", category: item.category, grade: item.grade ?? "", color: item.color ?? "" }),
    repairs: [],
  };
}

/** Validate the form. Returns an error message, or null when valid.
 *  `0` / `₹0` remain valid (design-system rule); only negatives and an opening
 *  quantity entered without an opening unit cost are rejected (FR-6, AC-8). */
export function validateInventoryForm(v: InventoryFormValues): string | null {
  if (!v.name.trim()) return "Item name is required";
  if (!v.category) return "Please select a category";
  const names = v.suppliers.map((s) => s.vendorName.trim().toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) return "The same supplier is listed twice";
  const neg = (x: string) => x !== "" && Number(x) < 0;
  if (neg(v.promoPrice) || neg(v.minPrice) || neg(v.commissionValue) || Object.values(v.groupPrices).some(neg)) return "Prices and commission can't be negative";
  if (v.commissionType === "percent" && Number(v.commissionValue) > 100) return "Commission can't be more than 100%";
  if (v.promoStart && v.promoEnd && v.promoEnd < v.promoStart) return "The promotion can't end before it starts";
  if (v.variantsOn && !v.variantGroup.trim()) return "Choose a variant group, or turn variants off";
  for (const r of v.repairs) {
    if (!r.name.trim() && (r.charge || r.labourCost || r.minutes || r.warranty)) return "Give each repair a name, or remove the empty row";
    if ((r.charge !== "" && Number(r.charge) < 0) || (r.labourCost !== "" && Number(r.labourCost) < 0)) return "Repair charges can't be negative";
  }
  if (v.kind === "part") {
    if (v.sellingPrice !== "" && Number(v.sellingPrice) < 0) return "Selling Price can't be negative";
    if (v.costPrice !== "" && Number(v.costPrice) < 0) return "Cost Price can't be negative";
    if (v.trackStock && (Number(v.currentStock || 0) > 0 || Number(v.buyingQty || 0) > 0) && v.openingUnitCost === "" && v.costPrice === "")
      return "Enter the Cost price for the stock you are adding";
    if (v.trackStock && v.trackUnits && (v.currentStock !== "" || v.buyingQty !== "")) {
      const q = Number(v.currentStock || 0) + Number(v.buyingQty || 0);
      if (!Number.isInteger(q)) return "Opening quantity must be a whole number when every piece gets its own ID";
      if (q > 2000) return "Create at most 2000 unit IDs at once. Enter a smaller opening quantity and receive the rest as stock.";
    }
  } else {
    if (v.serviceCharge !== "" && Number(v.serviceCharge) < 0) return "Sale price can't be negative";
    if (v.standardLabourCost !== "" && Number(v.standardLabourCost) < 0) return "Labour cost can't be negative";
    if (v.flagNote.length > 255) return "Flag note can be at most 255 characters";
  }
  return null;
}

/** The form fields that are MANDATORY (marked with `*` in the UI). */
export type InventoryFieldKey = keyof InventoryFormValues;

/** Returns the set of mandatory fields that are still empty/invalid so the UI
 *  can highlight each one with a red border and scroll to the first. Keep this
 *  in lockstep with `validateInventoryForm` (same required rules). Only the
 *  fields marked with `*` in the UI are mandatory — everything else is
 *  implicitly optional. `0` / `₹0` stay valid (design-system rule). */
export function invalidInventoryFields(v: InventoryFormValues, opts?: { requireSupplier?: boolean }): Set<InventoryFieldKey> {
  const bad = new Set<InventoryFieldKey>();
  if (!v.name.trim()) bad.add("name");
  if (!v.category) bad.add("category");
  if (opts?.requireSupplier && v.kind === "part" && !v.suppliers.some((s) => s.vendorName.trim())) bad.add("suppliers");
  return bad;
}

/** Scroll the first invalid field (by data-field key) into view and focus its
 *  first input, so a failed save visibly takes the user to the problem. Runs on
 *  the next frame so freshly-rendered rose borders are present. */
export function focusFirstInvalidField(invalid: Set<InventoryFieldKey>) {
  if (typeof document === "undefined" || invalid.size === 0) return;
  requestAnimationFrame(() => {
    for (const key of invalid) {
      const el = document.querySelector<HTMLElement>(`[data-field="${key}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.querySelector<HTMLElement>("input, button, textarea")?.focus({ preventScroll: true });
        break;
      }
    }
  });
}

/* The "was a cost entered?" test is a STRING-TRIM test, NOT a numeric test, so
   "0" ⇒ configured ₹0 and "" ⇒ no cost / not-configured (inv-design §2.1a). */
function buildCost(v: InventoryFormValues): InventoryCostInput | undefined {
  const field = v.kind === "service" ? v.standardLabourCost : v.costPrice;
  if (field.trim() === "") return undefined;
  return {
    costPrice: v.kind === "part" ? Number(v.costPrice || 0) : 0,
    standardLabourCost: v.kind === "service" ? Number(v.standardLabourCost || 0) : 0,
    configured: true,
  };
}

/** Average job time in minutes (0 → not set). */
export const jobMinutes = (v: Pick<InventoryFormValues, "jobDays" | "jobHours" | "jobMins">) =>
  Number(v.jobDays || 0) * 1440 + Number(v.jobHours || 0) * 60 + Number(v.jobMins || 0);

/** The name shown as the item's `vendor` label: the main supplier, else the first. */
export function mainSupplierName(v: Pick<InventoryFormValues, "suppliers" | "vendor">): string {
  const rows = v.suppliers.filter((s) => s.vendorName.trim());
  return (rows.find((s) => s.isPreferred) ?? rows[0])?.vendorName.trim() ?? (rows.length === 0 ? v.vendor.trim() : "");
}

/** Service billing unit. Keeps an existing custom unit (e.g. "Visit") when not hourly. */
const serviceUom = (v: InventoryFormValues) =>
  v.billing === "hourly" ? "Hour" : (v.uom && v.uom !== "Hour" && v.uom !== "Piece" ? v.uom : "Job");

/** Fields shared by create and update, so the two can never drift. */
function sharedPatch(v: InventoryFormValues) {
  const isService = v.kind === "service";
  const jm = jobMinutes(v);
  return {
    condition: isService ? undefined : (v.condition || undefined),
    physicalLocation: v.physicalLocation.trim() || undefined,
    warrantyMonths: v.warrantyMonths ? Number(v.warrantyMonths) : undefined,
    trackUnits: !isService && v.trackStock && v.trackUnits,
    avgJobMinutes: isService && jm > 0 ? jm : undefined,
    flagNote: isService ? (v.flagNote.trim() || undefined) : undefined,
    attachedParts: isService ? v.attachedParts : [],
    showOnPos: v.showOnPos,
    showOnWidget: v.showOnWidget,
    // Price rules (parts and services). Empty values are written as undefined so an
    // edit that clears a rule really clears it in the database.
    promoPrice: v.promoPrice !== "" ? Number(v.promoPrice) : undefined,
    promoStart: v.promoPrice !== "" ? (v.promoStart || undefined) : undefined,
    promoEnd: v.promoPrice !== "" ? (v.promoEnd || undefined) : undefined,
    minPrice: v.minPrice !== "" ? Number(v.minPrice) : undefined,
    groupPrices: Object.fromEntries(Object.entries(v.groupPrices).filter(([, x]) => x !== "").map(([k, x]) => [k, Number(x)])),
    commissionType: v.commissionType,
    commissionValue: v.commissionType === "none" ? 0 : Number(v.commissionValue || 0),
    images: v.images,
    variantGroup: !isService && v.variantsOn ? (v.variantGroup.trim() || undefined) : undefined,
    variantLabel: !isService && v.variantsOn ? (v.variantLabel.trim() || undefined) : undefined,
    grade: !isService ? (v.grade.trim() || undefined) : undefined,
    color: !isService ? (v.color.trim() || undefined) : undefined,
  };
}

/**
 * Build the persisted InventoryItem + optional cost/opening side-channels from
 * the form values. NO price tier is derived from another — CP, SP and each
 * advanced tier are independent stored values (inv-design §2.1a/§2.4). `store`
 * is the display label only; real multi-store scoping is stamped via
 * withStore() (branch_id) in the store's addInventoryItem.
 */
export function buildInventoryItem(
  v: InventoryFormValues,
  opts?: { store?: string },
): { item: InventoryItem; cost?: InventoryCostInput; opening?: InventoryOpeningInput } {
  const isService = v.kind === "service";
  // id = user SKU, or a widened collision-safe fallback (NEVER PRT-<ts> — the
  // sequential code is item_code/service_code, server-stamped on insert, §2.4).
  const rand4 = Math.random().toString(36).slice(2, 6);
  const id = v.sku.trim() || `SKU-${Date.now()}-${rand4}`;
  const sp = isService ? Number(v.serviceCharge || 0) : Number(v.sellingPrice || 0);
  const item: InventoryItem = {
    id,
    kind: v.kind,
    name: v.name.trim(),
    category: v.category,
    type: isService ? "Service" : "Product",
    mode: "Both",
    uom: isService ? serviceUom(v) : v.uom,
    store: opts?.store ?? (v.store.trim() || "Main Store"),
    active: true,
    // Opening stock never flows through item.currentStock — it is posted as a
    // ledger layer via the `opening` channel and set on the row by the store.
    currentStock: 0,
    // Public pricing. SP mirrors legacy regularSellingPrice/defaultPrice so
    // existing readers (owner stock value) keep working; advanced tiers are
    // stored EXACTLY as entered (no SP*multiplier derivation).
    defaultPrice: sp,
    regularSellingPrice: sp,
    sellingPrice: isService ? undefined : sp,
    serviceCharge: isService ? sp : undefined,
    // regularBuyingPrice is retained on the row but is NO LONGER the cost source
    // — 0 on new rows (never SP*0.7).
    regularBuyingPrice: 0,
    wholesaleBuyingPrice: isService ? 0 : Number(v.wholesaleBuyingPrice || 0),
    mrp: Number(v.mrp || 0),
    dealerPrice: isService ? 0 : Number(v.dealerPrice || 0),
    distributorPrice: isService ? 0 : Number(v.distributorPrice || 0),
    hsnCode: v.hsn || "—",
    tax: Number(v.tax || 18),
    costTax: Number(v.costTax || 0),
    minStock: isService ? 0 : Number(v.minStock || 0),
    maxStock: isService ? 0 : Number(v.maxStock || 0),
    reservedStock: 0,
    soldUnits: 0,
    purchasedUnits: 0,
    barcode: v.barcode.trim() || undefined,
    brandModel: v.brandModel.trim() || undefined,
    vendor: mainSupplierName(v) || undefined,
    description: v.description.trim() || undefined,
    trackStock: isService ? false : v.trackStock,
    ...sharedPatch(v),
  };
  const cost = buildCost(v);
  const openingQty = Number(v.currentStock || 0);
  const opening: InventoryOpeningInput | undefined =
    !isService && item.trackStock && openingQty > 0
      ? { qty: openingQty, unitCost: Number(v.openingUnitCost !== "" ? v.openingUnitCost : v.costPrice || 0) }
      : undefined;
  return { item, cost, opening };
}

/** The item-update patch (for edit) + optional cost side-channel (§2.4).
 *  Omits immutable item/service codes, stock and opening; never returns an
 *  opening layer. SYS-6 — an ordinary edit NEVER touches migration_flag and
 *  NEVER zeroes a flagged service's preserved stray min/max; the flag is cleared
 *  only through the dedicated reconcileMigrationFlag path. */
export function inventoryUpdateFromForm(
  v: InventoryFormValues,
): { patch: Partial<InventoryItem>; cost?: InventoryCostInput } {
  const isService = v.kind === "service";
  const sp = isService ? Number(v.serviceCharge || 0) : Number(v.sellingPrice || 0);
  // item_kind (and its legacy `type` mirror) is a PERMANENT identity and is
  // DELIBERATELY NOT in the update patch (review finding #10): the DB rejects a
  // kind change and the UI locks the control on edit, so an ordinary edit never
  // attempts to re-write the item's kind/type.
  const patch: Partial<InventoryItem> = {
    name: v.name.trim(),
    category: v.category,
    mode: "Both",
    uom: isService ? serviceUom(v) : v.uom,
    ...(v.store.trim() ? { store: v.store.trim() } : {}),
    active: true,
    defaultPrice: sp,
    regularSellingPrice: sp,
    sellingPrice: isService ? undefined : sp,
    serviceCharge: isService ? sp : undefined,
    wholesaleBuyingPrice: isService ? 0 : Number(v.wholesaleBuyingPrice || 0),
    mrp: Number(v.mrp || 0),
    dealerPrice: isService ? 0 : Number(v.dealerPrice || 0),
    distributorPrice: isService ? 0 : Number(v.distributorPrice || 0),
    hsnCode: v.hsn || "—",
    tax: Number(v.tax || 18),
    costTax: Number(v.costTax || 0),
    barcode: v.barcode.trim() || undefined,
    brandModel: v.brandModel.trim() || undefined,
    vendor: mainSupplierName(v) || undefined,
    description: v.description.trim() || undefined,
    trackStock: isService ? false : v.trackStock,
    ...sharedPatch(v),
    // SYS-6 — an ordinary edit NEVER clears the migration_flag and NEVER zeroes a
    // flagged service's preserved stray min/max evidence. The service form has no
    // stock controls, so for a part we still persist the entered min/max; for a
    // service we OMIT min/max from the patch so any preserved stray value (the
    // "service_with_stock" evidence) survives untouched. Clearing the flag — and
    // actually reconciling the stray current_stock — is a dedicated, verified,
    // audited action (reconcileMigrationFlag), not a side effect of a normal save.
  };
  // Only a part persists min/max from the form; a service leaves the stored
  // (possibly stray, flagged) values intact for reconciliation.
  if (!isService) {
    patch.minStock = Number(v.minStock || 0);
    patch.maxStock = Number(v.maxStock || 0);
  }
  const cost = buildCost(v);
  return { patch, cost };
}

/** Left-rail jump list for the Add / Edit Item page. */
export function itemSectionNav(kind: "part" | "service", opts: { suppliers: boolean; repairs?: boolean }) {
  return kind === "service"
    ? [
        { id: "sec-info", label: "Service information" },
        { id: "sec-pricing", label: "Repair charges" },
        { id: "sec-job", label: "Job details" },
        { id: "sec-photos", label: "Photos" },
      ]
    : [
        { id: "sec-info", label: "Details" },
        { id: "sec-pricing", label: "Pricing & tax" },
        ...(opts.repairs ? [{ id: "sec-repairs", label: "Repairs" }] : []),
        { id: "sec-stock", label: "Stock & units" },
        { id: "sec-more", label: "Additional details" },
        { id: "sec-variants", label: "Variants" },
        { id: "sec-photos", label: "Photos" },
        { id: "sec-notes", label: "Notes" },
      ];
}

/* ── layout helpers: a 12-column grid so short fields sit four-up ── */
const C2 = "col-span-6 sm:col-span-2";
const C3 = "col-span-6 sm:col-span-3";
/** SKU built from Brand, Model, Item, Quality and Colour, plus a stable 4-digit suffix. */
function buildAutoSku(v: Pick<InventoryFormValues, "brandModel" | "category" | "grade" | "color" | "sku">): string {
  const [brand = "", ...m] = v.brandModel.split(" · ");
  const clean = (t: string) => t.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim();
  const tok = (t: string, n = 3) => clean(t).replace(/\s+/g, "").slice(0, n);
  // Drop the brand from the model ("Acer Nitro" -> "Nitro") so it is not repeated.
  const modelRaw = m.join(" ");
  const model = modelRaw.toLowerCase().startsWith(brand.toLowerCase()) ? modelRaw.slice(brand.length) : modelRaw;
  const base = [tok(brand), tok(model, 4), tok(v.category), tok(v.grade), tok(v.color)].filter(Boolean).join("-");
  if (!base) return "";
  const keep = /-(\d{4})$/.exec(v.sku);
  return `${base}-${keep ? keep[1] : String(Date.now() % 10000).padStart(4, "0")}`;
}
const C4 = "col-span-12 sm:col-span-4";
const C6 = "col-span-12 sm:col-span-6";
const C12 = "col-span-12";
const Grid = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("grid grid-cols-12 gap-x-3 gap-y-3.5", className)}>{children}</div>
);

const ACCENT_LABEL: Record<FieldAccent, string> = {
  emerald: "text-emerald-700",
  blue: "text-[#4361EE]",
  rose: "text-rose-700",
};

function Field({
  label, required, hint, children, invalid, fieldKey, accent, className, aside, step,
}: {
  label: string;
  /** Numbered step chip before the label (ordered description fields). */
  step?: number;
  required?: boolean;
  /** Small action shown at the right end of the label row (e.g. a link). */
  aside?: React.ReactNode;
  hint?: string;
  children: React.ReactNode;
  /** When true, mark the field invalid: label turns rose and a required note shows. */
  invalid?: boolean;
  /** Stable key used as the scroll/focus target on a failed save. */
  fieldKey?: string;
  /** Semantic colour accent for the label (e.g. Cost vs Selling). */
  accent?: FieldAccent;
  /** Grid span (C2 / C3 / C4 / C6 / C12). */
  className?: string;
}) {
  return (
    // Hints live in an (i) tooltip, never an inline sub-line, so a hinted and a
    // non-hinted field keep an identical header height and rows stay aligned.
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)} data-field={fieldKey}>
      <div className="flex items-center gap-1">
        {step != null && <span className="mr-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#4361EE] text-[10px] font-bold text-white shadow-[0_2px_6px_-2px_rgba(67,97,238,0.6)]">{step}</span>}
        <Label className={cn("text-[12.5px] font-semibold leading-tight", invalid ? "text-rose-600" : accent && ACCENT_LABEL[accent])}>
          {label}
          {required && <span className="ml-0.5 text-rose-500">*</span>}
        </Label>
        {hint && <InfoHint content={hint} label={`About ${label}`} />}
        {aside && <span className="ml-auto min-w-0 leading-tight">{aside}</span>}
        {invalid && <span className="ml-auto text-[11px] font-medium text-rose-600">Required</span>}
      </div>
      <div>{children}</div>
    </div>
  );
}

/** A compact section card with an anchor id for the left jump list. */
function Card({ id, icon: Icon, title, hint, action, children }: {
  id: string; icon: React.ComponentType<{ className?: string }>; title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 rounded-2xl border border-border bg-card shadow-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60"><Icon className="h-3.5 w-3.5" /></span>
          <h3 className="font-display text-[14px] font-bold tracking-tight">{title}</h3>
          {hint && <InfoHint content={hint} label={`About ${title}`} />}
        </div>
        {action}
      </div>
      <div className="space-y-3.5 p-4">{children}</div>
    </section>
  );
}

/** A GST-rate control: preset dropdown (0/8/12/24) or a free "Custom %" input. */
function GstField({
  label, value, onChange, custom, setCustom, disabled, accent, className,
}: {
  label: string; value: string; onChange: (v: string) => void; custom: boolean; setCustom: (b: boolean) => void;
  disabled?: boolean; accent?: FieldAccent; className?: string;
}) {
  return (
    <Field label={label} accent={accent} className={className}>
      {custom ? (
        <div className="flex gap-1.5">
          <Input type="number" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="%" disabled={disabled} accent={accent} iconRight={<span className="text-[12px] text-muted-foreground">%</span>} />
          <Button type="button" variant="outline" size="md" className="h-[34px] shrink-0 rounded-xl px-2.5 text-[12px]" disabled={disabled} onClick={() => { setCustom(false); onChange("0"); }}>Presets</Button>
        </div>
      ) : (
        <Select
          value={GST_PRESETS.includes(value) ? value : "custom"}
          onChange={(e) => { if (e.target.value === "custom") { setCustom(true); return; } onChange(e.target.value); }}
          className="h-[34px] px-3 text-[13px]"
          disabled={disabled}
          accent={accent}
          options={GST_OPTIONS.map((t) => ({ value: t, label: t === "custom" ? "Custom…" : `${t}%` }))}
        />
      )}
    </Field>
  );
}

/** A read-only auto-code chip (Item Code / Service Code). Blank on create. */
function CodeChip({ label, code }: { label: string; code: string }) {
  return (
    <span title={code ? `${label} · permanent, auto-generated` : `${label} is assigned when you save`} className="inline-flex h-6 items-center gap-1.5 rounded-full bg-muted/50 px-2.5 font-mono text-[11px] text-muted-foreground ring-1 ring-inset ring-border">
      <Lock className="h-3 w-3" />{code || `${label} · on save`}
    </span>
  );
}

/** One small figure in the price strip. */
function Stat({ label, value, tone, strong }: { label: string; value: string; tone?: FieldAccent | "rose" | "cost" | "sell" | "gain" | "loss"; strong?: boolean }) {
  // One cell of the full-width price summary bar (cells share the bar's frame).
  return (
    <div className={cn("min-w-0 px-4 py-2.5", tone === "cost" || tone === "loss" ? "bg-rose-100" : tone === "sell" ? "bg-emerald-100" : tone === "gain" ? "bg-teal-50" : tone === "rose" ? "bg-rose-50" : tone === "emerald" ? "bg-emerald-100" : tone === "blue" ? "bg-[#DCE3FB]" : "bg-[#F1F3FA]")}>
      <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("tnum mt-0.5 truncate leading-tight", strong ? "font-display text-[17px] font-extrabold" : "text-[15px] font-bold text-foreground", tone === "emerald" && "text-emerald-700", (tone === "cost" || tone === "loss") && "text-rose-700", tone === "sell" && "text-emerald-700", tone === "gain" && "text-teal-700", tone === "blue" && "text-[#4361EE]", tone === "rose" && "text-rose-600")}>{value}</p>
    </div>
  );
}

/** GST rate choices for the pricing section. "custom" reveals a free % input. */
const GST_OPTIONS = ["0", "8", "12", "24", "custom"] as const;
const GST_PRESETS = ["0", "8", "12", "24"];
const COLORS = ["Black", "White", "Silver", "Gold", "Graphite", "Blue", "Red", "Green", "Purple", "Pink", "Titanium"];
const round2 = (n: number) => Math.round(n * 100) / 100;

export function InventoryItemFields({
  values,
  onChange,
  /** False when the surrounding form is read-only (view-tier user). */
  canEdit = true,
  /** When true the opening-stock inputs, suppliers and unit IDs are hidden so no
   *  opening balance can be established here. The invoice-side Add Inventory
   *  modal sets this — invoice flows never establish stock (FR-8/AC-9). */
  hideOpeningStock = false,
  /** Item is being created from a purchase (Direct Purchase / PO). The quantity and cost typed
   *  here become the purchase LINE; stock is added only when that purchase is received. */
  purchaseMode = false,
  /** When true the Item Type control is read-only (edit mode). item_kind is a
   *  PERMANENT identity: the per-org PRT-/SRV- code is kind-specific and never
   *  re-stamped on update, so a kind flip would strand the code's identity. The
   *  DB enforces this too (inventory_items_lock_code rejects a kind change —
   *  review finding #10); locking the control here keeps the UI honest. */
  lockItemType = false,
  /** When the type is locked, let the page render the read-only Item Type chip
   *  itself (e.g. on the same line as its tabs) instead of this form. */
  hideLockedItemType = false,
  /** Mandatory fields that failed validation on the last save attempt. */
  invalidFields,
  /** Show the Repairs section (the page saves the rows as linked repair services). */
  showRepairs = false,
  /** Saves one separate repair right away (without saving the part). */
  onSaveSeparateRepair,
}: {
  values: InventoryFormValues;
  onChange: (patch: Partial<InventoryFormValues>) => void;
  canEdit?: boolean;
  hideOpeningStock?: boolean;
  purchaseMode?: boolean;
  lockItemType?: boolean;
  hideLockedItemType?: boolean;
  invalidFields?: Set<InventoryFieldKey>;
  showRepairs?: boolean;
  onSaveSeparateRepair?: (r: RepairDraft) => Promise<boolean>;
}) {
  const { can } = usePermissions();
  const { inventory } = useStore();
  const catalog = useCatalog();
  const canViewCost = allow(can, CAP.sensitive.viewCost);
  const canEditCost = canEdit && allow(can, CAP.sensitive.editCost);
  const showSuppliers = !hideOpeningStock && allow(can, CAP.inventory.vendors);
  const isEdit = lockItemType;
  // Item lists come from Settings → Inventory. A value added here is saved to that list for everyone
  // when the user may manage inventory settings, otherwise it stays for this session only.
  const { settings, updateSettings } = useStoreSettings();
  const invCfg = settings.inventoryConfig;
  const canManageLists = allow(can, CAP.settings.inventorySettings);
  const [sessionExtra, setSessionExtra] = useState<Partial<Record<InventoryListKey, string[]>>>({});
  const addOpt = (key: InventoryListKey, value: string) => {
    if (canManageLists) updateSettings({ inventoryConfig: { ...invCfg, [key]: addToList(invCfg[key], value) } });
    else setSessionExtra((e) => ({ ...e, [key]: addToList(e[key] ?? [], value) }));
  };
  const listOf = (key: InventoryListKey, inUse: (string | undefined | null)[] = []) => withInUse([...invCfg[key], ...(sessionExtra[key] ?? [])], inUse);
  const categories = useMemo(() => listOf("categories", inventory.map((i) => i.category)), [invCfg, sessionExtra, inventory]); // eslint-disable-line react-hooks/exhaustive-deps
  const uoms = useMemo(() => ["Quantity", ...listOf("units", inventory.map((i) => i.uom)).filter((u) => u.toLowerCase() !== "quantity")], [invCfg, sessionExtra, inventory]); // eslint-disable-line react-hooks/exhaustive-deps
  const [extraBrands, setExtraBrands] = useState<string[]>([]);
  const [extraModels, setExtraModels] = useState<string[]>([]);
  const [skuDialog, setSkuDialog] = useState(false);
  const { vendors } = useInventoryOps();
  const [addVendorOpen, setAddVendorOpen] = useState(false);
  const mainSupplier = values.suppliers.find((x) => x.isPreferred) ?? values.suppliers[0];
  const supplierOptions = useMemo(() => {
    const names = new Set(vendors.filter((v) => v.active).map((v) => v.name));
    if (mainSupplier?.vendorName) names.add(mainSupplier.vendorName);
    return [...names].sort((a, b) => a.localeCompare(b)).map((n) => ({ label: n, value: n }));
  }, [vendors, mainSupplier?.vendorName]);
  function pickSupplier(name: string) {
    const v = vendors.find((x) => x.name === name);
    const base = mainSupplier ?? newSupplierDraft(true);
    const row = { ...base, vendorName: name, vendorId: v?.id ?? "", leadTimeDays: v?.leadTimeDays ?? base.leadTimeDays, isPreferred: true };
    set({ suppliers: [row, ...values.suppliers.filter((x) => x.id !== base.id).map((x) => ({ ...x, isPreferred: false }))] });
  }
  const gradeOptions = useMemo(() => listOf("grades", inventory.map((i) => i.grade)), [invCfg, sessionExtra, inventory]); // eslint-disable-line react-hooks/exhaustive-deps
  const colorOptions = useMemo(() => listOf("colours", inventory.map((i) => i.color)), [invCfg, sessionExtra, inventory]); // eslint-disable-line react-hooks/exhaustive-deps
  // "custom" GST mode when the stored rate isn't one of the presets.
  const [customGst, setCustomGst] = useState(() => !GST_PRESETS.includes(values.tax));
  const [customCostGst, setCustomCostGst] = useState(() => !GST_PRESETS.includes(values.costTax));

  const isService = values.kind === "service";
  const bad = (k: InventoryFieldKey) => invalidFields?.has(k) ?? false;
  // While nameAuto is on, the item name follows Brand → Model → Item → Quality → Colour.
  // Typing the name yourself turns it off; the wand button turns it back on.
  const NAME_PARTS = ["brandModel", "category", "grade", "color", "nameAuto"] as const;
  const set = (patch: Partial<InventoryFormValues>) => {
    if ("name" in patch && !("nameAuto" in patch)) { onChange({ ...patch, nameAuto: false }); return; }
    const next = { ...values, ...patch };
    if (next.kind === "part" && next.nameAuto && NAME_PARTS.some((k) => k in patch)) {
      const auto: Partial<InventoryFormValues> = { ...patch, name: buildItemName(next) };
      if (!isEdit) auto.sku = buildAutoSku(next);
      onChange(auto);
      return;
    }
    onChange(patch);
  };
  // Custom warranty: on while the user picked it, or when a saved value isn't one of the presets.
  const [customWarrantyOn, setCustomWarranty] = useState(false);
  const customWarranty = customWarrantyOn || (values.warrantyMonths !== "" && !PART_WARRANTY_CHOICES.some((w) => w.value === values.warrantyMonths));

  /* Brand / Model pickers write ONE "Brand · Model" string (the existing format). */
  const [brand, ...modelParts] = values.brandModel.split(" · ");
  const model = modelParts.join(" · ");
  const setBrandModel = (b: string, m: string) => set({ brandModel: [b, m].filter(Boolean).join(" · ") });
  const brandOptions = useMemo(() => [...new Set([...extraBrands, ...catalog.brands.map((b) => b.name).filter(Boolean)])].sort((a, b) => a.localeCompare(b)), [catalog.brands, extraBrands]);
  const modelOptions = useMemo(() => {
    const ids = new Set(catalog.brands.filter((b) => b.name === brand).map((b) => b.id));
    return [...new Set([...extraModels, ...catalog.models.filter((m) => ids.has(m.brandId)).map((m) => m.name)])].sort((a, b) => a.localeCompare(b));
  }, [catalog.brands, catalog.models, brand, extraModels]);

  /* ── price maths ── */
  const costKey = isService ? "standardLabourCost" : "costPrice";
  const spKey = isService ? "serviceCharge" : "sellingPrice";
  const costStr = values[costKey];
  const spStr = values[spKey];
  const costBase = Number(costStr || 0);
  const baseAmount = Number(spStr || 0);
  const gstRate = Number(values.tax || 0);
  const costGstRate = Number(values.costTax || 0);
  const costGross = costBase + Math.max(0, costBase) * (costGstRate / 100);
  const finalPrice = baseAmount + Math.max(0, baseAmount) * (gstRate / 100);
  const profit = baseAmount - costBase;
  const marginPct = baseAmount > 0 && costStr !== "" ? round2((profit / baseAmount) * 100) : null;

  const onCost = (v: string) => set({ [costKey]: v });
  const onSp = (v: string) => set({ [spKey]: v });
  const health = useMemo(() => {
    const c = Number(values.currentStock || 0) + (purchaseMode ? 0 : Number(values.buyingQty || 0));
    const mn = Number(values.minStock || 0);
    const mx = Number(values.maxStock || 0);
    if (isService || !values.trackStock || (!values.minStock && !values.maxStock)) return null;
    return classifyStock(c, mn, mx || mn + 1);
  }, [values.currentStock, values.buyingQty, purchaseMode, values.minStock, values.maxStock, values.trackStock, isService]);

  /* Qty pill (opening stock) + one barcode per piece. Scanning or typing fills the next empty slot. */
  const showQty = !isEdit && !hideOpeningStock && values.trackStock;
  // Pieces being bought now (the barcode slots follow this). In a purchase popup the single quantity IS the buying quantity.
  const buyKey = purchaseMode ? "currentStock" : "buyingQty";
  const qtyN = Math.max(1, Math.min(500, Math.floor(Number(values[buyKey] || 0)) || 1));
  const multiBarcode = showQty && qtyN > 1;
  const [bcDraft, setBcDraft] = useState("");
  const scanBoxRef = useRef<HTMLDivElement>(null);
  const scanCount = values.barcodes.length;
  useEffect(() => { const el = scanBoxRef.current; if (el) el.scrollTop = el.scrollHeight; }, [scanCount]);
  const barcodeList = values.barcodes.slice(0, qtyN);
  function addBarcode(raw: string) {
    const code = raw.trim();
    if (!code) return;
    if (!multiBarcode) { set({ barcode: code, barcodes: [code] }); setBcDraft(""); return; }
    if (barcodeList.length >= qtyN || barcodeList.includes(code)) { setBcDraft(""); return; }
    const next = [...barcodeList, code];
    set({ barcodes: next, barcode: next[0] });
    setBcDraft("");
  }
  function removeBarcode(i: number) {
    const next = barcodeList.filter((_, k) => k !== i);
    set({ barcodes: next, barcode: next[0] ?? "" });
  }

  const money = <span className="text-[13px]">₹</span>;
  // Selling below cost (both entered): the strip turns red and says loss instead of profit.
  const isLoss = costStr !== "" && spStr !== "" && profit < 0;
  const priceStrip = (
    <div className="mt-auto space-y-2">
      <div className="grid grid-cols-2 divide-x-2 divide-y-2 divide-[#8E9CE8] overflow-hidden rounded-xl border-2 border-[#8E9CE8] sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none sm:divide-y-0">
        {canViewCost && <Stat label="Cost Price" value={formatINR(costGross)} tone="cost" strong />}
        <Stat label="Selling Price" value={formatINR(finalPrice)} tone={isLoss ? "loss" : "sell"} strong />
        {canViewCost && (
          <>
            <Stat label={isLoss ? "Gross Loss" : "Gross Profit"} value={costStr === "" ? "—" : formatINR(profit)} tone={costStr === "" ? undefined : isLoss ? "loss" : "gain"} strong />
            <Stat label={isLoss ? "Loss Margin" : "Profit Margin"} value={marginPct === null ? "—" : `${marginPct}%`} tone={marginPct === null ? undefined : isLoss ? "loss" : "gain"} strong />
          </>
        )}
      </div>
    </div>
  );
  /** GST breakup in rupees for a price + rate: CGST + SGST halves, and the total. */
  const gstBreak = (base: number, rate: number) => {
    const gst = Math.max(0, base) * (rate / 100);
    return { half: gst / 2, gst, total: Math.max(0, base) + gst };
  };
  const GstBreakup = ({ base, rate, tone }: { base: number; rate: number; tone: "rose" | "emerald" }) => {
    const b = gstBreak(base, rate);
    return (
      <div className={cn("rounded-xl border-2 bg-white/80 px-3 py-2 text-[12px]", tone === "rose" ? "border-rose-400" : "border-emerald-400")}>
        <div className="flex justify-between text-muted-foreground"><span>CGST ({rate / 2}%)</span><span className="tabular-nums">{formatINR(b.half)}</span></div>
        <div className="flex justify-between text-muted-foreground"><span>SGST ({rate / 2}%)</span><span className="tabular-nums">{formatINR(b.half)}</span></div>
        <div className="mt-1 flex justify-between border-t border-border/70 pt-1 text-[12.5px] font-bold text-foreground"><span>Total incl. GST</span><span className={cn("tabular-nums", tone === "rose" ? "text-rose-700" : "text-emerald-700")}>{formatINR(b.total)}</span></div>
      </div>
    );
  };

  const unitCode = values.sku.trim() || "SKU";
  const openingQty = Number(values.currentStock || 0) + (purchaseMode ? 0 : Number(values.buyingQty || 0));
  const pad = (n: number) => String(n).padStart(4, "0");

  return (
    <div className="space-y-4">
      {/* Item Type is shown (read-only) only for an existing item. New items are always parts;
          repairs are added inside the part (Repairs section). */}
      {lockItemType && !hideLockedItemType && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-input bg-muted/40 px-3 text-[13px] font-medium">
            {isService ? <Wrench className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />}
            {isService ? "Repair Service / Labour" : "Part / Product"}
          </span>
          <span className="text-[11px] text-muted-foreground">Item Type is permanent and can&apos;t be changed after creation.</span>
        </div>
      )}
      {/* ───────────────────────── REPAIR SERVICE ───────────────────────── */}
      {isService ? (
        <>
          <Card id="sec-info" icon={Wrench} title="Service information" action={<CodeChip label="Service code" code={values.serviceCode} />}>
            <Grid>
              <Field label="Service name" required invalid={bad("name")} fieldKey="name" className={C6}>
                <Input value={values.name} onChange={(e) => set({ name: e.target.value })} invalid={bad("name")} placeholder="e.g. Water damage treatment" />
              </Field>
              <Field label="Category" required invalid={bad("category")} fieldKey="category" className={C3}>
                <InlineCombo value={values.category} onChange={(v) => set({ category: v })} options={categories} onCreate={(n) => addOpt("categories", n)} placeholder="Select category" createLabel="Create category" invalid={bad("category")} />
              </Field>
              <Field label="Brand" className={C3}>
                <InlineCombo value={brand ?? ""} onChange={(v) => setBrandModel(v, "")} options={brandOptions} onCreate={(n) => { setExtraBrands((b) => [n, ...b]); setBrandModel(n, ""); }} placeholder="Any brand" createLabel="Add brand" />
              </Field>
              <Field label="Model" className={C3}>
                <InlineCombo value={model} onChange={(v) => setBrandModel(brand ?? "", v)} options={modelOptions} onCreate={(n) => { setExtraModels((m) => [n, ...m]); setBrandModel(brand ?? "", n); }} placeholder={brand ? "Any model" : "Pick a brand first"} createLabel="Add model" />
              </Field>
              <Field label="Parts used" hint="Parts normally fitted for this repair. This is a reference list for staff; it does not add the parts to a bill or take stock by itself." className="col-span-12 sm:col-span-9">
                <div className="space-y-2">
                  {values.attachedParts.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {values.attachedParts.map((sku) => (
                        <span key={sku} className="inline-flex h-6 items-center gap-1 rounded-full bg-[#EEF1FD] pl-2.5 pr-1 text-[12px] font-medium text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60">
                          <span className="max-w-[200px] truncate">{inventory.find((i) => i.id === sku)?.name ?? sku}</span>
                          <button type="button" aria-label="Remove part" onClick={() => set({ attachedParts: values.attachedParts.filter((x) => x !== sku) })} className="grid h-4 w-4 place-items-center rounded-full hover:bg-[#4361EE]/15"><X className="h-3 w-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <InventorySearchBox kind="part" autoFocus={false} placeholder="Search a part to attach…" onSelect={(it) => !values.attachedParts.includes(it.id) && set({ attachedParts: [...values.attachedParts, it.id] })} />
                </div>
              </Field>
            </Grid>
          </Card>

          <Card id="sec-pricing" icon={IndianRupee} title="Repair charges"
            action={<ChoiceChips ariaLabel="Billing basis" value={values.billing} onChange={(v) => set({ billing: v })} options={[{ label: "Fixed price", value: "fixed" }, { label: "Per hour", value: "hourly" }]} />}>
            <Grid>
              {canViewCost && (
                <Field label="Labour cost" hint="Standard / estimated cost to you. Not the actual job cost." accent="emerald" className={C3}>
                  <Input type="number" inputMode="decimal" value={values.standardLabourCost} onChange={(e) => onCost(e.target.value)} placeholder="Not set" disabled={!canEditCost} accent="emerald" iconLeft={money} />
                </Field>
              )}
              <Field label={values.billing === "hourly" ? "Sale price / hr" : "Sale price"} hint="What the customer pays, before GST." accent="blue" className={C3}>
                <Input type="number" inputMode="decimal" value={values.serviceCharge} onChange={(e) => onSp(e.target.value)} placeholder="0" accent="blue" iconLeft={money} />
              </Field>
              <Field label="Retail price" hint="List price shown struck through next to the sale price." className={C3}>
                <Input type="number" inputMode="decimal" value={values.mrp} onChange={(e) => set({ mrp: e.target.value })} placeholder="0" iconLeft={money} />
              </Field>
              <GstField label="GST on sale" value={values.tax} onChange={(v) => set({ tax: v })} custom={customGst} setCustom={setCustomGst} accent="blue" className={C3} />
              {canViewCost && <GstField label="GST on cost" value={values.costTax} onChange={(v) => set({ costTax: v })} custom={customCostGst} setCustom={setCustomCostGst} disabled={!canEditCost} accent="emerald" className={C3} />}
              <Field label="SAC / HSN" className={C3}>
                <Input value={values.hsn} onChange={(e) => set({ hsn: e.target.value })} placeholder="9987" className="font-mono" />
              </Field>
            </Grid>
            {priceStrip}
            <PriceRules values={values} set={set} standard={baseAmount} canEdit={canEdit} canSeeCommission={canViewCost} noun="service" />
          </Card>

          <Card id="sec-job" icon={Clock} title="Job details">
            <Grid>
              <Field label="Average job time" hint="How long this repair usually takes. Pick a preset or type days, hours and minutes." className={C6}>
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    {([["jobDays", "d"], ["jobHours", "h"], ["jobMins", "m"]] as const).map(([k, u]) => (
                      <div key={k} className="w-[78px]"><Input type="number" inputMode="numeric" value={values[k]} onChange={(e) => set({ [k]: e.target.value })} placeholder="0" iconRight={<span className="text-[11px] text-muted-foreground">{u}</span>} /></div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {JOB_PRESETS.map((p) => {
                      const on = values.jobDays === p.d && values.jobHours === p.h && values.jobMins === p.m;
                      return <button key={p.label} type="button" onClick={() => set({ jobDays: p.d, jobHours: p.h, jobMins: p.m })} className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11.5px] font-medium ring-1 ring-inset", on ? "bg-[#4361EE] text-white ring-[#4361EE]" : "bg-card ring-input hover:ring-[#4361EE]/50")}>{p.label}</button>;
                    })}
                  </div>
                </div>
              </Field>
              <Field label="Warranty on this repair" className={C6}>
                <ChoiceChips ariaLabel="Warranty" value={values.warrantyMonths} onChange={(v) => set({ warrantyMonths: v })} options={WARRANTY_CHOICES} />
              </Field>
              <Field label="Description" className={C12}>
                <Textarea rows={2} value={values.description} onChange={(e) => set({ description: e.target.value })} placeholder="What the repair covers" />
              </Field>
              <Field label="Flag note" hint="An internal note staff see when they pick this service, for example 'Check for liquid indicator first'. Never printed for the customer." className={C12}>
                <div className="relative">
                  <Textarea rows={2} maxLength={255} value={values.flagNote} onChange={(e) => set({ flagNote: e.target.value })} placeholder="Internal note for staff" />
                  <span className="pointer-events-none absolute bottom-1.5 right-2.5 text-[10.5px] tabular-nums text-muted-foreground">{values.flagNote.length} / 255</span>
                </div>
              </Field>
            </Grid>
          </Card>
          <Card id="sec-photos" icon={ImageIcon} title="Photos" hint="Shown in item lists and on the booking widget. The first photo is the main one. Up to 5.">
            <PhotosEditor images={values.images} onChange={(v) => set({ images: v })} disabled={!canEdit} />
          </Card>
        </>
      ) : (
        <>
          {/* ───────────────────────── PART / PRODUCT ───────────────────────── */}
          <Card id="sec-info" icon={Package} title="Details" action={
            <div className="flex items-center gap-2">
              {isEdit && <CodeChip label="SKU" code={values.sku} />}
              {showSuppliers && (
                <>
                  <div data-field="suppliers">
                    <Select value={mainSupplier?.vendorName ?? ""} onChange={(e) => pickSupplier(e.target.value)} options={supplierOptions} placeholder="Select supplier" required disabled={!canEdit} className={cn("h-[34px] w-[230px] shadow-[0_0_0_3px_rgba(67,97,238,0.10)]", bad("suppliers") ? "border-rose-500 bg-rose-50/60 shadow-[0_0_0_3px_rgba(244,63,94,0.15)]" : "border-[#4361EE]/60 bg-[#EEF1FD]/70 hover:border-[#4361EE]")} />
                  </div>
                  <Button type="button" variant="soft" size="md" className="h-[34px] shrink-0 gap-1 rounded-xl px-3 text-[12.5px]" disabled={!canEdit} onClick={() => setAddVendorOpen(true)}><Plus className="h-3.5 w-3.5" /> Add supplier</Button>
                </>
              )}
            </div>
          }>
            <div className="rounded-2xl border border-[#B3BFF6]/60 bg-gradient-to-br from-[#F5F7FF] via-white to-[#EEF1FD]/60 p-4">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#4361EE] text-white shadow-[0_4px_12px_-4px_rgba(67,97,238,0.7)]"><Wand2 className="h-3.5 w-3.5" /></span>
                  <div>
                    <p className="text-[13px] font-bold text-foreground">Describe the part</p>
                    <p className="text-[11.5px] text-muted-foreground">Fill these in order. The item name and SKU are built from them.</p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-3.5 sm:grid-cols-3 lg:grid-cols-5">
                <Field step={1} label="Brand">
                  <InlineCombo value={brand ?? ""} onChange={(v) => setBrandModel(v, "")} options={brandOptions} onCreate={(n) => { setExtraBrands((b) => [n, ...b]); setBrandModel(n, ""); }} placeholder="Select brand" createLabel="Add brand" />
                </Field>
                <Field step={2} label="Model">
                  <InlineCombo value={model} onChange={(v) => setBrandModel(brand ?? "", v)} options={modelOptions} onCreate={(n) => { setExtraModels((m) => [n, ...m]); setBrandModel(brand ?? "", n); }} placeholder={brand ? "Select model" : "Pick a brand first"} createLabel="Add model" />
                </Field>
                <Field step={3} label="Item" required invalid={bad("category")} fieldKey="category" hint="What the part is, for example Display, Battery or Back glass. It is also the item's category.">
                  <InlineCombo value={values.category} onChange={(v) => set({ category: v })} options={categories} onCreate={(n) => addOpt("categories", n)} placeholder="Select item" createLabel="Add item" invalid={bad("category")} />
                </Field>
                <Field step={4} label="Quality" hint="Quality grade, for example OEM, Premium or Incell.">
                  <InlineCombo value={values.grade} onChange={(v) => set({ grade: v })} options={gradeOptions} onCreate={(n) => { addOpt("grades", n); set({ grade: n }); }} placeholder="Select quality" createLabel="Add quality" />
                </Field>
                <Field step={5} label="Colour" className="col-span-2 sm:col-span-1">
                  <InlineCombo value={values.color} onChange={(v) => set({ color: v })} options={colorOptions} onCreate={(n) => { addOpt("colours", n); set({ color: n }); }} placeholder="Select colour" createLabel="Add colour" />
                </Field>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3.5 border-t border-[#B3BFF6]/50 pt-4 sm:grid-cols-[minmax(0,2.6fr)_minmax(0,1fr)_auto]">
                <Field
                  label="Item name"
                  required
                  invalid={bad("name")}
                  fieldKey="name"
                  hint="With Auto name on, the name is built from Brand, Model, Item, Quality and Colour and cannot be edited. Turn it off to type your own."
                  className=""
                >
                  <Input
                    value={values.name}
                    onChange={(e) => set({ name: e.target.value })}
                    readOnly={values.nameAuto}
                    invalid={bad("name")}
                    placeholder={values.nameAuto ? "Fills in from the fields above" : "Type the item name"}
                    className={cn("h-10 text-[14.5px] font-semibold", values.nameAuto && "cursor-not-allowed bg-muted/40")}
                  />
                </Field>
                <Field
                  label="SKU"
                  hint="Your own stock code. Leave blank to let the system create one. One SKU is one kind of part; each piece can also get its own Unit ID (see Stock & units)."
                  aside={isEdit && showSuppliers ? (() => {
                    const n = values.suppliers.reduce((a, s) => a + s.supplierSku.split(/[,;]+/).filter((x) => x.trim()).length, 0);
                    return (
                      <button type="button" onClick={() => setSkuDialog(true)} title="Add the SKU codes your suppliers use for this part" className="block max-w-full truncate text-[11px] font-semibold leading-tight text-[#4361EE] underline underline-offset-2 hover:text-[#3450D8]">
                        Multiple Supplier SKU{n > 0 ? ` (${n})` : ""}
                      </button>
                    );
                  })() : undefined}
                  className=""
                >
                  <div className="w-full">
                    <Input value={values.sku} onChange={(e) => set({ sku: e.target.value })} readOnly={values.nameAuto && !isEdit} placeholder={values.nameAuto ? "Fills in from the fields above" : "SKU-0001"} className={cn("h-10 w-full font-mono", values.nameAuto && !isEdit && "cursor-not-allowed bg-muted/40")} disabled={isEdit} />
                  </div>
                </Field>
                <div className="flex h-10 items-center justify-end gap-1.5 self-end whitespace-nowrap sm:pl-4">
                  <span className="text-[12px] font-semibold text-[#4361EE]">Auto generate</span>
                  <InfoHint content="When on, the item name and the SKU are both generated from Brand, Model, Item, Quality and Colour, and cannot be edited. Turn it off to type your own name and SKU." label="About Auto generate" />
                  <button
                    type="button"
                    role="switch"
                    aria-checked={values.nameAuto}
                    aria-label="Auto generate name and SKU"
                    disabled={!canEdit}
                    onClick={() => set({ nameAuto: !values.nameAuto })}
                    className={cn("relative h-[22px] w-10 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40", values.nameAuto ? "bg-[#34C759]" : "bg-zinc-300", !canEdit && "cursor-not-allowed opacity-60")}
                  >
                    <span className={cn("absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow-md transition-all", values.nameAuto ? "left-[20px]" : "left-0.5")} />
                  </button>
                </div>
              </div>
            </div>
            <Grid className={showQty ? "!grid-cols-1 sm:!grid-cols-[170px_100px_minmax(0,1fr)]" : "!grid-cols-1 sm:!grid-cols-[170px_minmax(0,1fr)]"}>
              <Field label="Unit" hint="Unit of measurement for stock and billing." className="col-span-1">
                <InlineCombo value={values.uom} onChange={(v) => set({ uom: v })} options={uoms} onCreate={(n) => addOpt("units", n)} placeholder="Unit" createLabel="Create unit" />
              </Field>
              {showQty && (
                <Field label="Qty" hint="How many pieces you are buying now. The barcode list below gets one slot per piece." className="col-span-1">
                  <Input type="number" inputMode="numeric" min={0} value={values[buyKey]} onChange={(e) => set({ [buyKey]: e.target.value })} placeholder="0" disabled={!canEdit} />
                </Field>
              )}
              <Field
                label="Barcode / UPC"
                hint={multiBarcode ? "Scan or type one barcode per piece and press Enter. Each one fills the next empty slot." : undefined}
                className="col-span-1"
              >
                <div className="flex gap-1.5">
                  <div className="min-w-0 flex-1">
                  <Input
                    value={multiBarcode ? bcDraft : values.barcode}
                    onChange={(e) => (multiBarcode ? setBcDraft(e.target.value) : set({ barcode: e.target.value, barcodes: e.target.value ? [e.target.value] : [] }))}
                    onKeyDown={(e) => { if (multiBarcode && e.key === "Enter") { e.preventDefault(); addBarcode(bcDraft); } }}
                    onBlur={() => { if (multiBarcode && bcDraft.trim()) addBarcode(bcDraft); }}
                    disabled={multiBarcode && barcodeList.length >= qtyN}
                    placeholder={multiBarcode ? (barcodeList.length >= qtyN ? "All barcodes filled" : `Barcode ${barcodeList.length + 1}: scan or type`) : "Scan or type"}
                    className="w-full font-mono"
                  />
                  </div>
                  <ScanButton onDetect={(v) => addBarcode(v)} disabled={!canEdit || (multiBarcode && barcodeList.length >= qtyN)} />
                </div>
              </Field>
              {showQty && (
                <Field label={`Scanned barcodes (${(multiBarcode ? barcodeList.length : values.barcode ? 1 : 0)} of ${qtyN})`} className="col-span-full">
                  <div
                    ref={scanBoxRef}
                    className="flex h-[46px] flex-wrap content-start gap-1.5 overflow-y-scroll rounded-xl border border-input bg-muted/20 px-2 py-[9px] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#B3BFF6] [&::-webkit-scrollbar-track]:my-2 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-[#EEF1FD]"
                  >
                    {(multiBarcode ? barcodeList : values.barcode ? [values.barcode] : []).map((c, i) => (
                      <span key={c} title={c} className="inline-flex h-6 shrink-0 cursor-default items-center gap-1 rounded-full bg-[#EEF1FD] pl-2.5 pr-1 text-[11.5px] font-semibold text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60">
                        Scan {i + 1}
                        <button type="button" aria-label={`Remove barcode ${c}`} onClick={() => (multiBarcode ? removeBarcode(i) : set({ barcode: "", barcodes: [] }))} className="grid h-4 w-4 place-items-center rounded-full hover:bg-[#4361EE]/15"><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                    {!(multiBarcode ? barcodeList.length : values.barcode ? 1 : 0) && <span className="self-center px-1 text-[12px] italic text-muted-foreground">Scans appear here</span>}
                  </div>
                </Field>
              )}
            </Grid>
          </Card>
          <Card id="sec-pricing" icon={IndianRupee} title="Pricing & tax">
            <div className={cn("grid grid-cols-1 gap-3", canViewCost && "lg:grid-cols-2")}>
              {canViewCost && (
                <div className="flex flex-col gap-3.5 rounded-xl border border-2 border-rose-400 bg-rose-100/70 p-3.5 [&_input]:!border-2 [&_input]:!border-rose-400 [&_button[data-filled]]:!border-2 [&_button[data-filled]]:!border-rose-400">
                  <div>
                    <p className="text-[13px] font-bold text-rose-800">What you pay</p>
                    <p className="text-[11.5px] text-muted-foreground">Your buying cost</p>
                  </div>
                  <Field label="Cost price" hint="What you pay for one piece, before GST. Never printed for the customer." accent="rose">
                    <Input type="number" inputMode="decimal" value={values.costPrice} onChange={(e) => onCost(e.target.value)} placeholder="Not set" disabled={!canEditCost} accent="rose" iconLeft={money} />
                  </Field>
                  <div className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] items-start gap-3">
                    <GstField label="GST on cost" value={values.costTax} onChange={(v) => set({ costTax: v })} custom={customCostGst} setCustom={setCustomCostGst} disabled={!canEditCost} accent="rose" />
                    <GstBreakup base={costBase} rate={costGstRate} tone="rose" />
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-3.5 rounded-xl border border-2 border-emerald-400 bg-emerald-100/70 p-3.5 [&_input]:!border-2 [&_input]:!border-emerald-400 [&_button[data-filled]]:!border-2 [&_button[data-filled]]:!border-emerald-400">
                <div>
                  <p className="text-[13px] font-bold text-emerald-800">What the customer pays</p>
                  <p className="text-[11.5px] text-muted-foreground">Your selling price</p>
                </div>
                <Field label="Selling price" hint="Price for one piece, before GST." accent="emerald">
                  <Input type="number" inputMode="decimal" value={values.sellingPrice} onChange={(e) => onSp(e.target.value)} placeholder="0" accent="emerald" iconLeft={money} />
                </Field>
                <div className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] items-start gap-3">
                  <GstField label="GST on selling" value={values.tax} onChange={(v) => set({ tax: v })} custom={customGst} setCustom={setCustomGst} accent="emerald" />
                  <GstBreakup base={baseAmount} rate={gstRate} tone="emerald" />
                </div>
              </div>
            </div>
            {priceStrip}
          </Card>
          {showRepairs && (
            <Card id="sec-repairs" icon={Wrench} title="Repairs" hint="Repairs you do with this part are saved with the part. A separate repair is not tied to any part; save it on its own with its Save button. Every repair can be billed on tickets and invoices. Removing a saved repair from this part only unlinks it.">
              <RepairsEditor value={values.repairs} onChange={(v) => set({ repairs: v })} onSaveSeparate={onSaveSeparateRepair} partLabel={values.category} canSeeCost={canViewCost} canEditCost={canEditCost} disabled={!canEdit} />
            </Card>
          )}
          <Card
            id="sec-stock"
            icon={Boxes}
            title="Stock & units"
            action={!hideOpeningStock ? (
              <HeaderSwitch
                checked={values.trackUnits && values.trackStock}
                disabled={!values.trackStock || !canEdit}
                onChange={(v) => set({ trackUnits: v })}
                label="Unit ID for each piece"
                hint="On (the default): the item keeps one SKU and every piece you buy gets its own Unit ID (your SKU plus a number, for example IPH-0802-U0001), created automatically when the stock is added, with labels ready to print. Turn it off for bulk parts such as screws or tape that are only counted."
              />
            ) : undefined}
          >
            {values.trackStock && (
              <>
                <div className="rounded-xl border border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-3.5 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Stock levels</p>
                    {health ? <HealthBadge health={health} /> : <span className="text-[11.5px] text-muted-foreground">Set an alert level to see the status</span>}
                  </div>
                  <div className="space-y-3.5 p-3.5">
                    <Grid>
                      {!hideOpeningStock && !isEdit && !purchaseMode && (
                        <Field label="Quantity buying now" hint="How many pieces you are buying right now. They are added to stock as a purchase when you save, and every piece gets its own Unit ID (SKU plus a number) automatically." className={C3}>
                          <Input type="number" inputMode="numeric" min={0} value={values.buyingQty} onChange={(e) => set({ buyingQty: e.target.value })} placeholder="0" />
                        </Field>
                      )}
                      {!hideOpeningStock && (
                        <Field label={isEdit ? "On hand" : purchaseMode ? "Quantity buying now" : "Opening balance"} hint={isEdit ? "Stock changes only through Receive Stock, Stock Audit or a bill. It can't be typed here." : purchaseMode ? "How many pieces you are buying on this purchase. Stock is added when the purchase is received." : "Stock you already have on the shelf for this same item, SKU and supplier, before today's purchase. Leave empty if there is none."} className={C3}>
                          <Input type="number" inputMode="numeric" value={values.currentStock} onChange={(e) => set({ currentStock: e.target.value })} placeholder="0" disabled={isEdit} />
                        </Field>
                      )}
                      <Field label="Low-stock alert at" hint="You are warned when stock falls to this number or below." className={C3}>
                        <Input type="number" inputMode="numeric" value={values.minStock} onChange={(e) => set({ minStock: e.target.value })} placeholder="0" />
                      </Field>
                      <Field label="Reorder up to" hint="Target stock level when you reorder." className={C3}>
                        <Input type="number" inputMode="numeric" value={values.maxStock} onChange={(e) => set({ maxStock: e.target.value })} placeholder="0" />
                      </Field>
                    </Grid>
                    {(() => {
                      const have = Number(values.currentStock || 0) + (isEdit || purchaseMode ? 0 : Number(values.buyingQty || 0)), lo = Number(values.minStock || 0), hi = Number(values.maxStock || 0);
                      if (!(have > 0 || lo > 0 || hi > 0)) return null;
                      const top = Math.max(hi, lo, have, 1);
                      const pct = (n: number) => `${Math.min(100, Math.max(0, (n / top) * 100))}%`;
                      return (
                        <div>
                          <div className="relative h-2 overflow-hidden rounded-full bg-zinc-200">
                            <div className={cn("h-full rounded-full transition-all", have <= 0 ? "bg-rose-500" : lo > 0 && have <= lo ? "bg-amber-500" : "bg-emerald-500")} style={{ width: pct(have) }} />
                            {lo > 0 && <span className="absolute top-0 h-full w-0.5 bg-zinc-700/70" style={{ left: pct(lo) }} />}
                          </div>
                          <div className="mt-1.5 flex justify-between text-[11.5px] tabular-nums text-muted-foreground">
                            <span><b className="text-foreground">{have}</b> {isEdit ? "on hand" : "in stock after saving"}</span>
                            {lo > 0 && <span>alert at <b className="text-foreground">{lo}</b></span>}
                            {hi > 0 && <span>reorder up to <b className="text-foreground">{hi}</b></span>}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {values.trackUnits && !isEdit && !hideOpeningStock && (
                  <div className="flex items-center gap-3 rounded-xl border border-[#B3BFF6]/60 bg-[#EEF1FD]/60 px-3.5 py-2.5 text-[12.5px]">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60"><Hash className="h-4 w-4" /></span>
                    {openingQty >= 1 && Number.isInteger(openingQty)
                      ? <div className="min-w-0"><p className="font-semibold">{openingQty} Unit ID{openingQty === 1 ? "" : "s"} will be created {purchaseMode ? "when this purchase is received" : "automatically on save"}, one per piece</p><p className="truncate font-mono text-[11.5px] text-muted-foreground">{unitCode}-U0001{openingQty > 1 && <> → {unitCode}-U{pad(openingQty)}</>}</p></div>
                      : <p className="text-muted-foreground">One SKU for the item, one Unit ID per piece. Enter the quantity and the Unit IDs are created for you when the stock is added. Labels are ready to print right after.</p>}
                  </div>
                )}
              </>
            )}
          </Card>


          <Card id="sec-more" icon={Tag} title="Additional details">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {/* Condition — selectable tiles with a one-line meaning */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5">
                <div className="mb-2.5 flex items-center gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-md bg-violet-50 text-violet-600 ring-1 ring-inset ring-violet-200"><Sparkles className="h-3.5 w-3.5" /></span>
                  <Label className="leading-tight">Condition</Label>
                  <InfoHint content="The state of the part when you stock it. Tap the selected one again to clear it." label="About Condition" />
                  {values.condition && <span className="ml-auto rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-200">{values.condition}</span>}
                </div>
                <div role="radiogroup" aria-label="Condition" className="grid grid-cols-2 gap-2">
                  {CONDITIONS.map((c) => {
                    const on = values.condition === c;
                    const desc = { New: "Factory sealed", Refurbished: "Restored, tested", Used: "Pre-owned", "Open box": "Opened, unused" }[c];
                    return (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={!canEdit}
                        onClick={() => set({ condition: on ? "" : c })}
                        className={cn(
                          "relative rounded-lg border bg-card px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40 disabled:cursor-not-allowed disabled:opacity-60",
                          on ? "border-[#4361EE] bg-[#EEF1FD] shadow-sm" : "border-input hover:border-[#4361EE]/50",
                        )}
                      >
                        <span className={cn("block text-[12.5px] font-semibold", on ? "text-[#4361EE]" : "text-foreground")}>{c}</span>
                        <span className="block truncate text-[10.5px] text-muted-foreground">{desc}</span>
                        {on && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[#4361EE]" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Warranty: same tile style as Condition so both boxes line up */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5">
                <div className="mb-2.5 flex items-center gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-md bg-teal-50 text-teal-600 ring-1 ring-inset ring-teal-200"><ShieldCheck className="h-3.5 w-3.5" /></span>
                  <Label className="leading-tight">Warranty from supplier</Label>
                  <InfoHint content="How long the part is covered when you sell it. Testing means it is only covered for a test period, with no cover after. Tap the selected one again to clear it." label="About Warranty from supplier" />
                  {values.warrantyMonths !== "" && <span className="ml-auto rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700 ring-1 ring-inset ring-teal-200">{partWarrantyText(values.warrantyMonths)}</span>}
                </div>
                <div role="radiogroup" aria-label="Warranty" className="grid grid-cols-3 gap-2">
                  {PART_WARRANTY_CHOICES.map((w) => {
                    const on = !customWarranty && values.warrantyMonths === w.value;
                    return (
                      <button key={w.value} type="button" role="radio" aria-checked={on} disabled={!canEdit}
                        onClick={() => { setCustomWarranty(false); set({ warrantyMonths: on ? "" : w.value }); }}
                        className={cn(
                          "relative rounded-lg border bg-card px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40 disabled:cursor-not-allowed disabled:opacity-60",
                          on ? "border-[#4361EE] bg-[#EEF1FD] shadow-sm" : "border-input hover:border-[#4361EE]/50",
                        )}>
                        <span className={cn("block text-[12.5px] font-semibold", on ? "text-[#4361EE]" : "text-foreground")}>{w.label}</span>
                        <span className="block truncate text-[10.5px] text-muted-foreground">{w.desc}</span>
                        {on && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[#4361EE]" />}
                      </button>
                    );
                  })}
                  <div role="radio" aria-checked={customWarranty} tabIndex={canEdit ? 0 : -1} aria-disabled={!canEdit}
                    onClick={() => { if (!canEdit || customWarranty) return; setCustomWarranty(true); set({ warrantyMonths: "" }); }}
                    onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); if (canEdit && !customWarranty) { setCustomWarranty(true); set({ warrantyMonths: "" }); } } }}
                    className={cn(
                      "relative col-span-2 flex cursor-pointer items-center gap-3 rounded-lg border bg-card px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
                      customWarranty ? "border-[#4361EE] bg-[#EEF1FD] shadow-sm" : "border-input hover:border-[#4361EE]/50", !canEdit && "cursor-not-allowed opacity-60",
                    )}>
                    <div className="min-w-0">
                      <span className={cn("block text-[12.5px] font-semibold", customWarranty ? "text-[#4361EE]" : "text-foreground")}>Custom</span>
                      <span className="block truncate text-[10.5px] text-muted-foreground">Enter months</span>
                    </div>
                    {customWarranty && (
                      <div className="ml-auto flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <input type="number" min={1} max={120} autoFocus aria-label="Warranty in months" disabled={!canEdit} value={values.warrantyMonths}
                          onChange={(e) => set({ warrantyMonths: e.target.value === "" ? "" : String(Math.min(120, Math.max(1, Math.floor(Number(e.target.value)) || 1))) })}
                          className="h-7 w-16 rounded-md border border-input bg-card px-2 text-center text-[13px] font-semibold tabular-nums outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" />
                        <span className="text-[12px] text-muted-foreground">months</span>
                        <button type="button" aria-label="Clear custom warranty" onClick={() => { setCustomWarranty(false); set({ warrantyMonths: "" }); }} className="text-[11.5px] font-semibold text-[#4361EE] hover:underline">Clear</button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </Card>
          <section className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card shadow-card md:grid-cols-2 md:divide-x md:divide-border/70">
            <div id="sec-variants" className="min-w-0 scroll-mt-24">
              <div className="flex items-center gap-2.5 border-b border-border/70 px-4 py-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60"><Layers className="h-3.5 w-3.5" /></span>
                <h3 className="font-display text-[14px] font-bold tracking-tight">Variants</h3>
                
              </div>
              <div className="space-y-3.5 p-4"><VariantsEditor values={values} set={set} existingGroups={[...new Set(inventory.map((i) => i.variantGroup).filter(Boolean) as string[])]} existingGrades={[...new Set(inventory.map((i) => i.grade).filter(Boolean) as string[])]} canEdit={canEdit} /></div>
            </div>
            <div id="sec-photos" className="min-w-0 scroll-mt-24 border-t border-border/70 md:border-t-0">
              <div className="flex items-center gap-2.5 border-b border-border/70 px-4 py-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60"><ImageIcon className="h-3.5 w-3.5" /></span>
                <h3 className="font-display text-[14px] font-bold tracking-tight">Photos</h3>
                <InfoHint content="Shown in item lists and when picking the part on a bill. The first photo is the main one. Up to 5." label="About Photos" />
              </div>
              <div className="space-y-3.5 p-4"><PhotosEditor images={values.images} onChange={(v) => set({ images: v })} disabled={!canEdit} /></div>
            </div>
          </section>
          <section id="sec-notes" className="scroll-mt-24 overflow-hidden rounded-2xl border border-amber-300/70 bg-amber-50/60 shadow-card">
            <div className="flex items-center gap-2.5 border-b border-amber-200/80 bg-amber-100/60 px-4 py-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-amber-200/70 text-amber-800 ring-1 ring-inset ring-amber-300"><StickyNote className="h-3.5 w-3.5" /></span>
              <h3 className="font-display text-[14px] font-bold tracking-tight text-amber-900">Notes</h3>
              <InfoHint content="Shown to staff when they pick this part. Compatible models, anything useful." label="About Notes" />
            </div>
            <div className="p-4">
              <Textarea rows={3} value={values.description} onChange={(e) => set({ description: e.target.value })} placeholder="Write a note about this part" className="border-amber-300 bg-amber-50 focus-visible:border-amber-500" />
            </div>
          </section>
        </>
      )}
      {showSuppliers && <AddVendorModal open={addVendorOpen} onClose={() => setAddVendorOpen(false)} onSaved={(v) => { setAddVendorOpen(false); pickSupplier(v.name); }} />}
      {showSuppliers && <SupplierSkuDialog open={skuDialog} onClose={() => setSkuDialog(false)} value={values.suppliers} onChange={(v) => set({ suppliers: v })} itemSku={values.sku || undefined} />}
    </div>
  );
}
