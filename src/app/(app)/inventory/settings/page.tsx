"use client";
import { BadgeIndianRupee, ScanBarcode, Settings, SlidersHorizontal } from "lucide-react";
import { InvHub } from "@/components/inventory/inv-hub";
import { CAP } from "@/lib/capabilities";

export default function InventorySettingsPage() {
  return (
    <InvHub
      icon={Settings}
      title="Inventory Settings"
      subtitle="Configure how inventory behaves across your stores."
      cards={[
        { href: "/settings/inventory/general", title: "General", text: "Categories, units, reorder defaults and stock rules.", icon: SlidersHorizontal, permission: CAP.settings.inventorySettings },
        { href: "/settings/inventory/price-lists", title: "Price Lists", text: "Price list setup and markup rules.", icon: BadgeIndianRupee, permission: CAP.settings.inventorySettings },
        { href: "/settings/inventory/barcode", title: "Barcode & Labels", text: "Barcode format and label printing.", icon: ScanBarcode, permission: CAP.settings.inventorySettings },
      ]}
    />
  );
}
