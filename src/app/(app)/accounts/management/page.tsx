"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts & Finance → Account Management (Chart of Accounts).
   One list of every account head, with the live figure behind it. Nothing is typed in here: each head is derived
   from the module that owns the records (invoices, expenses, Cash & Bank, Payables, Payroll), and each row links to it.
   The one thing created here is an Expense head (an Expense category), which the Create Expense form then offers.
   Rules live in lib/chart-of-accounts.ts.
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Banknote, Download, FolderTree, Landmark, Plus, Scale, Trash2, TrendingDown, TrendingUp, Users } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { AddHeadForm } from "@/components/accounts/add-head-form";
import { ToneChip } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toaster";
import { CAP, allow } from "@/lib/capabilities";
import { downloadXLSX } from "@/lib/csv-utils";
import { useCashBank } from "@/lib/cash-bank-context";
import { useEmployeeLedger } from "@/lib/employee-ledger";
import { usePayables } from "@/lib/payables-context";
import { usePermissions } from "@/lib/permissions-context";
import { useStore } from "@/lib/store";
import { removeCategory, useExpenseCategories, useExpenses } from "@/lib/expense-store";
import { isLedgerInvoice } from "@/lib/party-ledger";
import { HEAD_TYPES, HEAD_TYPE_LABEL, buildChart, chartTotals, removeBlocker, type AccountHead, type HeadType } from "@/lib/chart-of-accounts";
import { cn, formatINR } from "@/lib/utils";

const TONE: Record<HeadType, "success" | "danger" | "info" | "warning" | "violet"> = { income: "success", expense: "danger", asset: "info", liability: "warning", equity: "violet" };

