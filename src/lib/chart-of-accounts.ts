/* ──────────────────────────────────────────────────────────────────────────
   Chart of Accounts — pure engine (no React, no network). Accounts & Finance → Account Management.
   Every "account head" is DERIVED from records that already exist, so nothing here can drift from the books:
     income     sales (invoices), other income (Add money vouchers)
     expense    one head per Expense category, supplier purchases, payroll, bank charges
     asset      Cash in hand + each bank / UPI account (Cash & Bank), unlinked money, receivables, staff advances
     liability  payables (supplier bills), salary payable, GST collected, loans received
     equity     owner capital less drawings, profit / loss for the period
   Income and expense heads count the chosen PERIOD. Asset, liability and equity heads are balances as of today.
   The only heads a person creates are Expense heads (an Expense category), because that is the one list the
   business edits by hand. Everything else is maintained by the module that owns it (`href`).
   ────────────────────────────────────────────────────────────────────────── */
import type { AccountEntry } from "@/lib/cash-bank";
import { billOutstanding, type Allocation, type FinanceAccount, type SupplierBill } from "@/lib/supplier-payables";
import { employeeSummary, type EmployeeEntry } from "@/lib/party-ledger";
import type { Expense, ExpenseCategory } from "@/lib/expense-store";

export type HeadType = "income" | "expense" | "asset" | "liability" | "equity";
export const HEAD_TYPES: HeadType[] = ["income", "expense", "asset", "liability", "equity"];
export const HEAD_TYPE_LABEL: Record<HeadType, string> = { income: "Income", expense: "Expense", asset: "Asset", liability: "Liability", equity: "Equity" };

export type AccountHead = {
  /** Stable code, e.g. "4010". */
  code: string;
  name: string;
  type: HeadType;
  description: string;
  /** Where the number comes from, shown as a small label. */
  source: string;
  /** Period total (income / expense) or balance as of today (everything else). */
  amount: number;
  basis: "period" | "balance";
  /** How many records make up the number. */
  count: number;
  /** The page that owns these records. */
  href: string;
  /** Set for heads a person created (an Expense category); only these can be removed. */
  categoryId?: string;
  /** The head's balance has a normal side that is not the usual one (e.g. a negative bank balance). */
  warn?: boolean;
};

/** Add money categories that are income (the rest are capital / loans / corrections). */
export const OTHER_INCOME_CATEGORIES = ["Interest received", "Other income", "Other receipt"];
export const BANK_CHARGE_CATEGORY = "Bank charges";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const day = (s: string) => String(s ?? "").slice(0, 10);

export type InvoiceLite = { id: string; total: number; tax: number; paidAmount: number; createdAt: string; dueDate?: string };

export type ChartInput = {
  /** Issued, non-proforma, non-cancelled invoices (see isLedgerInvoice in party-ledger.ts). */
  invoices: InvoiceLite[];
  expenses: Expense[];
  categories: ExpenseCategory[];
  accounts: (Pick<FinanceAccount, "id" | "name" | "kind" | "active"> & { isCashInHand?: boolean; balance: number })[];
  unlinked: { balance: number; count: number };
  entries: AccountEntry[];
  bills: SupplierBill[];
  allocations: Allocation[];
  employeeEntries: EmployeeEntry[];
  /** True when an ISO date / datetime is inside the chosen period. */
  inPeriod: (iso: string) => boolean;
};

const sumBy = <T,>(rows: T[], f: (r: T) => number) => r2(rows.reduce((n, r) => n + f(r), 0));

