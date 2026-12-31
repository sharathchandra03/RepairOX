"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts & Finance → Daily Ledger: the day book / bank ledger.
   Built from Cash & Bank (same rows, same balances) in the books' own terms:
   DEBIT = money received, CREDIT = money paid out, running balance Dr / Cr, opening b/f and closing c/f
   per day and per period. Pick an account (or all), pick the period, then Print (A4) or Export.
   ────────────────────────────────────────────────────────────────────────── */
import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Download, Printer, Store } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { InvPageHeader } from "@/components/inventory/inv-ui";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { RoxHeadRow, RoxTableHead } from "@/components/ui/rox-table";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { useStoreContext } from "@/lib/store-context";
import { useCashBank } from "@/lib/cash-bank-context";
import { useStoreSettings } from "@/lib/store-settings";
import { usePermissions } from "@/lib/permissions-context";
import { UNLINKED_ID, accountSubtitle } from "@/lib/cash-bank";
import { downloadXLSX } from "@/lib/csv-utils";
import {
  ALL_ACCOUNTS, LEDGER_HEADERS, bookExtent, buildBook, drCr, ledgerAmount, ledgerPrintHtml, ledgerSheetRows, longDate, particulars, periodBounds, periodLabel, printLedger,
} from "@/lib/ledger-book";
import { cn } from "@/lib/utils";

const VOUCHER_TONE: Record<string, string> = {
  Receipt: "bg-emerald-50 text-emerald-700 ring-emerald-200", Payment: "bg-rose-50 text-rose-700 ring-rose-200",
  Contra: "bg-sky-50 text-sky-700 ring-sky-200", Journal: "bg-violet-50 text-violet-700 ring-violet-200",
};
const Amt = ({ v, tone }: { v: number; tone?: "dr" | "cr" }) => v ? <span className={cn("whitespace-nowrap font-semibold tabular-nums", tone === "dr" ? "text-emerald-700" : tone === "cr" ? "text-rose-600" : "")}>{ledgerAmount(v)}</span> : <span className="block text-center text-muted-foreground">—</span>;
const Bal = ({ v, bold }: { v: number; bold?: boolean }) => <span className={cn("whitespace-nowrap tabular-nums", bold ? "font-extrabold" : "font-bold", v < 0 && "text-rose-600")}>{drCr(v)}</span>;

