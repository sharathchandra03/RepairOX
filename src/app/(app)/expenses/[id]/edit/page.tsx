"use client";
import { useParams } from "next/navigation";
import { ExpenseForm } from "@/components/expenses/expense-form";

export default function EditExpensePage() {
  const { id } = useParams<{ id: string }>();
  return <ExpenseForm expenseId={decodeURIComponent(id)} />;
}
