"use client";
/* The ledger card shared by the Customer, Supplier and Employee ledger pages: period strip, Export, Print and the
   running-balance table (opening b/f, every voucher with its debit / credit / balance, totals, closing c/f).
   It only draws what `runLedger` computed from the party's own records (lib/party-ledger.ts). */
import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { BookOpen, Download, Printer } from "lucide-react";
import { DetailSection, type Accent } from "@/components/common/detail-page";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { Button } from "@/components/ui/button";
import { downloadXLSX } from "@/lib/csv-utils";
import { periodBounds, printLedger, shortDate } from "@/lib/ledger-book";
import { runLedger, sideBalance, ledgerMoney, type LedgerSide, type RawLine } from "@/lib/party-ledger";
import { PARTY_HEADERS, partyPrintHtml, partySheetRows } from "@/lib/party-ledger-print";
import { useStoreSettings } from "@/lib/store-settings";
import { usePermissions } from "@/lib/permissions-context";
import { cn } from "@/lib/utils";

const VOUCHER_TONE: Record<string, string> = {
  Sales: "bg-sky-50 text-sky-700 ring-sky-200", Purchase: "bg-sky-50 text-sky-700 ring-sky-200",
  Receipt: "bg-emerald-50 text-emerald-700 ring-emerald-200", Payment: "bg-rose-50 text-rose-700 ring-rose-200",
  Refund: "bg-amber-50 text-amber-700 ring-amber-200", "Debit note": "bg-violet-50 text-violet-700 ring-violet-200", Journal: "bg-violet-50 text-violet-700 ring-violet-200",
};
const Amt = ({ v }: { v: number }) => v
  ? <span className="whitespace-nowrap font-semibold tabular-nums">{ledgerMoney(v)}</span>
  : <span className="text-muted-foreground">—</span>;

