"use client";
import { AlertTriangle, ArrowLeftRight, BarChart3, ClipboardCheck, ClipboardList, LayoutDashboard, ShieldAlert, TrendingUp } from "lucide-react";
import { InvHub } from "@/components/inventory/inv-hub";
import { CAP } from "@/lib/capabilities";

export default function InventoryReportsPage() {
  return (
    <InvHub
      icon={BarChart3}
      title="Inventory Reports"
      subtitle="Open a report. Each one has its own Excel / CSV export."
      cards={[
        { href: "/inventory", title: "Stock Summary", text: "On hand, reserved and available by item.", icon: LayoutDashboard },
        { href: "/inventory/low-stock", title: "Low Stock", text: "Items at or below their reorder level.", icon: AlertTriangle },
        { href: "/inventory/forecast", title: "Stock Forecast", text: "Expected demand from billed invoice lines.", icon: TrendingUp },
        { href: "/inventory/stock-movement", title: "Movement Report", text: "Every stock in and out, with document and user.", icon: ArrowLeftRight },
        { href: "/inventory/purchase-orders", title: "Purchase Report", text: "Purchase orders, deliveries and late orders.", icon: ClipboardList, permission: CAP.inventory.purchase },
        { href: "/inventory/loss-damage", title: "Loss & Damage Report", text: "Approved write-offs and incidents.", icon: ShieldAlert, permission: CAP.lossDamage.view },
        { href: "/inventory/stock-count", title: "Stock Audit Report", text: "Count variances and audit results.", icon: ClipboardCheck, permission: CAP.stockAudit.view },
      ]}
    />
  );
}
