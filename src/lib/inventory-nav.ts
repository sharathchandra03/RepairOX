/* ──────────────────────────────────────────────────────────────────────────
   Inventory workspace navigation — the ONE definition used by the dedicated
   Inventory sidebar (components/inventory/inventory-sidebar.tsx).

   Sections keep the sidebar short: each section is a collapsible group and only
   the section holding the current page is open. Plan: docs/inventory-redesign-plan.md
   ────────────────────────────────────────────────────────────────────────── */
import {
  LayoutDashboard, Boxes, PlusCircle, BadgeDollarSign, AlertTriangle,
  TrendingUp, ArrowLeftRight, ShieldAlert, BadgeCheck, ScanBarcode, FileSpreadsheet,
  Truck, ClipboardList, Recycle, ClipboardCheck, Smartphone, Undo2,
  Layers, Wrench, ShoppingCart, CheckSquare, BookOpen, PackageOpen, BarChart3, Settings, UserPlus, type LucideIcon,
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
};

export type InvNavSection = {
  id: string;
  label: string;
  icon: LucideIcon;
  items: InvNavItem[];
};


export const INVENTORY_NAV: InvNavSection[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    items: [
      { href: "/inventory", label: "Stock Summary", icon: LayoutDashboard },
      { href: "/inventory/item-master", label: "Item Master", icon: Boxes },
    ],
  },
  {
    id: "purchasing",
    label: "Purchasing",
    icon: Truck,
    items: [
      { href: "/inventory/direct-purchase", label: "Direct Purchase", icon: ShoppingCart, permission: CAP.inventory.purchase },
      { href: "/inventory/purchase-orders", label: "Purchase Orders", icon: ClipboardList, permission: CAP.inventory.purchase },
      { href: "/inventory/receive-stock", label: "Receive Stock (GRN)", icon: Recycle, permission: CAP.inventory.purchase },
      { href: "/inventory/vendor-returns", label: "Purchase Returns", icon: Undo2, permission: CAP.inventory.purchase },
      { href: "/inventory/vendors", label: "Suppliers", icon: Truck, permission: CAP.inventory.vendors },
    ],
  },
  {
    id: "control",
    label: "Stock Control",
    icon: AlertTriangle,
    items: [
      { href: "/inventory/low-stock", label: "Low Stock Alerts", icon: AlertTriangle, badge: "lowStock" },
      { href: "/inventory/forecast", label: "Stock Forecast", icon: TrendingUp },
      { href: "/inventory/loss-damage", label: "Loss & Damage", icon: ShieldAlert, permission: CAP.lossDamage.view },
      { href: "/inventory/stock-count", label: "Stock Audit", icon: ClipboardCheck, permission: CAP.stockAudit.view },
      { href: "/inventory/transfers", label: "Stock Transfer", icon: ArrowLeftRight },
      { href: "/inventory/approvals", label: "Approvals", icon: CheckSquare, permission: CAP.inventory.approve },
    ],
  },
  {
    id: "pricelist",
    label: "Price List",
    icon: BadgeDollarSign,
    items: [
      { href: "/inventory/price-control", label: "Edit Price List", icon: BadgeDollarSign },
      { href: "/inventory/price-template", label: "Price List Template", icon: FileSpreadsheet },
      { href: "/inventory/catalogue", label: "Catalogue", icon: BookOpen },
    ],
  },
  {
    id: "movement",
    label: "Stock Movement",
    icon: ArrowLeftRight,
    items: [
      { href: "/inventory/stock-movement", label: "Movement Ledger", icon: ArrowLeftRight },
      { href: "/inventory/dispatch", label: "Dispatch Information", icon: PackageOpen },
    ],
  },
  {
    id: "repair",
    label: "Repair Tracking",
    icon: Wrench,
    items: [
      { href: "/inventory/serials", label: "Serial / IMEI Units", icon: Smartphone },
      { href: "/inventory/part-grades", label: "Part Grades & Variants", icon: Layers },
      { href: "/inventory/old-parts", label: "Old Part Returns", icon: Recycle },
      { href: "/inventory/warranty-parts", label: "Warranty Part Claims", icon: BadgeCheck },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    icon: BarChart3,
    items: [
      { href: "/inventory/reports", label: "Inventory Reports", icon: BarChart3 },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: Settings,
    items: [
      { href: "/inventory/settings", label: "Inventory Settings", icon: Settings, permission: CAP.settings.inventorySettings },
      { href: "/inventory/barcode", label: "Barcode & Labels", icon: ScanBarcode },
    ],
  },
];
export type InvAddItem = { label: string; href: string; icon: LucideIcon; permission?: readonly string[]; hint?: string };
/** The global "+ Add" menu at the top of the Inventory sidebar. Each entry opens the canonical create flow. */
export const INVENTORY_ADD_MENU: InvAddItem[] = [
  { label: "Add Item", href: "/inventory/add-item", icon: PlusCircle, permission: CAP.inventory.create, hint: "New inventory master record" },
  { label: "Add Supplier", href: "/inventory/vendors?new=1", icon: Truck, permission: CAP.inventory.vendors },
  { label: "Add Customer", href: "/customers?new=1", icon: UserPlus, permission: CAP.customer.create },
  { label: "Create Purchase Order", href: "/inventory/purchase-orders/new", icon: ClipboardList, permission: CAP.inventory.purchase },
  { label: "Receive Stock (GRN)", href: "/inventory/receive-stock?new=1", icon: Recycle, permission: CAP.inventory.purchase },
  { label: "New Stock Transfer", href: "/inventory/transfers?new=1", icon: ArrowLeftRight, permission: CAP.inventory.transfer },
  { label: "Report Loss / Damage", href: "/inventory/loss-damage?new=1", icon: ShieldAlert, permission: CAP.lossDamage.report },
  { label: "Start Stock Audit", href: "/inventory/stock-count?new=1", icon: ClipboardCheck, permission: CAP.stockAudit.create },
  { label: "Bulk Import / Export", href: "/inventory/import-export", icon: FileSpreadsheet },
];
export function isInventoryPath(pathname: string): boolean {
  return pathname === "/inventory" || pathname.startsWith("/inventory/");
}

/** Which section owns a given pathname (for auto-opening the right group). */
export function sectionForPath(pathname: string): string | null {
  let best: { id: string; len: number } | null = null;
  for (const s of INVENTORY_NAV) {
    for (const it of s.items) {
      const match = it.href === "/inventory" ? pathname === "/inventory" : pathname === it.href || pathname.startsWith(it.href + "/");
      if (match && (!best || it.href.length > best.len)) best = { id: s.id, len: it.href.length };
    }
  }
  return best?.id ?? null;
}