export default function DailyLedgerPage() {
  const { accounts, entries, canView, ready, bookPayments: payments, bookRefunds: refunds, restricted } = useCashBank();
  const { stores, activeStoreId, canCrossBranch, getStore } = useStoreContext();
  const { settings } = useStoreSettings();
  const { currentUser } = usePermissions();
  const dateF = useInvDateFilter("thismonth");
  const [accountId, setAccountId] = useState(ALL_ACCOUNTS);
  // Store ledger: "" = every store the user may see (the whole company for multi-store users); otherwise one store.
  // It starts on the store chosen in the header switcher, so a store user lands on their own store's ledger.
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const [storePick, setStorePick] = useState<string | null>(null);
  const storeId = storePick ?? (activeStoreId && liveStores.some((s) => s.id === activeStoreId) ? activeStoreId : "");
  const storeIds = storeId ? [storeId] : restricted ? liveStores.map((s) => s.id) : null;
  const storeNames = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s.name])), [stores]);
  const storeLabel = storeId ? (getStore(storeId)?.name ?? "Store") : restricted ? "My stores" : "All shops";
  const showStoreCol = !storeId && liveStores.length > 1;
  const { unlinked } = useCashBank();

  // ?from=&to= (old per-day links, expense page) open the ledger on that range.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const f = q.get("from"), t = q.get("to"), a = q.get("account");
    if (f) { dateF.setRange(f, t ?? f); }
    if (a) setAccountId(a);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ext = useMemo(() => bookExtent(entries, payments, refunds), [entries, payments, refunds]);
  const { from, to } = periodBounds(dateF.preset, dateF.from, dateF.to, ext.earliest, ext.latest);
  const storeKey = storeIds ? storeIds.join(",") : "*";
  const book = useMemo(() => buildBook({ accounts, entries, payments, refunds, accountId, from, to, storeIds, storeNames }), [accounts, entries, payments, refunds, accountId, from, to, storeKey, storeNames]); // eslint-disable-line react-hooks/exhaustive-deps
  const showAccount = accountId === ALL_ACCOUNTS;
  const acct = accounts.find((a) => a.id === accountId);
  const baseLabel = accountId === ALL_ACCOUNTS ? "All accounts (cash and bank)" : accountId === UNLINKED_ID ? "Unlinked transactions" : acct ? `${acct.name}${acct.accountNumber ? ` · A/c ${acct.accountNumber}` : ""}` : "";
  const accountLabel = `${baseLabel} · ${storeLabel}`;
  const storeOptions = [{ label: restricted ? "All my stores" : "All shops", value: "" }, ...liveStores.map((s) => ({ label: s.name, value: s.id }))];
  const options = [
    { label: "All accounts (cash + bank)", value: ALL_ACCOUNTS },
    ...accounts.filter((a) => a.active).map((a) => ({ label: `${a.name} · ${accountSubtitle(a)}`, value: a.id })),
    ...(unlinked.count > 0 ? [{ label: "Unlinked transactions", value: UNLINKED_ID }] : []),
  ];
  const cols = showAccount ? 9 : 8;

  function print() {
    printLedger(ledgerPrintHtml(book, {
      company: settings.storeName, address: [settings.address, settings.city, settings.state, settings.postCode].filter(Boolean).join(", "),
      contact: [settings.phone || settings.mobile, settings.email].filter(Boolean).join(" · "), accountLabel, showAccount, printedBy: currentUser?.name ?? "",
    }));
  }
  async function exportXlsx() {
    await downloadXLSX(`Daily-Ledger-${storeLabel.replace(/[^\w]+/g, "-")}-${from}-to-${to}`, LEDGER_HEADERS, ledgerSheetRows(book), "Daily Ledger");
  }

  if (!canView) return <NoPermission title="Daily Ledger" subtitle="Ask an administrator for the View Financial Reports permission." />;
  const th = "whitespace-nowrap px-3 py-3.5 align-middle font-bold";
  const td = "px-3 py-3 align-middle";
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={BookOpen} title="Daily Ledger" subtitle="Day book of every rupee in and out, in ledger form: debit, credit and running balance"
        hint="Debit is money received into the account, credit is money paid out. Balance is Dr when the account holds money. It reads the same records as Cash & Bank, so the two always agree. A store ledger counts only that store's entries; the accounts' opening balances belong to the company and are not included."
        actions={<>
          <Button variant="outline" className="gap-2" onClick={exportXlsx} disabled={book.count === 0}><Download className="h-4 w-4" />Export</Button>
          <Button className="gap-2" onClick={print}><Printer className="h-4 w-4" />Print ledger</Button>
        </>} />

      <div className="flex shrink-0 flex-nowrap items-center gap-3">
        <div className="w-72 shrink-0"><Select className="h-[38px]" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={options} /></div>
        {liveStores.length > 1
          ? <div className="w-52 shrink-0"><Select className="h-[38px]" value={storeId} onChange={(e) => setStorePick(e.target.value)} options={storeOptions} placeholder={storeOptions[0].label} /></div>
          : liveStores.length === 1 && <span title="Store" className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[#4361EE]/30 bg-[#EEF1FD] px-3 text-[13px] font-semibold text-[#3347B8]"><Store className="h-3.5 w-3.5" />{liveStores[0].name}</span>}
        <div className="min-w-0">{dateF.strip}</div>
      </div>

      <div className="grid shrink-0 grid-cols-2 divide-x-2 divide-zinc-300 border-2 border-zinc-300 bg-card text-center lg:grid-cols-4">
        {[
          { l: "Opening balance", n: <Bal v={book.opening} /> },
          { l: "Total debit (received)", n: <span className="whitespace-nowrap font-bold tabular-nums text-emerald-700">{ledgerAmount(book.debit)}</span> },
          { l: "Total credit (paid)", n: <span className="whitespace-nowrap font-bold tabular-nums text-rose-600">{ledgerAmount(book.credit)}</span> },
          { l: "Closing balance", n: <Bal v={book.closing} bold /> },
        ].map((c) => <div key={c.l} className="px-2 py-2"><p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{c.l}</p><p className="mt-0.5 text-[15px]">{c.n}</p></div>)}
      </div>

      <div className="rox-lock-grow flex flex-col border-2 border-zinc-300 bg-card shadow-card">
        <div className="rox-grid-scroll min-h-0 flex-1 overflow-auto">
          <table className="w-full table-fixed text-[13.5px]" style={{ minWidth: showAccount ? 1180 : 1060 }}>
            <colgroup>
              <col style={{ width: "8%" }} /><col style={{ width: showAccount ? "19%" : "30%" }} /><col style={{ width: "10%" }} /><col style={{ width: "9%" }} />
              {showAccount && <col style={{ width: "11%" }} />}<col style={{ width: "6%" }} /><col style={{ width: "12%" }} /><col style={{ width: "12%" }} /><col style={{ width: "13%" }} />
            </colgroup>
            <RoxTableHead top={0}>
              <RoxHeadRow>
                <th className={cn(th, "pl-4 text-left")}>Date</th><th className={cn(th, "text-left")}>Particulars</th><th className={cn(th, "text-center")}>Voucher</th><th className={cn(th, "text-center")}>Vch no.</th>
                {showAccount && <th className={cn(th, "text-left")}>Account</th>}<th className={cn(th, "text-center")}>Mode</th>
                <th className={cn(th, "text-center")}>Debit (₹)</th><th className={cn(th, "text-center")}>Credit (₹)</th><th className={cn(th, "text-center")}>Balance</th>
              </RoxHeadRow>
            </RoxTableHead>
            <tbody>
              <tr className="border-t border-zinc-500 bg-muted/50 font-semibold">
                <td colSpan={cols - 1} className={cn(td, "pl-4 text-left")}>Opening balance b/f <span className="ml-2 text-[12px] font-normal text-muted-foreground">{periodLabel(from, to)}</span></td>
                <td className={cn(td, "text-center")}><Bal v={book.opening} /></td>
              </tr>
              {book.days.map((d) => (
                <Fragment key={d.date}>
                  <tr className="border-t border-zinc-500 bg-[#EEF1FD]">
                    <td colSpan={cols} className="px-4 py-2.5 text-[12.5px] font-bold text-[#3347B8]">{longDate(d.date)} <span className="ml-2 font-medium text-muted-foreground">{d.rows.length} {d.rows.length === 1 ? "entry" : "entries"}</span></td>
                  </tr>
                  {d.rows.map((r) => (
                    <tr key={r.key} className="border-t border-zinc-300 hover:bg-muted/30">
                      <td className={cn(td, "whitespace-nowrap pl-4 text-left text-muted-foreground")}>{new Date(`${r.date}T12:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</td>
                      <td className={cn(td, "min-w-0 text-left")}>
                        <p className="truncate font-semibold" title={particulars(r)}>{particulars(r)}</p>
                        <p className="truncate text-[11.5px] text-muted-foreground" title={`${r.type}${showStoreCol && r.store ? ` · ${r.store}` : ""}${r.remarks ? ` · ${r.remarks}` : ""}`}>{r.type}{showStoreCol && r.store ? <span className="font-semibold text-[#3347B8]"> · {r.store}</span> : null}{r.remarks ? <span className="text-amber-700"> · {r.remarks}</span> : null}</p>
                      </td>
                      <td className={cn(td, "text-center")}><span className={cn("inline-flex h-6 min-w-[68px] items-center justify-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", VOUCHER_TONE[r.voucher])}>{r.voucher}</span></td>
                      <td className={cn(td, "truncate text-center font-semibold")} title={r.txnNo}>
                        {r.entry?.refType === "invoice" && r.entry.refId ? <Link href={`/invoice/${r.entry.refId}`} className="text-[#4361EE] hover:underline">{r.txnNo}</Link>
                          : r.entry?.refType === "expense" && r.entry.refId ? <Link href={`/expenses/${r.entry.refId}`} className="text-[#4361EE] hover:underline">{r.txnNo}</Link>
                          : r.entry?.refType === "employee" && r.entry.refId ? <Link href={`/employees/ledger/${r.entry.refId}`} className="text-[#4361EE] hover:underline">{r.txnNo}</Link> : r.txnNo}
                      </td>
                      {showAccount && <td className={cn(td, "truncate text-left")} title={r.account}>{r.account}</td>}
                      <td className={cn(td, "truncate text-center text-muted-foreground")}>{r.mode || "—"}</td>
                      <td className={cn(td, "text-center")}><Amt v={r.debit} tone="dr" /></td>
                      <td className={cn(td, "text-center")}><Amt v={r.credit} tone="cr" /></td>
                      <td className={cn(td, "text-center")}><Bal v={r.balance} /></td>
                    </tr>
                  ))}
                  <tr className="border-t border-zinc-500 bg-muted/40">
                    <td colSpan={cols - 3} className={cn(td, "text-right text-[12.5px] font-bold")}>Day total · closing balance</td>
                    <td className={cn(td, "text-center")}><Amt v={d.debit} tone="dr" /></td><td className={cn(td, "text-center")}><Amt v={d.credit} tone="cr" /></td>
                    <td className={cn(td, "text-center")}><Bal v={d.closing} /></td>
                  </tr>
                </Fragment>
              ))}
              {book.days.length === 0 && (
                <tr className="border-t border-zinc-500"><td colSpan={cols} className="px-4 py-16 text-center">
                  <p className="font-display text-base font-bold">{ready ? "No transactions in this period" : "Loading…"}</p>
                  <p className="mt-1 text-[13px] text-muted-foreground">Payments, expenses, transfers and supplier payments appear here as they happen. Pick a longer period to see more.</p>
                </td></tr>
              )}
              <tr className="border-t-2 border-zinc-700 bg-[#E3E8FB] font-bold">
                <td colSpan={cols - 3} className={cn(td, "text-right")}>Total for the period</td>
                <td className={cn(td, "text-center")}><Amt v={book.debit} tone="dr" /></td><td className={cn(td, "text-center")}><Amt v={book.credit} tone="cr" /></td><td className={td} />
              </tr>
              <tr className="border-t border-zinc-700 bg-muted/50 font-bold">
                <td colSpan={cols - 1} className={cn(td, "pl-4 text-left")}>Closing balance c/f</td><td className={cn(td, "text-center")}><Bal v={book.closing} bold /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <p className="rox-lock-footer shrink-0 px-1 text-[12.5px] text-muted-foreground">{book.count} {book.count === 1 ? "entry" : "entries"} over {book.days.length} {book.days.length === 1 ? "day" : "days"} · {accountLabel}</p>
      {dateF.picker}
    </div>
  );
}
