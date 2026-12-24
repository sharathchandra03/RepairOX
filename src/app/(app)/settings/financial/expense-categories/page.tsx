import { redirect } from "next/navigation";

/** Expense categories now live at Settings → Store → Expenses. */
export default function ExpenseCategoriesRedirect() {
  redirect("/settings/store/expenses");
}
