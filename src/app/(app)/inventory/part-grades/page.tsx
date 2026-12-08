import { redirect } from "next/navigation";
/* Grades and variants are set in the item form and listed in Item Master (Variants tab). Old links land there. */
export default function Page() {
  redirect("/inventory/item-master?tab=variants");
}
