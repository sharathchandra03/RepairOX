import { redirect } from "next/navigation";

/** Banking & Transfers became Cash & Bank. Old bookmarks keep working. */
export default function BankingRedirect() {
  redirect("/accounts/cash-bank");
}
