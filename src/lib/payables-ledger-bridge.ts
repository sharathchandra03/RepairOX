"use client";
/* Supplier payments and refunds → Daily Ledger (the per-day cash / bank book at /accounts/ledger).
   Same pattern as expenses (expense-accounting-emitter.ts). The Daily Ledger keeps its entries in this browser,
   so a line appears on the device that recorded the payment; the payment itself is stored in the database and
   is the real record. Posting is best-effort and never blocks or fails a payment. */
import { ledgerAccountFor } from "@/lib/payment-routing";
import { getTransactionByReference, recordTransaction, removeTransaction, type PaymentMode } from "@/lib/daily-ledger-service";
import type { FinanceAccount, PayMode, SupplierPayment, SupplierRefund } from "@/lib/supplier-payables";

function map(mode: PayMode, account?: FinanceAccount): { paymentMode: PaymentMode; cashOrBank: "Cash" | "Bank" } {
  if (account?.kind === "cash") return { paymentMode: "Cash", cashOrBank: "Cash" };
  switch (mode) {
    // A named bank/cash account wins (above); otherwise Settings → Financial → Accounting decides.
    case "cash": return { paymentMode: "Cash", cashOrBank: ledgerAccountFor(mode) };
    case "upi": return { paymentMode: "UPI", cashOrBank: ledgerAccountFor(mode) };
    case "card": return { paymentMode: "Card", cashOrBank: ledgerAccountFor(mode) };
    case "cheque": return { paymentMode: "Cheque", cashOrBank: ledgerAccountFor(mode) };
    default: return { paymentMode: "Bank", cashOrBank: account?.kind === "bank" ? "Bank" : ledgerAccountFor(mode) };
  }
}
const day = (iso: string) => (iso || new Date().toISOString()).slice(0, 10);

export function postSupplierPayment(p: SupplierPayment, account: FinanceAccount | undefined, actor: string): void {
  try {
    if (getTransactionByReference(p.id)) return;     // never twice
    recordTransaction({ date: day(p.paidAt), module: "Expense", referenceId: p.id, description: `Supplier payment · ${p.vendorName}${p.reference ? ` · ${p.reference}` : ""}`,
      category: "Miscellaneous", ...map(p.mode, account), direction: "outflow", amount: p.amount, employee: actor, createdBy: actor });
  } catch { /* ledger is best-effort */ }
}
export function postSupplierRefund(r: SupplierRefund, account: FinanceAccount | undefined, actor: string): void {
  try {
    if (getTransactionByReference(r.id)) return;
    recordTransaction({ date: day(r.receivedAt), module: "Refund", referenceId: r.id, description: `Supplier refund received · ${r.vendorName}${r.reference ? ` · ${r.reference}` : ""}`,
      category: "Refund", ...map(r.mode, account), direction: "inflow", amount: r.amount, employee: actor, createdBy: actor });
  } catch { /* ledger is best-effort */ }
}
/** A voided payment / refund is taken out of the day book again. */
export function unpostReference(id: string): void {
  try { const t = getTransactionByReference(id); if (t) removeTransaction(t.id); } catch { /* best-effort */ }
}
