"use client";

import { ClipboardList } from "lucide-react";
import { DocListPage } from "@/components/inventory/doc-ui";
import { PoApprovalLimitButton } from "@/components/inventory/po-approval-limit";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";

export default function Page() {
  const { can } = usePermissions();
  return <DocListPage extraActions={allow(can, CAP.settings.inventorySettings) ? <PoApprovalLimitButton /> : undefined} type="purchase_order" icon={ClipboardList} subtitle="Order parts from vendors and track partial deliveries" createLabel="New Purchase Order" createHref="/inventory/purchase-orders/new" />;
}
