"use client";
import { ShoppingCart } from "lucide-react";
import { DocListPage } from "@/components/inventory/doc-ui";
import { isDirectPurchase } from "@/lib/direct-purchase";

/* Direct Purchase = stock bought without a Purchase Order (a GRN with no PO). */
export default function Page() {
  return (
    <DocListPage
      type="grn"
      filter={isDirectPurchase}
      title="Direct Purchase"
      idHeader="Purchase No"
      icon={ShoppingCart}
      subtitle="Parts bought without a Purchase Order. Post them to stock at their landed cost."
      createLabel="New Direct Purchase"
      createHref="/inventory/direct-purchase/new"
      rowActions
      editHref={(d) => `/inventory/direct-purchase/new?edit=${encodeURIComponent(d.id)}`}
    />
  );
}
