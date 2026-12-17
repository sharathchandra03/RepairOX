/* ──────────────────────────────────────────────────────────────────────────
   Inventory workspace navigation — the ONE definition used by the dedicated
   Inventory sidebar (components/inventory/inventory-sidebar.tsx).

   Sections keep the sidebar short: each section is a collapsible group and only
   the section holding the current page is open. Plan: docs/inventory-redesign-plan.md
   ────────────────────────────────────────────────────────────────────────── */
import {
  LayoutDashboard, Boxes, PlusCircle, BadgeIndianRupee, AlertTriangle,
  TrendingUp, ArrowLeftRight, ShieldAlert, BadgeCheck, ScanBarcode, FileSpreadsheet,
  Truck, ClipboardList, Recycle, ClipboardCheck, Smartphone, Undo2,
  Wrench, ShoppingCart, CheckSquare, BookOpen, PackageOpen, BarChart3, Settings, UserPlus, type LucideIcon,
} from "lucide-react";
import { CAP } from "@/lib/capabilities";

export type InvNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** OR-set of permission keys (CAP.*). Omitted = anyone who can open Inventory. */
  permission?: readonly string[];
  /** Live count chip shown beside the label (computed in the sidebar). */
  badge?: "lowStock";
  /** Hidden until the shop actually uses the feature (e.g. "units" = at least one item tracks each piece). */
  needs?: "units";
};

export type InvNavSection = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** A DIRECT link (no sub-menu). Used for single-page areas such as Dashboard, Reports and Settings. */
  href?: string;
  /** OR-set of permission keys for a direct link. */
  permission?: readonly string[];
  items: InvNavItem[];
};

/* ── HOW THIS MENU IS ORGANISED (read before adding a page) ───────────────────
   Top level = what the person is trying to DO, in the order work normally flows:
     Dashboard          one page, direct link, NO sub-menu
     Items              the things we stock: master, units, grades, labels
     Purchasing         buying: suppliers → orders → receiving → returns
     Stock Operations   moving / checking / correcting stock
     Planning           what to reorder
     Pricing            price lists and catalogue
     Repairs & Warranty parts tied to repair jobs and vendor warranty
     Reports            one page, direct link
     Settings           one page, direct link
   Inside a group, items follow the order of the real process, not the alphabet.
   A NEW page goes in the group that matches its job. Do not create a new top-level
   group unless it holds 2+ pages; a single page is a direct link (`href`, items: []).
   inventory-nav.test.ts fails if a page is missing from this menu, a link is duplicated,
   or a direct-link group has sub-items. */