export function buildChart(i: ChartInput): AccountHead[] {
  const heads: AccountHead[] = [];
  const posted = i.entries.filter((e) => e.status === "posted");
  const entriesIn = (kind: AccountEntry["kind"], cats: string[], onlyPeriod: boolean) =>
    posted.filter((e) => e.kind === kind && cats.includes(e.category) && (!onlyPeriod || i.inPeriod(`${day(e.date)}T12:00:00`)));

  /* ── Income ── */
  const sales = i.invoices.filter((v) => i.inPeriod(v.createdAt));
  heads.push({ code: "4010", name: "Sales & service revenue", type: "income", description: "Invoiced sales and repairs, before GST", source: "Invoices", amount: sumBy(sales, (v) => v.total - (v.tax || 0)), basis: "period", count: sales.length, href: "/invoice" });
  const otherIn = entriesIn("adjust_add", OTHER_INCOME_CATEGORIES, true);
  heads.push({ code: "4020", name: "Other income", type: "income", description: "Interest and other receipts added in Cash & Bank", source: "Cash & Bank", amount: sumBy(otherIn, (e) => e.amount), basis: "period", count: otherIn.length, href: "/accounts/cash-bank" });

  /* ── Expense: one head per category ── */
  const live = i.expenses.filter((e) => e.status === "active" && i.inPeriod(`${day(e.date)}T12:00:00`));
  const known = new Set(i.categories.map((c) => c.label.trim().toLowerCase()));
  i.categories.forEach((c, idx) => {
    const rows = live.filter((e) => e.category.trim().toLowerCase() === c.label.trim().toLowerCase());
    heads.push({ code: String(5010 + idx * 10), name: c.label, type: "expense", description: "Expense category", source: "Expenses", amount: sumBy(rows, (e) => e.amount), basis: "period", count: rows.length, href: "/expenses", categoryId: c.id });
  });
  const stray = live.filter((e) => !known.has(e.category.trim().toLowerCase()));
  if (stray.length) heads.push({ code: "5990", name: "Uncategorised expenses", type: "expense", description: "Expenses whose category was removed or left blank", source: "Expenses", amount: sumBy(stray, (e) => e.amount), basis: "period", count: stray.length, href: "/expenses" });

  const purchases = i.bills.filter((b) => b.kind === "invoice" && b.status !== "void" && i.inPeriod(`${day(b.billDate)}T12:00:00`));
  heads.push({ code: "5100", name: "Purchases from suppliers", type: "expense", description: "Supplier invoices recorded in Payables", source: "Payables", amount: sumBy(purchases, (b) => b.total), basis: "period", count: purchases.length, href: "/accounts/payables" });
  const payroll = i.employeeEntries.filter((e) => e.status === "posted" && e.kind === "salary_due" && i.inPeriod(`${day(e.date)}T12:00:00`));
  heads.push({ code: "5200", name: "Salaries & wages (payroll)", type: "expense", description: "Monthly salary due, from Payroll", source: "Payroll", amount: sumBy(payroll, (e) => e.amount), basis: "period", count: payroll.length, href: "/employees/payroll" });
  const charges = entriesIn("adjust_reduce", [BANK_CHARGE_CATEGORY], true);
  heads.push({ code: "5300", name: "Bank charges", type: "expense", description: "Charges reduced from an account in Cash & Bank", source: "Cash & Bank", amount: sumBy(charges, (e) => e.amount), basis: "period", count: charges.length, href: "/accounts/cash-bank" });

  /* ── Assets ── */
  const cash = i.accounts.filter((a) => a.isCashInHand || a.kind === "cash");
  const banks = i.accounts.filter((a) => !(a.isCashInHand || a.kind === "cash"));
  const accHead = (a: ChartInput["accounts"][number], code: string): AccountHead => ({
    code, name: a.name, type: "asset", description: a.active ? (a.isCashInHand || a.kind === "cash" ? "Cash drawer" : a.kind === "upi" ? "UPI / wallet" : a.kind === "card" ? "Card account" : "Bank account") : "Inactive account",
    source: "Cash & Bank", amount: a.balance, basis: "balance", count: i.entries.filter((e) => e.accountId === a.id).length, href: "/accounts/cash-bank", warn: a.balance < 0,
  });
  cash.forEach((a, n) => heads.push(accHead(a, String(1010 + n * 10))));
  banks.forEach((a, n) => heads.push(accHead(a, String(1100 + n * 10))));
  if (i.unlinked.count > 0) heads.push({ code: "1190", name: "Unlinked transactions", type: "asset", description: "Money with no account chosen. Move it to an account.", source: "Cash & Bank", amount: i.unlinked.balance, basis: "balance", count: i.unlinked.count, href: "/accounts/cash-bank", warn: true });
  const owing = i.invoices.map((v) => ({ v, due: Math.max(0, r2(v.total - (v.paidAmount || 0))) })).filter((x) => x.due > 0);
  heads.push({ code: "1200", name: "Accounts receivable", type: "asset", description: "Unpaid balance on customer invoices", source: "Receivables", amount: sumBy(owing, (x) => x.due), basis: "balance", count: owing.length, href: "/accounts/receivables" });

  const byStaff = new Map<string, EmployeeEntry[]>();
  for (const e of i.employeeEntries) byStaff.set(e.staffId, [...(byStaff.get(e.staffId) ?? []), e]);
  const staffBal = [...byStaff.values()].map((rows) => employeeSummary(rows).balance);
  heads.push({ code: "1300", name: "Staff advances & loans", type: "asset", description: "Salary advances and loans staff still owe back", source: "Employee ledger", amount: r2(staffBal.filter((b) => b > 0).reduce((n, b) => n + b, 0)), basis: "balance", count: staffBal.filter((b) => b > 0).length, href: "/employees/salary-advances" });

  /* ── Liabilities ── */
  const owed = i.bills.filter((b) => billOutstanding(b, i.allocations) > 0);
  heads.push({ code: "2010", name: "Accounts payable", type: "liability", description: "Supplier invoices not yet paid", source: "Payables", amount: sumBy(owed, (b) => billOutstanding(b, i.allocations)), basis: "balance", count: owed.length, href: "/accounts/payables" });
  heads.push({ code: "2020", name: "Salary payable", type: "liability", description: "Salary due to staff and not yet paid", source: "Employee ledger", amount: r2(staffBal.filter((b) => b < 0).reduce((n, b) => n + -b, 0)), basis: "balance", count: staffBal.filter((b) => b < 0).length, href: "/employees/payroll" });
  heads.push({ code: "2030", name: "GST collected on sales", type: "liability", description: "Tax on invoices in the period, payable to the government", source: "Invoices", amount: sumBy(sales, (v) => v.tax || 0), basis: "period", count: sales.filter((v) => (v.tax || 0) > 0).length, href: "/invoice" });
  const loansIn = entriesIn("adjust_add", ["Loan received"], false), loansOut = entriesIn("adjust_reduce", ["Loan repayment"], false);
  heads.push({ code: "2100", name: "Loans received", type: "liability", description: "Loans taken, less repayments", source: "Cash & Bank", amount: r2(sumBy(loansIn, (e) => e.amount) - sumBy(loansOut, (e) => e.amount)), basis: "balance", count: loansIn.length + loansOut.length, href: "/accounts/cash-bank" });

  /* ── Equity ── */
  const cap = entriesIn("adjust_add", ["Owner capital"], false), draw = entriesIn("adjust_reduce", ["Owner drawings"], false);
  heads.push({ code: "3010", name: "Owner's capital (net of drawings)", type: "equity", description: "Money the owner put in, less money taken out", source: "Cash & Bank", amount: r2(sumBy(cap, (e) => e.amount) - sumBy(draw, (e) => e.amount)), basis: "balance", count: cap.length + draw.length, href: "/accounts/cash-bank" });
  const income = heads.filter((h) => h.type === "income").reduce((n, h) => n + h.amount, 0);
  const spent = heads.filter((h) => h.type === "expense").reduce((n, h) => n + h.amount, 0);
  heads.push({ code: "3020", name: "Profit / loss for the period", type: "equity", description: "Income less expenses in the period", source: "Calculated", amount: r2(income - spent), basis: "period", count: 0, href: "/reports" });

  return heads.sort((a, b) => a.code.localeCompare(b.code));
}