export function PartyLedgerCard({
  raw, side, title = "Ledger", partyName, partyLines = [], accent = "blue", id = "ledger", storeNames, storeLabel, rowAction, emptyHint, debitLabel = "Debit (₹)", creditLabel = "Credit (₹)", children,
}: {
  raw: RawLine[]; side: LedgerSide; title?: string; partyName: string; partyLines?: string[]; accent?: Accent; id?: string;
  /** store id → name: shows the Store under each particulars line. */
  storeNames?: Record<string, string>; storeLabel?: string;
  /** Extra cell at the end of each row (e.g. Void). */
  rowAction?: (line: RawLine) => ReactNode;
  emptyHint?: string; debitLabel?: string; creditLabel?: string;
  /** Extra content above the table (e.g. a banner). */
  children?: ReactNode;
}) {
  const dateF = useInvDateFilter("all");
  const { settings } = useStoreSettings();
  const { currentUser } = usePermissions();
  const bounds = dateF.preset === "all" ? { from: "", to: "" } : periodBounds(dateF.preset, dateF.from, dateF.to);
  const ledger = useMemo(() => runLedger(raw, side, bounds.from, bounds.to), [raw, side, bounds.from, bounds.to]);
  const showStore = !!storeNames && ledger.lines.some((l) => l.storeId && storeNames[l.storeId]) && new Set(raw.map((l) => l.storeId ?? "")).size > 1;
  const cols = 6 + (rowAction ? 1 : 0);
  const th = "whitespace-nowrap px-2.5 py-2.5 align-middle text-[10px] font-semibold uppercase tracking-wider";
  const td = "px-2.5 py-2.5 align-middle";
  const fileName = `${title.replace(/\s+/g, "-")}-${partyName.replace(/[^\w]+/g, "-")}`;

  function print() {
    printLedger(partyPrintHtml(ledger, {
      company: settings.storeName, address: [settings.address, settings.city, settings.state, settings.postCode].filter(Boolean).join(", "),
      contact: [settings.phone || settings.mobile, settings.email].filter(Boolean).join(" · "), title, partyName, partyLines, storeLabel, printedBy: currentUser?.name ?? "",
      period: dateF.preset === "all" ? null : bounds,
    }));
  }
  async function exportXlsx() { await downloadXLSX(fileName, PARTY_HEADERS, partySheetRows(ledger), title); }

  return (
    <DetailSection id={id} icon={BookOpen} title={title} accent={accent} delay={0.06}
      action={<div className="flex items-center gap-2">
        <Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-full" onClick={exportXlsx} disabled={ledger.lines.length === 0}><Download className="h-3.5 w-3.5" />Export</Button>
        <Button size="sm" className="h-8 gap-1.5 rounded-full" onClick={print}><Printer className="h-3.5 w-3.5" />Print</Button>
      </div>}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">{dateF.strip}</div>
        <div className="grid shrink-0 grid-cols-2 divide-x divide-border overflow-hidden rounded-xl border border-border bg-card text-center sm:grid-cols-4">
          {[
            { l: "Opening", n: sideBalance(ledger.opening, side) }, { l: "Debit", n: ledgerMoney(ledger.debit) },
            { l: "Credit", n: ledgerMoney(ledger.credit) }, { l: "Closing", n: sideBalance(ledger.closing, side), bold: true },
          ].map((c) => <div key={c.l} className="px-4 py-1.5"><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{c.l}</p><p className={cn("whitespace-nowrap text-[13px] tabular-nums", c.bold ? "font-extrabold" : "font-bold")}>{c.n}</p></div>)}
        </div>
      </div>
      {children}
      <div className="max-h-[600px] overflow-auto rounded-xl border border-border rox-grid-scroll">
        <table className="w-full min-w-[640px] table-fixed text-[13px]">
          <colgroup>
            <col style={{ width: "13%" }} /><col /><col style={{ width: "15%" }} /><col style={{ width: "14%" }} /><col style={{ width: "14%" }} /><col style={{ width: "17%" }} />
            {rowAction && <col style={{ width: "6%" }} />}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-[#EEF1FD] text-[#4361EE]">
            <tr>
              <th className={cn(th, "text-left")}>Date</th><th className={cn(th, "text-left")}>Particulars</th><th className={cn(th, "text-center")}>Voucher</th>
              <th className={cn(th, "text-right")}>{debitLabel}</th><th className={cn(th, "text-right")}>{creditLabel}</th><th className={cn(th, "text-right")}>Balance</th>
              {rowAction && <th className={th} />}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-border bg-muted/40 font-semibold">
              <td colSpan={cols} className={cn(td, "text-left")}>
                <span className="inline-flex w-full items-center justify-between gap-3"><span>Opening balance b/f</span><span className="tabular-nums">{sideBalance(ledger.opening, side)}</span></span>
              </td>
            </tr>
            {ledger.lines.map((r) => (
              <tr key={r.key} className="border-t border-border hover:bg-muted/30">
                <td className={cn(td, "whitespace-nowrap text-left text-muted-foreground")}>{shortDate(r.date)}</td>
                <td className={cn(td, "min-w-0 text-left")}>
                  <p className="truncate font-semibold" title={r.particulars}>{r.particulars}</p>
                  {(r.narration || r.mode || (showStore && r.storeId && storeNames?.[r.storeId])) && (
                    <p className="truncate text-[11.5px] text-muted-foreground" title={[r.mode, r.narration].filter(Boolean).join(" · ")}>
                      {r.mode && <span className="capitalize">{r.mode.replace(/_/g, " ")}</span>}
                      {showStore && r.storeId && storeNames?.[r.storeId] ? <span className="font-semibold text-[#3347B8]">{r.mode ? " · " : ""}{storeNames[r.storeId]}</span> : null}
                      {r.narration ? <span className="text-amber-700">{r.mode || (showStore && r.storeId) ? " · " : ""}{r.narration}</span> : null}
                    </p>
                  )}
                </td>
                <td className={cn(td, "text-center")}>
                  <span className={cn("inline-flex h-6 min-w-[52px] items-center justify-center whitespace-nowrap rounded-full px-2 text-[10.5px] font-semibold ring-1 ring-inset", VOUCHER_TONE[r.voucher] ?? "bg-muted text-muted-foreground ring-border")}>{r.voucher}</span>
                  <span className="mt-0.5 block truncate text-[11.5px] font-semibold" title={r.no}>{r.href ? <Link href={r.href} className="text-[#4361EE] hover:underline">{r.no}</Link> : r.no}</span>
                </td>
                <td className={cn(td, "text-right")}><Amt v={r.debit} /></td>
                <td className={cn(td, "text-right")}><Amt v={r.credit} /></td>
                <td className={cn(td, "whitespace-nowrap text-right font-bold tabular-nums", r.balance < 0 && "text-rose-600")}>{sideBalance(r.balance, side)}</td>
                {rowAction && <td className={cn(td, "text-center")}>{rowAction(r)}</td>}
              </tr>
            ))}
            {ledger.lines.length === 0 && (
              <tr className="border-t border-border"><td colSpan={cols} className="px-4 py-12 text-center">
                <p className="font-display text-base font-bold">No entries in this period</p>
                <p className="mt-1 text-[13px] text-muted-foreground">{emptyHint ?? "Entries appear here as they are recorded. Pick a longer period to see more."}</p>
              </td></tr>
            )}
            <tr className="border-t-2 border-border bg-[#EEF1FD]/70 font-bold">
              <td colSpan={3} className={cn(td, "text-right")}>Total for the period</td>
              <td className={cn(td, "text-right tabular-nums")}>{ledgerMoney(ledger.debit)}</td><td className={cn(td, "text-right tabular-nums")}>{ledgerMoney(ledger.credit)}</td><td className={td} />{rowAction && <td className={td} />}
            </tr>
            <tr className="border-t border-border bg-muted/50 font-bold">
              <td colSpan={cols} className={td}>
                <span className="inline-flex w-full items-center justify-between gap-3"><span>Closing balance c/f</span><span className="font-extrabold tabular-nums">{sideBalance(ledger.closing, side)}</span></span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {dateF.picker}
    </DetailSection>
  );
}
