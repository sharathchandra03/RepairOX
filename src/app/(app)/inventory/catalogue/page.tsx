import { redirect } from "next/navigation";
/* The catalogue is the shop Price List (devices → parts, with selling prices). */
export default function CatalogueRedirect() {
  redirect("/price-list");
}