export const INVENTORY_NAV: InvNavSection[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/inventory", items: [] },
  {
    id: "items",
    label: "Items",
    icon: Boxes,
    items: [
      { href: "/inventory/item-master", label: "Item Master", icon: Boxes },
      { href: "/inventory/serials", label: "Unit Register", icon: Smartphone, needs: "units" },
      { href: "/inventory/import-export", label: "Import / Export", icon: FileSpreadsheet },
      { href: "/inventory/barcode", label: "Barcode Labels", icon: ScanBarcode },
    ],
  },
  {
    id: "purchasing",
    label: "Purchasing",
    icon: ShoppingCart,
    items: [
      { href: "/inventory/vendors", label: "Suppliers", icon: Truck, permission: CAP.inventory.vendors },
      { href: "/inventory/purchase-orders", label: "Purchase Orders", icon: ClipboardList, permission: CAP.inventory.purchase },
      { href: "/inventory/direct-purchase", label: "Direct Purchase", icon: ShoppingCart, permission: CAP.inventory.purchase },
      { href: "/inventory/receive-stock", label: "Receive Stock (GRN)", icon: Recycle, permission: CAP.inventory.purchase },
      { href: "/inventory/vendor-returns", label: "Purchase Returns", icon: Undo2, permission: CAP.vendorReturn.view },
    ],
  },
  {
    id: "operations",
    label: "Stock Operations",
    icon: ArrowLeftRight,
    items: [
      { href: "/inventory/transfers", label: "Stock Transfer", icon: ArrowLeftRight },
      { href: "/inventory/dispatch", label: "Dispatch Information", icon: PackageOpen },
      { href: "/inventory/stock-count", label: "Stock Audit", icon: ClipboardCheck, permission: CAP.stockAudit.view },
      { href: "/inventory/loss-damage", label: "Loss & Damage", icon: ShieldAlert, permission: CAP.lossDamage.view },
      { href: "/inventory/approvals", label: "Approvals", icon: CheckSquare, permission: CAP.inventory.approve },
      { href: "/inventory/stock-movement", label: "Movement Ledger", icon: BookOpen },
      { href: "/inventory/usage", label: "Item Usage", icon: BarChart3, permission: CAP.inventory.view },
    ],
  },
  {
    id: "planning",
    label: "Planning",
    icon: TrendingUp,
    items: [
      { href: "/inventory/low-stock", label: "Low Stock Alerts", icon: AlertTriangle, badge: "lowStock" },
      { href: "/inventory/forecast", label: "Stock Forecast", icon: TrendingUp },
    ],
  },
  {
    id: "pricing",
    label: "Pricing",
    icon: BadgeIndianRupee,
    items: [
      { href: "/inventory/price-control", label: "Edit Price List", icon: BadgeIndianRupee },
      { href: "/inventory/price-template", label: "Price List Template", icon: FileSpreadsheet },
      { href: "/inventory/catalogue", label: "Catalogue", icon: BookOpen },
    ],
  },
  {
    id: "repair",
    label: "Repairs & Warranty",
    icon: Wrench,
    items: [
      { href: "/inventory/old-parts", label: "Old Part Returns", icon: Recycle },
      { href: "/inventory/warranty-parts", label: "Warranty Part Claims", icon: BadgeCheck },
    ],
  },
  { id: "reports", label: "Reports", icon: BarChart3, href: "/inventory/reports", items: [] },
  { id: "settings", label: "Settings", icon: Settings, href: "/inventory/settings", permission: CAP.settings.inventorySettings, items: [] },
];
/** Every real link in the menu (direct links and sub-items). */
export const allNavLinks = (): { href: string; label: string }[] =>
  INVENTORY_NAV.flatMap((s) => (s.href ? [{ href: s.href, label: s.label }] : s.items.map((i) => ({ href: i.href, label: i.label }))));
export type InvAddItem = { label: string; href: string; icon: LucideIcon; permission?: readonly string[]; hint?: string };
/** The "+ Add" menu on Stock Summary. Only the create flows people use daily. */
export const INVENTORY_ADD_MENU: InvAddItem[] = [
  { label: "Add Item", href: "/inventory/add-item", icon: PlusCircle, permission: CAP.inventory.create, hint: "New inventory master record" },
  { label: "Add Purchase", href: "/inventory/direct-purchase/new", icon: ShoppingCart, permission: CAP.inventory.purchase, hint: "Record stock bought from a supplier" },
  { label: "Create Purchase Order", href: "/inventory/purchase-orders/new", icon: ClipboardList, permission: CAP.inventory.purchase },
  { label: "Receive Stock (GRN)", href: "/inventory/receive-stock?new=1", icon: Recycle, permission: CAP.inventory.purchase },
  { label: "Add Supplier", href: "/inventory/vendors?new=1", icon: Truck, permission: CAP.inventory.vendors },
  { label: "New Stock Transfer", href: "/inventory/transfers?new=1", icon: ArrowLeftRight, permission: CAP.inventory.transfer },
  { label: "Report Loss / Damage", href: "/inventory/loss-damage?new=1", icon: ShieldAlert, permission: CAP.lossDamage.report },
  { label: "Start Stock Audit", href: "/inventory/stock-count?new=1", icon: ClipboardCheck, permission: CAP.stockAudit.create },
];
export function isInventoryPath(pathname: string): boolean {
  return pathname === "/inventory" || pathname.startsWith("/inventory/");
}

/** Which section owns a given pathname (for auto-opening the right group). */
export function sectionForPath(pathname: string): string | null {
  let best: { id: string; len: number } | null = null;
  for (const s of INVENTORY_NAV) {
    const links = s.href ? [{ href: s.href }] : s.items;
    for (const it of links) {
      const match = it.href === "/inventory" ? pathname === "/inventory" : pathname === it.href || pathname.startsWith(it.href + "/");
      if (match && (!best || it.href.length > best.len)) best = { id: s.id, len: it.href.length };
    }
  }
  return best?.id ?? null;
}
