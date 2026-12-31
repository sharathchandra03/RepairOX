/* ──────────────────────────────────────────────────────────────────────────
   Daily Ledger — the day book / bank ledger, built from Cash & Bank (pure, no React).
   Convention (the account's own books): DEBIT = money received into the account, CREDIT = money paid out.
   Balance is Dr when the account holds money, Cr when overdrawn.
   One source of truth: the same rows as Cash & Bank, so the two screens can never disagree.
   Also produces the printable A4 ledger and the spreadsheet rows.
   ────────────────────────────────────────────────────────────────────────── */
import { UNLINKED_ID, collectTxns, compareTxn, todayIso, withCashAccount, type AccountEntry, type Txn } from "@/lib/cash-bank";
import type { ListDatePreset } from "@/lib/date-filter";
import type { FinanceAccount, SupplierPayment, SupplierRefund } from "@/lib/supplier-payables";

export const ALL_ACCOUNTS = "all";
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type BookRow = Txn & { debit: number; credit: number; balance: number; account: string; voucher: string; store: string };
export type BookDay = { date: string; opening: number; rows: BookRow[]; debit: number; credit: number; closing: number };
export type Book = { opening: number; days: BookDay[]; debit: number; credit: number; closing: number; count: number; from: string; to: string };

/** Accounting voucher type of a row. */
export function voucherType(t: Txn): string {
  const k = t.entry?.kind;
  if (k === "transfer_in" || k === "transfer_out") return "Contra";
  if (k === "adjust_add" || k === "adjust_reduce") return t.entry?.category ? (k === "adjust_add" ? "Receipt" : "Payment") : "Journal";
  if (k === "payment_in" || t.source === "supplier_refund") return "Receipt";
  if (k === "refund") return t.received > 0 ? "Receipt" : "Payment";
  return "Payment";
}

/* ── Period ─────────────────────────────────────────────────────────────── */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
/** Calendar bounds (YYYY-MM-DD, inclusive) of the standard date strip. "all" runs from the first to the last transaction. */
export function periodBounds(preset: ListDatePreset, from: string, to: string, earliest?: string, latest?: string): { from: string; to: string } {
  const now = new Date(); const today = ymd(now);
  switch (preset) {
    case "today": return { from: today, to: today };
    case "yesterday": { const y = ymd(addDays(now, -1)); return { from: y, to: y }; }
    case "7days": return { from: ymd(addDays(now, -6)), to: today };
    case "thismonth": return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
    case "lastmonth": return { from: ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: ymd(new Date(now.getFullYear(), now.getMonth(), 0)) };
    case "thisyear": return { from: `${now.getFullYear()}-01-01`, to: today };
    case "custom": return { from: from ? from.slice(0, 10) : earliest ?? today, to: to ? to.slice(0, 10) : today };
    default: return { from: earliest ?? today, to: latest && latest > today ? latest : today };
  }
}

/* ── Build ──────────────────────────────────────────────────────────────── */
type Source = { id: string; name: string; opening: number };
/** `storeIds`: leave out for the whole company (every row, including ones tied to no store, and the accounts' opening balances).
 *  Give the store(s) for a store ledger: only rows of those stores, and no opening balances (they belong to the company, not a store). */
export function buildBook(o: {
  accounts: FinanceAccount[]; entries: AccountEntry[]; payments: SupplierPayment[]; refunds: SupplierRefund[]; accountId: string; from: string; to: string; storeIds?: string[] | null; storeNames?: Record<string, string>;
}): Book {
  const scoped = !!o.storeIds;
  const storeSet = new Set(o.storeIds ?? []);
  const all = withCashAccount(o.accounts);
  const sources: Source[] = o.accountId === ALL_ACCOUNTS
    ? [...all.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, opening: a.openingBalance })), { id: "", name: "Unlinked", opening: 0 }]
    : o.accountId === UNLINKED_ID ? [{ id: "", name: "Unlinked", opening: 0 }]
    : all.filter((a) => a.id === o.accountId).map((a) => ({ id: a.id, name: a.name, opening: a.openingBalance }));
  const rows = sources.flatMap((s) => collectTxns(s.id, o.entries, o.payments, o.refunds).filter((t) => t.status === "posted" && (!scoped || (!!t.storeId && storeSet.has(t.storeId)))).map((t) => ({ t, name: s.name })))
    .sort((a, b) => compareTxn(a.t, b.t));
  let bal = scoped ? 0 : sources.reduce((n, s) => n + s.opening, 0);
  for (const { t } of rows) if (t.date < o.from) bal = r2(bal + t.received - t.paid);
  const opening = bal;
  const days: BookDay[] = [];
  for (const { t, name } of rows) {
    if (t.date < o.from || t.date > o.to) continue;
    let d = days[days.length - 1];
    if (!d || d.date !== t.date) { d = { date: t.date, opening: bal, rows: [], debit: 0, credit: 0, closing: bal }; days.push(d); }
    bal = r2(bal + t.received - t.paid);
    d.rows.push({ ...t, debit: t.received, credit: t.paid, balance: bal, account: name, voucher: voucherType(t), store: o.storeNames?.[t.storeId] ?? "" });
    d.debit = r2(d.debit + t.received); d.credit = r2(d.credit + t.paid); d.closing = bal;
  }
  return {
    opening, days, closing: bal, from: o.from, to: o.to, count: days.reduce((n, d) => n + d.rows.length, 0),
    debit: r2(days.reduce((n, d) => n + d.debit, 0)), credit: r2(days.reduce((n, d) => n + d.credit, 0)),
  };
}
/** First / last transaction day across the books (for the "All" period). */
export function bookExtent(entries: AccountEntry[], payments: SupplierPayment[], refunds: SupplierRefund[]): { earliest?: string; latest?: string } {
  const ds = [...entries.filter((e) => e.status === "posted").map((e) => e.date), ...payments.filter((p) => p.status === "posted").map((p) => p.paidAt.slice(0, 10)), ...refunds.filter((r) => r.status === "posted").map((r) => r.receivedAt.slice(0, 10))].sort();
  return { earliest: ds[0], latest: ds[ds.length - 1] };
}

