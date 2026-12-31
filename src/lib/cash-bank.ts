/* ──────────────────────────────────────────────────────────────────────────
   Cash & Bank — pure engine (no React, no network). Accounts & Finance.
   An ACCOUNT is a finance_accounts row (Cash in hand, a bank, a UPI wallet …).
   Money reaches an account three ways:
     • account_entries  customer payments, expenses, refunds, transfers, add/reduce money
     • supplier payments (out) and supplier refunds (in) from Payables, which already name an account
   Balance = opening + entries in − entries out − supplier payments + supplier refunds (void rows ignored).
   Rows with no account are "Unlinked transactions": counted in Total Balance, movable to an account.
   The SQL function cash_bank_balance() in migration 0168 is the same formula; keep them in step.
   ────────────────────────────────────────────────────────────────────────── */
import type { FinanceAccount, SupplierPayment, SupplierRefund } from "@/lib/supplier-payables";

export type EntryKind = "payment_in" | "payment_out" | "expense" | "refund" | "transfer_in" | "transfer_out" | "adjust_add" | "adjust_reduce";
export type AccountEntry = {
  id: string; accountId: string; date: string; kind: EntryKind; direction: "in" | "out"; amount: number;
  mode: string; party: string; refType: string; refId: string; refLabel: string; sourceKey: string;
  remarks: string; transferGroup: string; status: "posted" | "void"; voidReason: string; createdByName: string; createdAt: string;
  /** Store (branches row) the money belongs to; "" = company-wide / not tied to a store. */
  storeId: string;
  /** Voucher category picked on Add / reduce money ("" for automatic rows). */
  category: string;
};

/** The id of every company's single "Cash in hand" account (also the local/demo one). */
export const CASH_ACCOUNT_ID = "FA-CASH";
/** The pseudo-account that holds rows with no account. */
export const UNLINKED_ID = "__unlinked__";

export const KIND_LABEL: Record<EntryKind | "supplier_payment" | "supplier_refund", string> = {
  payment_in: "Payment In", payment_out: "Payment Out", expense: "Expense", refund: "Refund",
  transfer_in: "Transfer In", transfer_out: "Transfer Out", adjust_add: "Money Added", adjust_reduce: "Money Reduced",
  supplier_payment: "Supplier Payment", supplier_refund: "Supplier Refund",
};
/** Rows a person made by hand: they can be voided from this page. The rest are voided where they came from. */
export const isManualKind = (k: EntryKind): boolean => k === "adjust_add" || k === "adjust_reduce" || k === "transfer_in" || k === "transfer_out";

/** Voucher categories for Add / reduce money. Add = a Receipt voucher, Reduce = a Payment voucher. */
export const ADD_CATEGORIES = ["Owner capital", "Loan received", "Interest received", "Other income", "Balance correction", "Other receipt"] as const;
export const REDUCE_CATEGORIES = ["Owner drawings", "Loan repayment", "Bank charges", "Rent & utilities", "Salary & advances", "Balance correction", "Other payment"] as const;
export const categoriesFor = (op: "add" | "reduce"): readonly string[] => (op === "add" ? ADD_CATEGORIES : REDUCE_CATEGORIES);

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const n = (v: unknown) => (v == null ? 0 : Number(v));

export const rowToEntry = (r: any): AccountEntry => ({
  id: r.id, accountId: r.account_id ?? "", date: String(r.entry_date ?? "").slice(0, 10), kind: r.kind, direction: r.direction, amount: n(r.amount),
  mode: r.mode ?? "", party: r.party ?? "", refType: r.ref_type ?? "", refId: r.ref_id ?? "", refLabel: r.ref_label ?? "", sourceKey: r.source_key ?? "",
  remarks: r.remarks ?? "", transferGroup: r.transfer_group ?? "", status: r.status ?? "posted", voidReason: r.void_reason ?? "",
  createdByName: r.created_by_name ?? "", createdAt: r.created_at ?? "", storeId: r.store_id ?? "", category: r.category ?? "",
});

/* ── Accounts ───────────────────────────────────────────────────────────── */
export const isCashAccount = (a: Pick<FinanceAccount, "kind" | "isCashInHand">): boolean => !!a.isCashInHand || a.kind === "cash";

