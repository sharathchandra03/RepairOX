/* Payment mode → Daily Ledger account (Settings → Financial → Accounting).
   The StoreSettingsProvider publishes the organisation's routing here, so the
   code that posts to the Daily Ledger (expenses, refunds, supplier payments,
   manual entries) decides Cash vs Bank from ONE place. Default: only cash goes
   to the cash drawer; every other mode lands in the bank. */
export type LedgerAccount = "Cash" | "Bank";
let routing: Record<string, LedgerAccount> = {};
export function setPaymentRouting(map: Record<string, LedgerAccount> | null | undefined) {
  routing = map ?? {};
}
/** Normalise a mode label ("Bank Transfer", "UPI", "bank_transfer") to its key. */
export function paymentModeKey(mode: string): string {
  return mode.trim().toLowerCase().replace(/[\s-]+/g, "_");
}
/** The ledger account a payment in this mode lands in. */
export function ledgerAccountFor(mode: string | null | undefined): LedgerAccount {
  const key = paymentModeKey(mode ?? "");
  if (routing[key]) return routing[key];
  if (key === "bank") return "Bank";
  return key === "cash" ? "Cash" : "Bank";
}