/* ── Formatting ─────────────────────────────────────────────────────────── */
/** 12,34,567.00 (Indian grouping, always two decimals) — ledgers show paise. */
export const ledgerAmount = (n: number): string => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
/** "12,34,567.00 Dr" / "500.00 Cr". */
export const drCr = (n: number): string => `${ledgerAmount(n)} ${n < 0 ? "Cr" : "Dr"}`;
export const longDate = (d: string): string => new Date(`${d}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
export const shortDate = (d: string): string => new Date(`${d}T12:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
export const periodLabel = (from: string, to: string): string => (from === to ? shortDate(from) : `${shortDate(from)} to ${shortDate(to)}`);
export const particulars = (r: BookRow): string => r.party || r.category || r.type;

/* ── Spreadsheet ────────────────────────────────────────────────────────── */
export const LEDGER_HEADERS = ["Date", "Particulars", "Narration", "Voucher type", "Voucher no.", "Account", "Store", "Mode", "Debit (Dr)", "Credit (Cr)", "Balance", "Dr/Cr"];
export function ledgerSheetRows(b: Book): (string | number)[][] {
  const out: (string | number)[][] = [["", "Opening balance b/f", "", "", "", "", "", "", "", "", Math.abs(b.opening), b.opening < 0 ? "Cr" : "Dr"]];
  for (const d of b.days) for (const r of d.rows) out.push([r.date, particulars(r), r.remarks, r.voucher, r.txnNo, r.account, r.store, r.mode, r.debit || "", r.credit || "", Math.abs(r.balance), r.balance < 0 ? "Cr" : "Dr"]);
  out.push(["", "Total for the period", "", "", "", "", "", "", b.debit, b.credit, "", ""]);
  out.push(["", "Closing balance c/f", "", "", "", "", "", "", "", "", Math.abs(b.closing), b.closing < 0 ? "Cr" : "Dr"]);
  return out;
}

/* ── Print (A4 landscape) ───────────────────────────────────────────────── */
const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
export type LedgerPrintMeta = { company: string; address: string; contact: string; accountLabel: string; showAccount: boolean; printedBy: string };
export function ledgerPrintHtml(b: Book, m: LedgerPrintMeta): string {
  const cols = m.showAccount ? 9 : 8;
  const num = (v: number) => (v ? ledgerAmount(v) : "");
  const body = b.days.map((d) => `
    <tr class="day"><td colspan="${cols}">${esc(longDate(d.date))}</td></tr>
    ${d.rows.map((r) => `<tr class="row">
      <td class="nw">${esc(shortDate(r.date))}</td>
      <td><b>${esc(particulars(r))}</b>${r.remarks || r.store ? `<div class="sub">${esc([r.store, r.remarks].filter(Boolean).join(" · "))}</div>` : ""}</td>
      <td class="nw">${esc(r.voucher)}</td><td class="nw">${esc(r.txnNo)}</td>${m.showAccount ? `<td>${esc(r.account)}</td>` : ""}<td class="nw">${esc(r.mode)}</td>
      <td class="n">${num(r.debit)}</td><td class="n">${num(r.credit)}</td><td class="n nw">${esc(drCr(r.balance))}</td></tr>`).join("")}
    <tr class="tot"><td colspan="${cols - 3}" class="r">Day total · closing balance</td><td class="n">${num(d.debit)}</td><td class="n">${num(d.credit)}</td><td class="n nw">${esc(drCr(d.closing))}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Daily Ledger ${esc(periodLabel(b.from, b.to))}</title><style>
  @page { size: A4 landscape; margin: 12mm 10mm 14mm; }
  * { box-sizing: border-box; } body { font: 11px/1.35 "Helvetica Neue", Arial, sans-serif; color: #111; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 8px; }
  h1 { font-size: 17px; margin: 0 0 2px; } .co { font-size: 14px; font-weight: 700; } .muted { color: #555; }
  .meta { text-align: right; } .meta b { font-size: 13px; }
  .sum { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #111; margin-bottom: 8px; }
  .sum div { padding: 5px 8px; border-right: 1px solid #111; } .sum div:last-child { border-right: 0; }
  .sum span { display: block; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: #555; } .sum b { font-size: 13px; }
  table { width: 100%; border-collapse: collapse; } thead { display: table-header-group; }
  th { background: #e9ecf5; border: 1px solid #111; padding: 5px 6px; font-size: 9.5px; text-transform: uppercase; letter-spacing: .04em; text-align: left; }
  th.n, td.n { text-align: right; } td { border-left: 1px solid #111; border-right: 1px solid #111; padding: 4px 6px; vertical-align: top; }
  tr { page-break-inside: avoid; } .nw { white-space: nowrap; } .sub { color: #555; font-size: 10px; }
  tr.day td { background: #f3f4f8; font-weight: 700; border-top: 1px solid #111; border-bottom: 1px solid #aaa; }
  tr.row td { border-bottom: 1px solid #ddd; } tr.tot td { border-top: 1px solid #111; border-bottom: 1px solid #111; font-weight: 700; background: #fafafa; } td.r { text-align: right; }
  tr.open td, tr.grand td, tr.close td { border: 1px solid #111; font-weight: 700; padding: 5px 6px; } tr.grand td { background: #e9ecf5; }
  .sign { display: flex; justify-content: space-between; margin-top: 38px; } .sign div { width: 22%; border-top: 1px solid #111; padding-top: 4px; text-align: center; font-size: 10px; }
  .foot { margin-top: 10px; color: #555; font-size: 9.5px; display: flex; justify-content: space-between; }
  </style></head><body>
  <header><div><div class="co">${esc(m.company)}</div>${m.address ? `<div class="muted">${esc(m.address)}</div>` : ""}${m.contact ? `<div class="muted">${esc(m.contact)}</div>` : ""}</div>
  <div class="meta"><h1>Daily Ledger</h1><div><b>${esc(m.accountLabel)}</b></div><div class="muted">${esc(periodLabel(b.from, b.to))}</div></div></header>
  <div class="sum"><div><span>Opening balance</span><b>${esc(drCr(b.opening))}</b></div><div><span>Total debit (received)</span><b>${ledgerAmount(b.debit)}</b></div><div><span>Total credit (paid)</span><b>${ledgerAmount(b.credit)}</b></div><div><span>Closing balance</span><b>${esc(drCr(b.closing))}</b></div></div>
  <table><thead><tr><th>Date</th><th>Particulars</th><th>Voucher</th><th>Vch no.</th>${m.showAccount ? "<th>Account</th>" : ""}<th>Mode</th><th class="n">Debit (₹)</th><th class="n">Credit (₹)</th><th class="n">Balance</th></tr></thead><tbody>
  <tr class="open"><td colspan="${cols - 1}">Opening balance b/f</td><td class="n nw">${esc(drCr(b.opening))}</td></tr>
  ${body || `<tr><td colspan="${cols}" style="text-align:center;padding:18px;border-bottom:1px solid #111">No transactions in this period</td></tr>`}
  <tr class="grand"><td colspan="${cols - 3}" class="r">Total for the period</td><td class="n">${ledgerAmount(b.debit)}</td><td class="n">${ledgerAmount(b.credit)}</td><td></td></tr>
  <tr class="close"><td colspan="${cols - 1}">Closing balance c/f</td><td class="n nw">${esc(drCr(b.closing))}</td></tr></tbody></table>
  <div class="sign"><div>Prepared by</div><div>Verified by</div><div>Authorised signatory</div></div>
  <div class="foot"><span>Debit = money received · Credit = money paid out · Dr = money held, Cr = overdrawn</span><span>Printed ${esc(new Date().toLocaleString("en-IN"))}${m.printedBy ? ` by ${esc(m.printedBy)}` : ""} · ${b.count} entries</span></div>
  </body></html>`;
}

/** Print through a hidden iframe (no pop-up blocker, no navigation). */
export function printLedger(html: string): void {
  if (typeof document === "undefined") return;
  const f = document.createElement("iframe");
  f.setAttribute("aria-hidden", "true");
  Object.assign(f.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(f);
  const w = f.contentWindow!;
  w.document.open(); w.document.write(html); w.document.close();
  const go = () => { w.focus(); w.print(); setTimeout(() => f.remove(), 2000); };
  if (w.document.readyState === "complete") setTimeout(go, 50); else f.onload = go;
}
export { todayIso };