export default function AccountManagementPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const { invoices } = useStore();
  const expenses = useExpenses();
  const categories = useExpenseCategories();
  const cb = useCashBank();
  const pay = usePayables();
  const emp = useEmployeeLedger();
  const dateF = useInvDateFilter("thismonth");

  const [type, setType] = useState<"all" | HeadType>("all");
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<AccountHead | null>(null);

  const canView = allow(can, CAP.cashBank.view);
  const canAdd = allow(can, CAP.expense.create);
  const canDelete = allow(can, CAP.expense.delete);

  const heads = useMemo(() => buildChart({
    invoices: invoices.filter(isLedgerInvoice),
    expenses, categories,
    accounts: cb.accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, active: a.active, isCashInHand: a.isCashInHand, balance: cb.balanceOf(a.id) })).filter((a) => a.active),
    unlinked: cb.unlinked, entries: cb.entries,
    bills: pay.bills, allocations: pay.allocations,
    employeeEntries: emp.entries,
    inPeriod: dateF.matches,
  }), [invoices, expenses, categories, cb, pay.bills, pay.allocations, emp.entries, dateF.matches]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = chartTotals(heads);
  const q = query.trim().toLowerCase();
  const rows = heads.filter((h) => (type === "all" || h.type === type) && (!q || `${h.code} ${h.name} ${h.description} ${h.source}`.toLowerCase().includes(q)));
  const countOf = (t: HeadType) => heads.filter((h) => h.type === t).length;

  async function confirmRemove() {
    const h = removing; if (!h?.categoryId) return;
    try { await removeCategory(h.categoryId); toast.success(`${h.name} removed`); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not remove it"); }
    setRemoving(null);
  }
  async function exportXlsx() {
    await downloadXLSX("Chart-of-Accounts", ["Code", "Account head", "Type", "Description", "Source", "Records", "Basis", "Amount"],
      rows.map((h) => [h.code, h.name, HEAD_TYPE_LABEL[h.type], h.description, h.source, h.count, h.basis === "period" ? `Period: ${dateF.preset}` : "Balance today", h.amount]), "Chart of Accounts");
  }

  if (!canView) return <NoPermission title="Account Management" subtitle="Ask an administrator for the View Financial Reports permission." />;

  const cols: InvColumn<AccountHead>[] = [
    { key: "c", pct: 7, header: "Code", align: "center", render: (h) => <span className="font-mono text-[12.5px] font-semibold text-muted-foreground">{h.code}</span> },
    { key: "n", pct: 30, header: "Account head", align: "left", render: (h) => (
      <div className="min-w-0">
        <p className="truncate font-semibold" title={h.name}>{h.name}</p>
        <p className="truncate text-[11.5px] text-muted-foreground" title={h.description}>{h.description}</p>
      </div>) },
    { key: "t", pct: 11, header: "Type", align: "center", render: (h) => <ToneChip tone={TONE[h.type]} label={HEAD_TYPE_LABEL[h.type]} /> },
    { key: "s", pct: 14, header: "Source", align: "center", render: (h) => (
      <Link href={h.href} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 font-semibold text-[#4361EE] hover:underline">{h.source}<ArrowUpRight className="h-3.5 w-3.5" /></Link>) },
    { key: "r", pct: 9, header: "Records", align: "center", render: (h) => <span className="tabular-nums text-muted-foreground">{h.count || "—"}</span> },
    { key: "a", pct: 18, header: "Amount", align: "center", render: (h) => (
      <div className="leading-tight">
        <p className={cn("whitespace-nowrap font-bold tabular-nums", (h.amount < 0 || h.warn) && "text-rose-600")}>{formatINR(h.amount)}</p>
        <p className="text-[11px] text-muted-foreground">{h.basis === "period" ? "In period" : "Balance today"}</p>
      </div>) },
    { key: "x", pct: 11, header: "Action", align: "center", render: (h) => {
      if (!h.categoryId) return <Link href={h.href} onClick={(e) => e.stopPropagation()} className="text-[12.5px] font-semibold text-[#4361EE] hover:underline">Open</Link>;
      const block = removeBlocker(h, expenses);
      return (
        <div className="flex items-center justify-center gap-3">
          <Link href={h.href} onClick={(e) => e.stopPropagation()} className="text-[12.5px] font-semibold text-[#4361EE] hover:underline">Open</Link>
          {canDelete && (
            <button type="button" title={block || "Remove this head"} aria-label={`Remove ${h.name}`}
              onClick={(e) => { e.stopPropagation(); if (block) toast.error(block); else setRemoving(h); }}
              className={cn("grid h-8 w-8 place-items-center rounded-lg transition", block ? "text-zinc-300" : "text-rose-600 hover:bg-rose-50")}>
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      );
    } },
  ];

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={FolderTree} title="Account Management" subtitle="Every account head in one list, with the live figure behind it"
        hint="This is your chart of accounts. Income and expense heads show the chosen period. Asset, liability and equity heads show today's balance. Figures come straight from invoices, expenses, Cash & Bank, Payables and Payroll, so they always match those pages. Add an expense head here and it appears in the Create Expense form."
        actions={<>
          <Button variant="outline" className="gap-2" onClick={exportXlsx} disabled={rows.length === 0}><Download className="h-4 w-4" />Export</Button>
          {canAdd && <Button className="gap-2" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Add expense head</Button>}
        </>} />

      <div className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <InvKpi compact label="Income" value={formatINR(totals.income)} hint="This period" icon={TrendingUp} tone="emerald" href="/invoice" />
        <InvKpi compact label="Expenses" value={formatINR(totals.expense)} hint="This period" icon={TrendingDown} tone="rose" href="/expenses" />
        <InvKpi compact label={totals.net >= 0 ? "Profit" : "Loss"} value={formatINR(Math.abs(totals.net))} hint="Income − expenses" icon={Scale} tone={totals.net >= 0 ? "brand" : "amber"} hintTone={totals.net < 0 ? "danger" : "success"} />
        <InvKpi compact label="Cash & bank" value={formatINR(totals.cashAndBank)} hint="All accounts, today" icon={Landmark} tone="sky" href="/accounts/cash-bank" />
        <InvKpi compact label="Customers owe" value={formatINR(totals.receivable)} hint="Receivables, today" icon={Banknote} tone="amber" href="/accounts/receivables" />
        <InvKpi compact label="You owe suppliers" value={formatINR(totals.payable)} hint="Payables, today" icon={Users} tone="violet" href="/accounts/payables" />
      </div>

      {/* One row: date strip, type strip and search sit side by side. The date strip is the part that scrolls when space runs out. */}
      <div className="flex shrink-0 flex-nowrap items-center gap-2">
        <div className="min-w-0 shrink">{dateF.strip}</div>
        <StatusTabs className="shrink-0" value={type} onChange={setType} options={[
          { value: "all", label: `All (${heads.length})` },
          ...HEAD_TYPES.map((t) => ({ value: t, label: `${HEAD_TYPE_LABEL[t]} (${countOf(t)})` })),
        ]} />
        <div className="min-w-0 flex-1" />
        <TableSearch value={query} onChange={setQuery} className="w-64 shrink-0" placeholder="Search…" animatedPrefix="Search by " animatedWords={["code", "account head", "source"]} />
      </div>

      <InvTable fill minWidth={900} columns={cols} rows={rows} rowKey={(h) => h.code} itemLabel="account head" resetKey={`${type}${q}${dateF.key}`}
        onRowClick={(h) => { router.push(h.href); }}
        emptyTitle="No account heads match" emptyHint="Clear the search or pick another type." />

      <AddHeadForm open={addOpen} onClose={() => setAddOpen(false)} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={confirmRemove} title={`Remove ${removing?.name ?? "this head"}?`}
        description="No expenses use it. Past reports are not affected." confirmLabel="Remove" />
      {dateF.picker}
    </div>
  );
}
