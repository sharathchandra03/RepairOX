import { redirect } from "next/navigation";
/* The Excel price-list template lives with the bulk import / export tools. */
export default function PriceTemplateRedirect() {
  redirect("/inventory/import-export");
}