export type ChartTotals = { income: number; expense: number; net: number; assets: number; liabilities: number; cashAndBank: number; receivable: number; payable: number };
export function chartTotals(heads: AccountHead[]): ChartTotals {
  const sum = (t: HeadType, pred: (h: AccountHead) => boolean = () => true) => r2(heads.filter((h) => h.type === t && pred(h)).reduce((n, h) => n + h.amount, 0));
  const income = sum("income"), expense = sum("expense");
  const code = (c: string) => heads.find((h) => h.code === c)?.amount ?? 0;
  return {
    income, expense, net: r2(income - expense), assets: sum("asset"), liabilities: sum("liability", (h) => h.basis === "balance"),
    cashAndBank: sum("asset", (h) => h.source === "Cash & Bank"), receivable: code("1200"), payable: code("2010"),
  };
}

/** Why a head cannot be removed ("" = it can). Only an Expense category head is removable, and only when nothing uses it. */
export function removeBlocker(h: AccountHead, allExpenses: Expense[]): string {
  if (!h.categoryId) return "Built-in head. It is maintained by " + h.source + ".";
  const used = allExpenses.filter((e) => e.status === "active" && e.category.trim().toLowerCase() === h.name.trim().toLowerCase()).length;
  return used > 0 ? `${used} expense${used === 1 ? "" : "s"} use this head. Move them to another category first.` : "";
}

/** Error text for a new head name ("" = fine). */
export function validateHeadName(name: string, categories: ExpenseCategory[]): string {
  const n = name.trim();
  if (!n) return "Enter a name for the account head.";
  if (n.length > 60) return "Keep the name under 60 characters.";
  if (categories.some((c) => c.label.trim().toLowerCase() === n.toLowerCase())) return "An expense head with this name already exists.";
  return "";
}