/** The company's Cash in hand box. Local / demo mode has no DB row, so a virtual one stands in. */
export function withCashAccount(accounts: FinanceAccount[]): FinanceAccount[] {
  if (accounts.some((a) => a.isCashInHand)) return accounts;
  return [{ id: CASH_ACCOUNT_ID, name: "Cash in hand", kind: "cash", detail: "", openingBalance: 0, active: true, isCashInHand: true }, ...accounts];
}
export const cashAccountOf = (accounts: FinanceAccount[]): FinanceAccount => withCashAccount(accounts).find((a) => a.isCashInHand)!;

/** "HDFC · ••7950" — what is shown under an account's name. */
export function accountSubtitle(a: FinanceAccount): string {
  if (a.isCashInHand) return "Cash drawer";
  const last4 = (a.accountNumber ?? "").slice(-4);
  const parts = [a.bankName, last4 ? `••${last4}` : "", !a.bankName && !last4 ? a.detail : ""].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return a.kind === "cash" ? "Cash" : a.kind === "upi" ? "UPI / wallet" : a.kind === "card" ? "Card" : "Account";
}
/** The `detail` column older screens (Payables → Accounts, pickers) still show. */
export const accountDetailText = (d: { bankName?: string; accountNumber?: string; upiId?: string }): string =>
  [d.bankName, d.accountNumber ? `••${d.accountNumber.slice(-4)}` : "", d.upiId].filter(Boolean).join(" · ");

/* ── Balances ───────────────────────────────────────────────────────────── */
export function accountBalance(a: Pick<FinanceAccount, "id" | "openingBalance">, entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[]): number {
  let b = a.openingBalance;
  for (const e of entries) if (e.status === "posted" && e.accountId === a.id) b += e.direction === "in" ? e.amount : -e.amount;
  for (const p of payments) if (p.status === "posted" && p.accountId === a.id) b -= p.amount;
  for (const r of refunds) if (r.status === "posted" && r.accountId === a.id) b += r.amount;
  return r2(b);
}
/** Net of everything that names no account. */
export function unlinkedBalance(entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[]): number {
  let b = 0;
  for (const e of entries) if (e.status === "posted" && !e.accountId) b += e.direction === "in" ? e.amount : -e.amount;
  for (const p of payments) if (p.status === "posted" && !p.accountId) b -= p.amount;
  for (const r of refunds) if (r.status === "posted" && !r.accountId) b += r.amount;
  return r2(b);
}
export function unlinkedCount(entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[]): number {
  return entries.filter((e) => e.status === "posted" && !e.accountId).length + payments.filter((p) => p.status === "posted" && !p.accountId).length + refunds.filter((r) => r.status === "posted" && !r.accountId).length;
}
/** Total Balance: every active account plus whatever is still unlinked (an inactive account's money is not "ours to spend"). */
export function totalBalance(accounts: FinanceAccount[], entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[]): number {
  return r2(withCashAccount(accounts).filter((a) => a.active).reduce((s, a) => s + accountBalance(a, entries, payments, refunds), 0) + unlinkedBalance(entries, payments, refunds));
}

/* ── Transactions (the table) ───────────────────────────────────────────── */
export type Txn = {
  key: string; date: string; at: string; type: string; txnNo: string; party: string; mode: string;
  paid: number; received: number; remarks: string; status: "posted" | "void"; voidReason: string; accountId: string;
  /** "" = not tied to a store. */
  storeId: string; category: string;
  source: "entry" | "supplier_payment" | "supplier_refund"; entry?: AccountEntry;
};
const modeLabel = (m: string): string => {
  const k = m.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ({ cash: "Cash", upi: "UPI", bank_transfer: "Bank transfer", bank: "Bank", card: "Card", cheque: "Cheque", wallet: "Wallet", other: "Other" } as Record<string, string>)[k] ?? (m ? m.replace(/_/g, " ") : "");
};
export { modeLabel };

