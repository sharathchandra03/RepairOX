"use client";
import { ShoppingCart } from "lucide-react";
import { DocListPage } from "@/components/inventory/doc-ui";
import type { InvDoc } from "@/lib/inventory-ops";
/* Direct Purchase = stock bought without a Purchase Order: a GRN that is not linked to a PO. */
const noPo = (d: InvDoc) => !d.ref;
export default function Page() {
  return <DocListPage type="grn" filter={noPo} title="Direct Purchase" icon={ShoppingCart} subtitle="Parts bought without a Purchase Order. Post them to stock at their landed cost." createLabel="New Direct Purchase" />;
}
