"use client";
import { PackageCheck } from "lucide-react";
import { DocListPage } from "@/components/inventory/doc-ui";
import { showInGrnList } from "@/lib/direct-purchase";

/* Plain direct purchases stay in Direct Purchase only; GRN notes (incl. direct ones made with a GRN note) are listed here. */
export default function Page() {
  return <DocListPage type="grn" filter={showInGrnList} icon={PackageCheck} subtitle="Goods received notes: post received parts to stock at their landed cost" createLabel="New GRN" />;
}
