import { redirect } from "next/navigation";

/** GST rates moved to Settings → Financial → Tax & GST. */
export default function InvoiceTaxRedirect() {
  redirect("/settings/financial/tax");
}
