/* Inventory settings (Settings → Inventory). Stored as one jsonb column on organization_settings
   (`inventory_config`, migration 0144) and read through useStoreSettings().

   Lists hold the FULL set the organisation uses, seeded from the defaults below. The Add Item form
   offers these lists plus any value already used by an existing item, so nothing in use ever disappears.
   Names are singular ("Camera", not "Cameras"). */
import { CATEGORIES, UOMS } from "@/lib/inventory-data";
import type { LabelLayout, LabelSize } from "@/lib/item-label";

export const DEFAULT_GRADE_LIST = ["OEM", "Premium", "OLED", "Incell", "Aftermarket", "Refurbished", "Used / Pulled"];
export const DEFAULT_COLOUR_LIST = ["Black", "White", "Silver", "Gold", "Graphite", "Blue", "Red", "Green", "Purple", "Pink", "Titanium"];
export const DEFAULT_LOSS_REASONS = ["Missing stock", "Unexplained shortage", "Theft", "Lost in transit"];
export const DEFAULT_DAMAGE_REASONS = ["Physical damage", "Handling damage", "Liquid damage", "Transit damage", "Defective on arrival", "Expired / defective", "Used for testing"];

export type InventoryListKey = "categories" | "units" | "grades" | "colours" | "lossReasons" | "damageReasons";

export type InventoryConfig = {
  categories: string[];
  units: string[];
  grades: string[];
  colours: string[];
  lossReasons: string[];
  damageReasons: string[];
  /** Pre-filled on every NEW item (the user can still change them). */
  defaults: {
    unit: string;
    /** GST % pre-filled on a new item. */
    gstRate: number;
    /** Reorder level pre-filled on a new part. null = leave empty. */
    minStock: number | null;
    maxStock: number | null;
    /** Prefix for auto-generated SKUs, e.g. "RX" gives RX-0421. Empty = first letters of the item name. */
    skuPrefix: string;
    /** Count stock on new parts (availability check + deduction when billing). */
    trackStock: boolean;
  };
  /** Pre-selected in the Print labels dialogs (Settings → Inventory → Barcode & Labels). */
  labels: { size: LabelSize; layout: LabelLayout };
};

export const DEFAULT_INVENTORY_CONFIG: InventoryConfig = {
  categories: [...CATEGORIES],
  units: [...UOMS],
  grades: DEFAULT_GRADE_LIST,
  colours: DEFAULT_COLOUR_LIST,
  lossReasons: DEFAULT_LOSS_REASONS,
  damageReasons: DEFAULT_DAMAGE_REASONS,
  defaults: { unit: "Piece", gstRate: 0, minStock: null, maxStock: null, skuPrefix: "", trackStock: true },
  labels: { size: "50x30", layout: "roll" },
};

export const INVENTORY_LIST_META: Record<InventoryListKey, { title: string; singular: string; hint: string; example: string }> = {
  categories: { title: "Item types", singular: "item type", hint: "The 'Item' dropdown on Add Item. Use the singular name, for example Camera, not Cameras.", example: "Camera" },
  units: { title: "Units of measure", singular: "unit", hint: "How an item is counted or sold.", example: "Piece" },
  grades: { title: "Qualities", singular: "quality", hint: "The grade of a part, for example OEM, OLED or Incell.", example: "OEM" },
  colours: { title: "Colours", singular: "colour", hint: "Colour options on Add Item.", example: "Black" },
  lossReasons: { title: "Loss reasons", singular: "loss reason", hint: "Reasons offered when reporting stock that is gone.", example: "Theft" },
  damageReasons: { title: "Damage reasons", singular: "damage reason", hint: "Reasons offered when reporting stock that is unusable.", example: "Liquid damage" },
};

const asList = (v: unknown, fallback: string[]): string[] => {
  if (!Array.isArray(v)) return fallback;
  const out: string[] = [];
  for (const x of v) {
    const s = typeof x === "string" ? x.trim() : "";
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out.length ? out : fallback;
};
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Always returns a complete, valid config (a partial or malformed stored value falls back per field). */
export function normalizeInventoryConfig(raw: unknown): InventoryConfig {
  const d = DEFAULT_INVENTORY_CONFIG;
  let o: Record<string, unknown> = {};
  try { const p = typeof raw === "string" ? JSON.parse(raw) : raw; if (p && typeof p === "object" && !Array.isArray(p)) o = p as Record<string, unknown>; } catch { /* keep defaults */ }
  const df = (o.defaults && typeof o.defaults === "object" ? o.defaults : {}) as Record<string, unknown>;
  const lb = (o.labels && typeof o.labels === "object" ? o.labels : {}) as Record<string, unknown>;
  const units = asList(o.units, d.units);
  const unit = typeof df.unit === "string" && units.includes(df.unit) ? df.unit : units.includes(d.defaults.unit) ? d.defaults.unit : units[0];
  return {
    categories: asList(o.categories, d.categories),
    units,
    grades: asList(o.grades, d.grades),
    colours: asList(o.colours, d.colours),
    lossReasons: asList(o.lossReasons, d.lossReasons),
    damageReasons: asList(o.damageReasons, d.damageReasons),
    defaults: {
      unit,
      gstRate: typeof df.gstRate === "number" && df.gstRate >= 0 && df.gstRate <= 100 ? df.gstRate : d.defaults.gstRate,
      minStock: numOrNull(df.minStock),
      maxStock: numOrNull(df.maxStock),
      skuPrefix: typeof df.skuPrefix === "string" ? df.skuPrefix.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) : "",
      trackStock: typeof df.trackStock === "boolean" ? df.trackStock : true,
    },
    labels: {
      size: lb.size === "40x25" || lb.size === "60x40" || lb.size === "50x30" ? lb.size : d.labels.size,
      layout: lb.layout === "sheet" || lb.layout === "roll" ? lb.layout : d.labels.layout,
    },
  };
}

/** Merge a configured list with values already in use (so existing items always keep a matching option). */
export const withInUse = (configured: string[], inUse: (string | undefined | null)[]): string[] => {
  const out = [...configured];
  for (const v of inUse) {
    const s = (v ?? "").trim();
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
};

/** Add a value to a list unless it is already there (case-insensitive). Returns the same array when nothing changes. */
export function addToList(list: string[], value: string): string[] {
  const s = value.trim();
  if (!s || list.some((o) => o.toLowerCase() === s.toLowerCase())) return list;
  return [...list, s];
}
