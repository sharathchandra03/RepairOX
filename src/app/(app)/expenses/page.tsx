"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts → Expenses.  Date · Expense number · Party · Category · Amount, with search, date strip and
   category filter. Create Expense opens a full page (/expenses/new); a row opens the expense (/expenses/[id]).
   The gear opens Quick Expense Settings (numbering, GST default). Money posts to the ledger, Cash & Bank,
   Daily Ledger and Reports from the form (lib/expense-accounting-emitter.ts).
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileSpreadsheet, IndianRupee, Percent, Plus, Receipt, Settings2, Tag, TrendingUp } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { ExpenseSettingsModal } from "@/components/expenses/expense-settings-modal";
import { Button } from "@/components/ui/button";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { Select } from "@/components/ui/input";
import { downloadXLSX } from "@/lib/csv-utils";
import { PAYMENT_MODE_LABELS, useExpenseCategories, useExpenses, type Expense } from "@/lib/expense-store";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { cn, formatINR } from "@/lib/utils";

type StatusTab = "active" | "cancelled" | "all";
const fmtDate = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export default function ExpensesPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const expenses = useExpenses();
  const categories = useExpenseCategories();
  const dateF = useInvDateFilter();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState<StatusTab>("active");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const canView = allow(can, CAP.expense.view);
  const canCreate = allow(can, CAP.expense.create);

  const q = query.trim().toLowerCase();
  const rows = useMemo(
    () => expenses
      .filter((e) => (status === "all" || e.status === status)
        && (category === "all" || e.category === category)
        && dateF.matches(e.date)
        && (!q || [e.expenseId, e.vendor, e.category, e.description, e.originalInvoiceNo, ...e.items.map((i) => i.name)].join(" ").toLowerCase().includes(q)))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [expenses, status, category, dateF.matches, q], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const kpi = useMemo(() => {
    const live = expenses.filter((e) => e.status === "active");
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    const month = live.filter((e) => e.date >= monthStart);
    const view = rows.filter((e) => e.status === "active");
    const byCat = new Map<string, number>();
    for (const e of view) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
    const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      month: month.reduce((n, e) => n + e.amount, 0), monthCount: month.length,
      view: view.reduce((n, e) => n + e.amount, 0), viewCount: view.length,
      gst: view.reduce((n, e) => n + (e.gstEnabled ? e.taxAmount : 0), 0), gstCount: view.filter((e) => e.gstEnabled).length,
      top,
    };
  }, [expenses, rows]);

  const counts = useMemo(() => ({
    active: expenses.filter((e) => e.status === "active").length,
    cancelled: expenses.filter((e) => e.status === "cancelled").length,
  }), [expenses]);

  const columns: InvColumn<Expense>[] = [
    { key: "d", pct: 12, header: "Date", align: "center", render: (e) => <span className="whitespace-nowrap">{fmtDate(e.date)}</span> },
    { key: "n", pct: 17, header: "Expense number", align: "center", render: (e) => (
      <div className="min-w-0">
        <p className="truncate font-bold text-[#4361EE]">{e.expenseId}</p>
        {e.originalInvoiceNo && <p className="truncate text-[11.5px] text-muted-foreground">Bill {e.originalInvoiceNo}</p>}
      </div>
    ) },
    { key: "p", pct: 20, header: "Party name", align: "center", render: (e) => <span className={cn("block truncate", !e.vendor && "text-zinc-300")} title={e.vendor}>{e.vendor || "—"}</span> },
    { key: "c", pct: 19, header: "Category", align: "center", render: (e) => <span className="block truncate" title={e.category}>{e.category}</span> },
    { key: "m", pct: 11, header: "Payment", align: "center", render: (e) => <span className="text-muted-foreground">{PAYMENT_MODE_LABELS[e.paymentMode]}</span> },
    { key: "a", pct: 14, header: "Amount", align: "center", render: (e) => (
      <div>
        <p className={cn("font-bold tabular-nums", e.status === "cancelled" && "text-muted-foreground line-through")}>{formatINR(e.amount)}</p>
        {e.gstEnabled && e.taxAmount > 0 && <p className="text-[11.5px] text-muted-foreground">incl. GST {formatINR(e.taxAmount)}</p>}
      </div>
    ) },
    { key: "s", pct: 7, header: "Status", align: "center", render: (e) => (
      <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", e.status === "cancelled" ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>
        {e.status === "cancelled" ? "Cancelled" : "Active"}
      </span>
    ) },
  ];

  function exportExcel() {
    const head = ["Expense number", "Date", "Party name", "Category", "Items", "Original invoice no.", "Payment mode", "Amount before GST", "GST", "Total", "Status", "Notes"];
    const body = rows.map((e) => [
      e.expenseId, e.date, e.vendor, e.category, e.items.map((i) => i.name).join(", ") || e.description, e.originalInvoiceNo,
      PAYMENT_MODE_LABELS[e.paymentMode], e.amount - e.taxAmount, e.taxAmount, e.amount, e.status === "cancelled" ? "Cancelled" : "Active", e.internalNotes,
    ]);
    void downloadXLSX(`expenses-${new Date().toISOString().slice(0, 10)}`, head, body, "Expenses");
  }

  if (!canView) return <NoPermission title="Expenses" subtitle="Ask an administrator for the View Expenses permission." />;

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader
        icon={Receipt}
        title="Expenses"
        subtitle="Everything your business spends, posted to the ledger and Cash & Bank"
        actions={<>
          <Dropdown width="w-52" trigger={({ toggle }) => (
            <Button variant="outline" className="gap-2" onClick={toggle}><Download className="h-4 w-4" />Reports</Button>
          )}>
            {(close) => (
              <>
                <MenuItem icon={FileSpreadsheet} onClick={() => { exportExcel(); close(); }}>Export to Excel</MenuItem>
                <MenuItem icon={TrendingUp} onClick={() => { router.push("/reports"); close(); }}>Open Reports</MenuItem>
              </>
            )}
          </Dropdown>
          <button type="button" onClick={() => setSettingsOpen(true)} aria-label="Quick expense settings" title="Quick expense settings" className="grid h-10 w-10 place-items-center rounded-xl border border-input bg-card text-muted-foreground transition hover:border-[#4361EE]/40 hover:text-[#4361EE]">
            <Settings2 className="h-5 w-5" />
          </button>
          {canCreate && <Button className="gap-2" onClick={() => router.push("/expenses/new")}><Plus className="h-4 w-4" />Create Expense</Button>}
        </>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InvKpi label="This month" value={formatINR(kpi.month)} icon={IndianRupee} tone="brand" hint={`${kpi.monthCount} expense${kpi.monthCount === 1 ? "" : "s"}`} />
        <InvKpi label="In this view" value={formatINR(kpi.view)} icon={TrendingUp} tone="emerald" hint={`${kpi.viewCount} active expense${kpi.viewCount === 1 ? "" : "s"}`} />
        <InvKpi label="GST paid" value={formatINR(kpi.gst)} icon={Percent} tone="violet" hint={`${kpi.gstCount} bill${kpi.gstCount === 1 ? "" : "s"} with GST`} />
        <InvKpi label="Top category" value={<span className="block max-w-[11ch] truncate text-[1.25rem]" title={kpi.top?.[0]}>{kpi.top?.[0] ?? "—"}</span>} icon={Tag} tone="amber" hint={kpi.top ? formatINR(kpi.top[1]) : "No spending in this view"} />
      </div>

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {dateF.strip}
          <Select
            className="h-[34px] w-[220px]"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            options={[{ label: "All expense categories", value: "all" }, ...categories.map((c) => ({ label: c.label, value: c.label }))]}
          />
          <StatusTabs<StatusTab> value={status} onChange={setStatus} options={[
            { value: "active", label: `Active (${counts.active})` },
            { value: "cancelled", label: `Cancelled (${counts.cancelled})` },
            { value: "all", label: "All" },
          ]} />
        </div>
        <TableSearch
          value={query}
          onChange={setQuery}
          className="w-full sm:w-80"
          placeholder="Search expenses by number, party, category, item or bill number…"
          animatedPrefix="Search by "
          animatedWords={["expense number", "party name", "category", "item", "bill number"]}
        />
      </div>

      <InvTable
        fill
        columns={columns}
        rows={rows}
        rowKey={(e) => e.id}
        onRowClick={(e) => router.push(`/expenses/${e.id}`)}
        itemLabel="expense"
        resetKey={`${query}|${category}|${status}|${dateF.key}`}
        rowTint={(e) => (e.status === "cancelled" ? "bg-rose-50/30" : undefined)}
        emptyTitle={expenses.length === 0 ? "No expenses yet" : "No expenses match the current filter"}
        emptyHint={expenses.length === 0 && canCreate ? "Use Create Expense to record the first one." : "Try another date range or category."}
      />
      {dateF.picker}
      <ExpenseSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