/** Every row that touches the account ("" = Unlinked), unsorted and without balances. */
export function collectTxns(id: string, entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[]): Txn[] {
  return [
    ...entries.filter((e) => e.accountId === id).map<Txn>((e) => ({
      key: `e:${e.id}`, date: e.date, at: e.createdAt, type: KIND_LABEL[e.kind], txnNo: e.refLabel || e.id, party: e.party, mode: modeLabel(e.mode),
      paid: e.direction === "out" ? e.amount : 0, received: e.direction === "in" ? e.amount : 0, remarks: e.remarks, status: e.status, voidReason: e.voidReason, accountId: e.accountId, storeId: e.storeId, category: e.category, source: "entry", entry: e,
    })),
    ...payments.filter((p) => p.accountId === id).map<Txn>((p) => ({
      key: `p:${p.id}`, date: p.paidAt.slice(0, 10), at: p.createdAt || p.paidAt, type: KIND_LABEL.supplier_payment, txnNo: p.id, party: p.vendorName, mode: modeLabel(p.mode),
      paid: p.amount, received: 0, remarks: p.note || p.reference, status: p.status, voidReason: p.voidReason, accountId: p.accountId, storeId: p.storeId ?? "", category: "", source: "supplier_payment",
    })),
    ...refunds.filter((r) => r.accountId === id).map<Txn>((r) => ({
      key: `r:${r.id}`, date: r.receivedAt.slice(0, 10), at: r.receivedAt, type: KIND_LABEL.supplier_refund, txnNo: r.id, party: r.vendorName, mode: modeLabel(r.mode),
      paid: 0, received: r.amount, remarks: r.note || r.reference, status: r.status, voidReason: r.voidReason, accountId: r.accountId, storeId: r.storeId ?? "", category: "", source: "supplier_refund",
    })),
  ];
}
export const compareTxn = (a: Txn, b: Txn): number => a.date.localeCompare(b.date) || a.at.localeCompare(b.at) || a.key.localeCompare(b.key);

/** Every row that touches `accountId` ("" = Unlinked), newest first, each with the balance AFTER it.
 *  Voided rows are listed (struck through in the UI) but never move the balance. */
export function accountTransactions(
  account: Pick<FinanceAccount, "id" | "openingBalance"> | null, entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[],
): (Txn & { balance: number })[] {
  const rows = collectTxns(account?.id ?? "", entries, payments, refunds).sort(compareTxn);
  let bal = account?.openingBalance ?? 0;
  const out = rows.map((t) => {
    if (t.status === "posted") bal = r2(bal + t.received - t.paid);
    return { ...t, balance: bal };
  });
  return out.reverse();
}
export const txnTotals = (rows: Pick<Txn, "paid" | "received" | "status">[]): { paid: number; received: number } =>
  rows.filter((t) => t.status === "posted").reduce((s, t) => ({ paid: r2(s.paid + t.paid), received: r2(s.received + t.received) }), { paid: 0, received: 0 });

/* ── Validation ─────────────────────────────────────────────────────────── */
export const isValidIfsc = (v: string): boolean => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.trim().toUpperCase());
export const isValidAccountNumber = (v: string): boolean => /^\d{9,18}$/.test(v.trim());
export const isValidUpi = (v: string): boolean => /^[\w.\-]{2,}@[A-Za-z][A-Za-z0-9.\-]{1,}$/.test(v.trim());

export type BankDraft = {
  name: string; openingBalance: string; openingDate: string; withBank: boolean;
  accountNumber: string; accountNumber2: string; holderName: string; ifsc: string; bankName: string; branchName: string; upiId: string;
};
/** First problem with the Add bank account form, or "" when it can be saved. */
export function validateBankDraft(d: BankDraft): string {
  if (!d.name.trim()) return "Give the account a name.";
  if (d.openingBalance.trim() !== "" && !Number.isFinite(Number(d.openingBalance))) return "Opening balance must be a number.";
  if (d.upiId.trim() && !isValidUpi(d.upiId)) return "That UPI ID does not look right. Use the form name@bank.";
  if (!d.withBank) return "";
  if (!d.accountNumber.trim() || !d.accountNumber2.trim() || !d.holderName.trim() || !d.ifsc.trim() || !d.bankName.trim() || !d.branchName.trim()) return "Fill every bank detail marked *.";
  if (!isValidAccountNumber(d.accountNumber)) return "Account number must be 9 to 18 digits.";
  if (d.accountNumber.trim() !== d.accountNumber2.trim()) return "The two account numbers do not match.";
  if (!isValidIfsc(d.ifsc)) return "IFSC code looks wrong. It is 4 letters, a 0, then 6 letters or digits (HDFC0000075).";
  return "";
}

/** Amount typed in a money box → a positive number, or 0 when empty / invalid. */
export const parseAmount = (v: string): number => { const x = Number(v.replace(/,/g, "")); return Number.isFinite(x) && x > 0 ? r2(x) : 0; };

export const todayIso = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** ISO datetime from a DateTimeField → the local calendar day (YYYY-MM-DD). */
export const isoToDay = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? todayIso() : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** YYYY-MM-DD → ISO datetime at midday local (so a day never slips across a time zone). */
export const dayToIso = (day: string): string => (day ? new Date(`${day}T12:00:00`).toISOString() : new Date().toISOString());
