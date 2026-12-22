"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Reporting · Report categories
   Curated, decision-oriented reports across every business area. Trends,
   leaderboards and breakdowns — all computed from the filtered dataset.
   ────────────────────────────────────────────────────────────────────────── */

import { useMemo, useState } from "react";
import {
  IndianRupee, Ticket, Users, Package, FileText, Receipt, UsersRound, Landmark, Footprints,
} from "lucide-react";
import { cn, formatINR } from "@/lib/utils";
import { Panel, DataTable, DownloadBtn, type Column } from "./report-ui";
import { BarChartView, LineChartView, AreaChartView, PieChartView, Leaderboard } from "./report-charts";
import { seriesByTime, groupBy } from "@/lib/reports/aggregations";
import { autoGranularity, inRange } from "@/lib/reports/date-ranges";
import { exportSingleCSV, exportSingleXLSX } from "@/lib/reports/export";
import { STATUS_LABEL, INVOICE_STATUS_LABEL } from "@/lib/mock-data";
import type { ReportDataset, DateRange, SeriesPoint } from "@/lib/reports/types";
import { useStore } from "@/lib/store";
import { useStoreContext } from "@/lib/store-context";
import {
  buildWalkInVisits, summarizeVisits, visitsBilled, hourLabel, WALKIN_OUTCOME_LABEL,
} from "@/lib/walkin-insights";
import { WALKIN_STATUS_LABEL } from "@/lib/mock-data";

type CategoryId = "revenue" | "tickets" | "walkins" | "customers" | "inventory" | "invoices" | "expenses" | "employees" | "financial";

const CATEGORIES: { id: CategoryId; label: string; icon: any }[] = [
  { id: "revenue", label: "Revenue", icon: IndianRupee },
  { id: "tickets", label: "Tickets", icon: Ticket },
  { id: "walkins", label: "Walk-Ins", icon: Footprints },
  { id: "invoices", label: "Invoices", icon: FileText },
  { id: "customers", label: "Customers", icon: Users },
  { id: "inventory", label: "Inventory", icon: Package },
  { id: "expenses", label: "Expenses", icon: Receipt },
  { id: "employees", label: "Employees", icon: UsersRound },
  { id: "financial", label: "Financial", icon: Landmark },
];

const LIVE = (s: string) => s !== "cancelled" && s !== "draft";

export function ReportCategories({ data, range }: { data: ReportDataset; range: DateRange }) {
  const [active, setActive] = useState<CategoryId>("revenue");

  return (
    <div className="grid gap-5 lg:grid-cols-[248px_1fr]">
      {/* Category nav — spacious, stays pinned in view while the report panel scrolls.
          Fixed to the available viewport height (not just its own content) so the
          panel background reaches the bottom of the page instead of stopping short,
          and scrolls independently if the category list ever grows taller than that. */}
      <div className="lg:sticky lg:top-20 lg:h-[calc(100vh-6rem)]">
        <div className="flex gap-1.5 overflow-x-auto rounded-2xl border border-border bg-card p-3 shadow-card lg:h-full lg:flex-col lg:gap-2.5 lg:overflow-y-auto lg:overflow-x-visible">
          {CATEGORIES.map((c) => {
            const Icon = c.icon;
            const on = active === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setActive(c.id)}
                className="inline-flex shrink-0 items-center lg:w-full lg:flex-1"
              >
                <span
                  className={cn(
                    "inline-flex w-full shrink-0 items-center gap-3.5 rounded-xl px-4 py-3 text-[15px] font-semibold transition-all duration-200",
                    on
                      ? "bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"
                      : "text-zinc-600 hover:bg-muted hover:text-foreground"
                  )}
                >
                  <Icon className={cn("h-5 w-5 shrink-0", on ? "text-white" : "text-muted-foreground")} />
                  {c.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-w-0">
        {active === "revenue" && <RevenueReports data={data} range={range} />}
        {active === "tickets" && <TicketReports data={data} range={range} />}
        {active === "walkins" && <WalkInReports data={data} range={range} />}
        {active === "invoices" && <InvoiceReports data={data} range={range} />}
        {active === "customers" && <CustomerReports data={data} range={range} />}
        {active === "inventory" && <InventoryReports data={data} />}
        {active === "expenses" && <ExpenseReports data={data} range={range} />}
        {active === "employees" && <EmployeeReports data={data} />}
        {active === "financial" && <FinancialReports data={data} range={range} />}
      </div>
    </div>
  );
}

/* ─── shared helpers ────────────────────────────────────────────────────── */

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-4 xl:grid-cols-2">{children}</div>;
}

/** Build Excel + CSV export handlers for a chart series, so every panel's
 *  DownloadBtn can offer both formats from one call. */
function seriesExport(name: string, dimLabel: string, valLabel: string, series: SeriesPoint[], currency: boolean) {
  const columns = [dimLabel, valLabel];
  const rows = series.map((s) => [s.label, currency ? Math.round(s.value) : s.value] as (string | number)[]);
  return {
    onExcel: () => exportSingleXLSX(name, columns, rows),
    onCsv: () => exportSingleCSV(name, columns, rows),
  };
}

/* ─── Revenue ───────────────────────────────────────────────────────────── */

function RevenueReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const live = useMemo(() => data.invoices.filter((i) => LIVE(i.status)), [data.invoices]);

  const trend = useMemo(() => seriesByTime(live, (i) => i.createdAt, (i) => i.total || 0, g), [live, g]);
  const byEmployee = useMemo(() => groupBy(live, (i) => i.employee || "Unassigned", (i) => i.total || 0).slice(0, 10), [live]);
  const byMode = useMemo(() => groupBy(live, (i) => i.paymentMode || "Unknown", (i) => i.total || 0), [live]);
  const byType = useMemo(() => groupBy(live, (i) => (i.invoiceType === "business" ? "Business" : "Retail"), (i) => i.total || 0), [live]);
  const byDevice = useMemo(() => groupBy(data.tickets, (t) => t.device || "Other", (t) => t.amount || 0).slice(0, 10), [data.tickets]);
  const byCustomer = useMemo(() => groupBy(live, (i) => i.customer || "Walk-in", (i) => i.total || 0).slice(0, 15), [live]);

  return (
    <div className="space-y-4">
      <Panel title="Revenue Trend" subtitle={`Billed revenue over ${range.label.toLowerCase()}`} actions={<DownloadBtn {...seriesExport("revenue-trend", "Period", "Revenue", trend, true)} />}>
        <AreaChartView data={trend} currency />
      </Panel>
      <Grid>
        <Panel title="Revenue by Employee" actions={<DownloadBtn {...seriesExport("revenue-by-employee", "Employee", "Revenue", byEmployee, true)} />}>
          <Leaderboard data={byEmployee} currency />
        </Panel>
        <Panel title="Revenue by Payment Mode">
          <PieChartView data={byMode} currency />
        </Panel>
        <Panel title="Revenue by Invoice Type">
          <BarChartView data={byType} currency height={220} />
        </Panel>
        <Panel title="Revenue by Device Category" actions={<DownloadBtn {...seriesExport("revenue-by-device", "Device", "Revenue", byDevice, true)} />}>
          <BarChartView data={byDevice} currency height={220} />
        </Panel>
      </Grid>
      <Panel title="Top Customers by Revenue" actions={<DownloadBtn {...seriesExport("revenue-by-customer", "Customer", "Revenue", byCustomer, true)} />}>
        <DataTable
          columns={[{ key: "c", label: "Customer" }, { key: "v", label: "Revenue", format: "currency" }] as Column[]}
          rows={byCustomer.map((s) => [s.label, s.value])}
        />
      </Panel>
    </div>
  );
}

/* ─── Tickets ───────────────────────────────────────────────────────────── */

function TicketReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const t = data.tickets;

  const trend = useMemo(() => seriesByTime(t, (x) => x.createdAt, () => 1, g), [t, g]);
  const byStatus = useMemo(
    () => groupBy(t, (x) => STATUS_LABEL[x.status] ?? x.status, () => 1, "count"),
    [t]
  );
  const byTech = useMemo(() => groupBy(t.filter((x) => x.technician), (x) => x.technician, () => 1, "count").slice(0, 10), [t]);
  const byPriority = useMemo(() => groupBy(t, (x) => x.priority, () => 1, "count"), [t]);
  const timeByTech = useMemo(() => {
    const withTime = t.filter((x) => (x.resolutionMinutes ?? 0) > 0 && x.technician);
    return groupBy(withTime, (x) => x.technician, (x) => x.resolutionMinutes || 0, "avg").slice(0, 10);
  }, [t]);

  return (
    <div className="space-y-4">
      <Panel title="Ticket Creation Trend" subtitle="New tickets over time">
        <LineChartView data={trend} />
      </Panel>
      <Grid>
        <Panel title="Tickets by Status">
          <BarChartView data={byStatus} height={220} />
        </Panel>
        <Panel title="Tickets by Priority">
          <PieChartView data={byPriority} height={220} />
        </Panel>
        <Panel title="Technician Leaderboard" subtitle="Tickets handled">
          <Leaderboard data={byTech} />
        </Panel>
        <Panel title="Avg Repair Time by Technician" subtitle="Minutes (lower is better)">
          <DataTable
            columns={[{ key: "t", label: "Technician" }, { key: "m", label: "Avg Minutes", numeric: true }] as Column[]}
            rows={timeByTech.map((s) => [s.label, Math.round(s.value)])}
          />
        </Panel>
      </Grid>
    </div>
  );
}

/* ─── Invoices ──────────────────────────────────────────────────────────── */

function InvoiceReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const inv = data.invoices;
  const live = useMemo(() => inv.filter((i) => LIVE(i.status)), [inv]);

  const collectionTrend = useMemo(() => seriesByTime(live, (i) => i.createdAt, (i) => i.paidAmount || 0, g), [live, g]);
  const gstTrend = useMemo(() => seriesByTime(live, (i) => i.createdAt, (i) => i.tax || 0, g), [live, g]);
  const byStatus = useMemo(() => groupBy(inv, (i) => INVOICE_STATUS_LABEL[i.status] ?? i.status, (i) => i.total || 0), [inv]);

  const paid = live.filter((i) => i.status === "paid").reduce((s, i) => s + (i.total || 0), 0);
  const partial = live.filter((i) => i.status === "partial").reduce((s, i) => s + (i.total || 0), 0);
  const now = Date.now();
  const overdue = inv.filter((i) => LIVE(i.status) && i.status !== "paid" && i.dueDate && new Date(i.dueDate).getTime() < now)
    .reduce((s, i) => s + Math.max(0, (i.total || 0) - (i.paidAmount || 0)), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <MiniStat label="Paid" value={formatINR(paid)} tone="emerald" />
        <MiniStat label="Partial" value={formatINR(partial)} tone="amber" />
        <MiniStat label="Overdue" value={formatINR(overdue)} tone="rose" />
      </div>
      <Grid>
        <Panel title="Collection Trend" subtitle="Amount collected over time">
          <AreaChartView data={collectionTrend} currency />
        </Panel>
        <Panel title="GST Trend" subtitle="Tax collected over time">
          <LineChartView data={gstTrend} currency />
        </Panel>
        <Panel title="Billed by Payment Status">
          <PieChartView data={byStatus} currency height={240} />
        </Panel>
        <Panel title="Invoices by Type">
          <BarChartView data={groupBy(live, (i) => (i.invoiceType === "business" ? "Business" : "Retail"), () => 1, "count")} height={240} />
        </Panel>
      </Grid>
    </div>
  );
}

/* ─── Customers ─────────────────────────────────────────────────────────── */

function CustomerReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const newInRange = useMemo(() => data.customers.filter((c) => inRange(c.createdAt, range)), [data.customers, range]);
  const growth = useMemo(() => seriesByTime(newInRange, (c) => c.createdAt, () => 1, g), [newInRange, g]);
  const topByValue = useMemo(
    () => groupBy(data.customers, (c) => c.fullName || c.mobile || "—", (c) => c.lifetimeValue || 0).slice(0, 12),
    [data.customers]
  );
  const byCity = useMemo(
    () => groupBy(data.customers.filter((c) => c.city), (c) => c.city, () => 1, "count").slice(0, 10),
    [data.customers]
  );

  return (
    <div className="space-y-4">
      <Panel title="Customer Growth" subtitle="New customers acquired over time">
        <AreaChartView data={growth} />
      </Panel>
      <Grid>
        <Panel title="Highest-Value Customers" subtitle="By lifetime value" actions={<DownloadBtn {...seriesExport("top-customers", "Customer", "Lifetime Value", topByValue, true)} />}>
          <Leaderboard data={topByValue} currency />
        </Panel>
        <Panel title="Customers by Location">
          <BarChartView data={byCity} height={240} />
        </Panel>
      </Grid>
    </div>
  );
}

/* ─── Inventory ─────────────────────────────────────────────────────────── */

function InventoryReports({ data }: { data: ReportDataset }) {
  const inv = data.inventory;
  const stockByCategory = useMemo(
    () => groupBy(inv, (i) => i.category || "Uncategorised", (i) => (i.currentStock || 0) * (i.regularBuyingPrice || 0)).slice(0, 10),
    [inv]
  );
  const fastMoving = useMemo(
    () => inv.filter((i) => (i.soldUnits || 0) > 0).sort((a, b) => (b.soldUnits || 0) - (a.soldUnits || 0)).slice(0, 12),
    [inv]
  );
  const deadStock = useMemo(
    () => inv.filter((i) => (i.soldUnits || 0) === 0 && (i.currentStock || 0) > 0).slice(0, 20),
    [inv]
  );
  const lowStock = useMemo(
    () => inv.filter((i) => (i.minStock || 0) > 0 && (i.currentStock || 0) <= (i.minStock || 0)),
    [inv]
  );

  return (
    <div className="space-y-4">
      <Grid>
        <Panel title="Stock Value by Category">
          <BarChartView data={stockByCategory} currency height={240} />
        </Panel>
        <Panel title="Fast-Moving Parts" subtitle="By units sold">
          <Leaderboard data={fastMoving.map((i) => ({ key: i.id, label: i.name, value: i.soldUnits || 0 }))} />
        </Panel>
      </Grid>
      <Grid>
        <Panel title="Low Stock — Reorder Needed" subtitle={`${lowStock.length} item(s) at or below minimum`}>
          <DataTable
            columns={[{ key: "n", label: "Item" }, { key: "s", label: "Stock", numeric: true }, { key: "m", label: "Min", numeric: true }] as Column[]}
            rows={lowStock.map((i) => [i.name, i.currentStock, i.minStock])}
            emptyLabel="All items above reorder level."
          />
        </Panel>
        <Panel title="Dead Stock" subtitle="In stock, never sold">
          <DataTable
            columns={[{ key: "n", label: "Item" }, { key: "s", label: "Stock", numeric: true }, { key: "v", label: "Tied-up Value", format: "currency" }] as Column[]}
            rows={deadStock.map((i) => [i.name, i.currentStock, (i.currentStock || 0) * (i.regularBuyingPrice || 0)])}
            emptyLabel="No dead stock."
          />
        </Panel>
      </Grid>
    </div>
  );
}

/* ─── Expenses ──────────────────────────────────────────────────────────── */

function ExpenseReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const exp = data.expenses;
  const byCategory = useMemo(() => groupBy(exp, (e) => e.category || "Uncategorised", (e) => e.amount || 0), [exp]);
  const trend = useMemo(() => seriesByTime(exp, (e) => e.date, (e) => e.amount || 0, g), [exp, g]);
  const byMode = useMemo(() => groupBy(exp, (e) => e.paymentMode || "—", (e) => e.amount || 0), [exp]);

  const totalExp = exp.reduce((s, e) => s + (e.amount || 0), 0);
  const totalRev = data.invoices.filter((i) => LIVE(i.status)).reduce((s, i) => s + (i.paidAmount || 0), 0);
  const expVsRev: SeriesPoint[] = [
    { key: "rev", label: "Revenue (collected)", value: totalRev },
    { key: "exp", label: "Expenses", value: totalExp },
  ];

  return (
    <div className="space-y-4">
      <Panel title="Expense Trend" subtitle="Spending over time">
        <LineChartView data={trend} currency />
      </Panel>
      <Grid>
        <Panel title="Expenses by Category" actions={<DownloadBtn {...seriesExport("expense-by-category", "Category", "Amount", byCategory, true)} />}>
          <BarChartView data={byCategory} currency height={240} />
        </Panel>
        <Panel title="Expenses by Payment Mode">
          <PieChartView data={byMode} currency height={240} />
        </Panel>
        <Panel title="Revenue vs Expenses" subtitle="Collected revenue against total spend">
          <BarChartView data={expVsRev} currency height={240} />
        </Panel>
        <Panel title="Category Breakdown">
          <DataTable
            columns={[{ key: "c", label: "Category" }, { key: "v", label: "Amount", format: "currency" }] as Column[]}
            rows={byCategory.map((s) => [s.label, s.value])}
          />
        </Panel>
      </Grid>
    </div>
  );
}

/* ─── Employees ─────────────────────────────────────────────────────────── */

function EmployeeReports({ data }: { data: ReportDataset }) {
  const revenueByEmp = useMemo(
    () => groupBy(data.invoices.filter((i) => LIVE(i.status)), (i) => i.employee || "Unassigned", (i) => i.total || 0).slice(0, 12),
    [data.invoices]
  );
  const ticketsByTech = useMemo(
    () => groupBy(data.tickets.filter((t) => t.technician), (t) => t.technician, () => 1, "count").slice(0, 12),
    [data.tickets]
  );
  const invoicesByEmp = useMemo(
    () => groupBy(data.invoices.filter((i) => LIVE(i.status)), (i) => i.employee || "Unassigned", () => 1, "count").slice(0, 12),
    [data.invoices]
  );

  return (
    <div className="space-y-4">
      <Grid>
        <Panel title="Revenue Generated by Employee" actions={<DownloadBtn {...seriesExport("revenue-by-employee", "Employee", "Revenue", revenueByEmp, true)} />}>
          <Leaderboard data={revenueByEmp} currency />
        </Panel>
        <Panel title="Tickets Handled by Technician">
          <Leaderboard data={ticketsByTech} />
        </Panel>
      </Grid>
      <Panel title="Invoices Created by Employee">
        <DataTable
          columns={[{ key: "e", label: "Employee" }, { key: "n", label: "Invoices", numeric: true }] as Column[]}
          rows={invoicesByEmp.map((s) => [s.label, s.value])}
        />
      </Panel>
    </div>
  );
}

/* ─── Financial ─────────────────────────────────────────────────────────── */

function FinancialReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const tx = data.ledgerTx;

  const cashIn = tx.filter((t) => t.direction === "inflow" && t.cashOrBank === "Cash").reduce((s, t) => s + t.amount, 0);
  const bankIn = tx.filter((t) => t.direction === "inflow" && t.cashOrBank === "Bank").reduce((s, t) => s + t.amount, 0);
  const cashOut = tx.filter((t) => t.direction === "outflow" && t.cashOrBank === "Cash").reduce((s, t) => s + t.amount, 0);
  const bankOut = tx.filter((t) => t.direction === "outflow" && t.cashOrBank === "Bank").reduce((s, t) => s + t.amount, 0);

  const flow: SeriesPoint[] = [
    { key: "ci", label: "Cash In", value: cashIn },
    { key: "bi", label: "Bank In", value: bankIn },
    { key: "co", label: "Cash Out", value: cashOut },
    { key: "bo", label: "Bank Out", value: bankOut },
  ];
  const inflowTrend = useMemo(
    () => seriesByTime(tx.filter((t) => t.direction === "inflow"), (t) => t.date, (t) => t.amount, g),
    [tx, g]
  );
  const byCategory = useMemo(() => groupBy(tx, (t) => t.category || t.module, (t) => t.amount), [tx]);
  const byModule = useMemo(() => groupBy(tx, (t) => t.module, (t) => t.amount), [tx]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Cash In" value={formatINR(cashIn)} tone="emerald" />
        <MiniStat label="Bank In" value={formatINR(bankIn)} tone="sky" />
        <MiniStat label="Cash Out" value={formatINR(cashOut)} tone="rose" />
        <MiniStat label="Bank Out" value={formatINR(bankOut)} tone="amber" />
      </div>
      <Grid>
        <Panel title="Inflow Trend" subtitle="Money received over time">
          <AreaChartView data={inflowTrend} currency />
        </Panel>
        <Panel title="Cash vs Bank Movement">
          <BarChartView data={flow} currency height={240} />
        </Panel>
        <Panel title="Transactions by Category">
          <BarChartView data={byCategory} currency height={240} />
        </Panel>
        <Panel title="Transactions by Module">
          <PieChartView data={byModule} currency height={240} />
        </Panel>
      </Grid>
    </div>
  );
}

/* ─── Mini stat ─────────────────────────────────────────────────────────── */

function MiniStat({ label, value, tone }: { label: string; value: string; tone: "emerald" | "amber" | "rose" | "sky" }) {
  const tones = {
    emerald: "text-emerald-600",
    amber: "text-amber-600",
    rose: "text-rose-600",
    sky: "text-sky-600",
  };
  return (
    <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-lg font-bold tabular-nums", tones[tone])}>{value}</p>
    </div>
  );
}

/* ─── Walk-Ins ──────────────────────────────────────────────────────────── */
function WalkInStat({ label, value, sub, tone = "text-foreground" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-xl border-2 border-zinc-200 bg-card p-4 shadow-card">
      <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("mt-1.5 text-[26px] font-extrabold leading-none tabular-nums", tone)}>{value}</p>
      {sub && <p className="mt-1.5 text-[11px] font-medium text-muted-foreground">{sub}</p>}
    </div>
  );
}

function WalkInReports({ data, range }: { data: ReportDataset; range: DateRange }) {
  const g = autoGranularity(range);
  const { invoices } = useStore();
  const { stores, isAllShops } = useStoreContext();
  const multiStore = isAllShops && stores.length > 1;
  // Counter visits = walk-in records + tickets saved with Lead Type "Walk-In"
  // (a ticket converted from a walk-in is the same visit, counted once).
  const walkIns = useMemo(
    () => buildWalkInVisits(data.walkIns, data.tickets, (w) => WALKIN_STATUS_LABEL[w.status] ?? w.status)
      .sort((a, b) => b.at - a.at),
    [data.walkIns, data.tickets],
  );

  const sum = useMemo(() => summarizeVisits(walkIns), [walkIns]);
  const billed = useMemo(() => visitsBilled(walkIns, invoices), [walkIns, invoices]);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const isoOf = (v: { at: number }) => (v.at ? new Date(v.at).toISOString() : undefined);

  const trend = useMemo(() => seriesByTime(walkIns, isoOf, () => 1, g), [walkIns, g]);
  const outcomes = useMemo<SeriesPoint[]>(() => {
    const counts = new Map<string, number>();
    for (const w of walkIns) { const k = WALKIN_OUTCOME_LABEL[w.outcome]; counts.set(k, (counts.get(k) ?? 0) + 1); }
    return [...counts.entries()].map(([label, value]) => ({ key: label, label, value }));
  }, [walkIns]);
  const origin = useMemo<SeriesPoint[]>(() => [
    { key: "direct", label: "Direct (came on their own)", value: sum.direct },
    { key: "lead", label: "Sent by Sales", value: sum.fromLeads },
  ].filter((p) => p.value > 0), [sum]);
  const bySource = useMemo(() => groupBy(walkIns, (w) => w.source || "Not recorded", () => 1, "count").slice(0, 10), [walkIns]);
  const byDevice = useMemo(() => groupBy(walkIns, (w) => w.category || "Not recorded", () => 1, "count").slice(0, 10), [walkIns]);
  const byHandler = useMemo(
    () => groupBy(walkIns.filter((w) => w.salesPersonName), (w) => w.salesPersonName, () => 1, "count").slice(0, 10),
    [walkIns],
  );
  const byStore = useMemo(() => {
    const name = (id?: string | null) => stores.find((s) => s.id === id)?.name || "Unassigned";
    return groupBy(walkIns, (w) => name(w.branchId), () => 1, "count");
  }, [walkIns, stores]);
  const byHour = useMemo<SeriesPoint[]>(() => {
    const counts = new Map<number, number>();
    for (const w of walkIns) {
      const m = /^(\d{1,2}):/.exec(w.time || "");
      const h = m ? Number(m[1]) : NaN;
      if (h >= 0 && h <= 23) counts.set(h, (counts.get(h) ?? 0) + 1);
    }
    if (counts.size === 0) return [];
    const hs = [...counts.keys()];
    const lo = Math.min(...hs), hi = Math.max(...hs);
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((h) => ({ key: String(h), label: hourLabel(h), value: counts.get(h) ?? 0 }));
  }, [walkIns]);
  const byWeekday = useMemo<SeriesPoint[]>(() => {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const counts = new Array(7).fill(0);
    for (const w of walkIns) if (w.at) counts[new Date(w.at).getDay()] += 1;
    return [1, 2, 3, 4, 5, 6, 0].map((d) => ({ key: names[d], label: names[d], value: counts[d] }));
  }, [walkIns]);

  const tableRows = useMemo(() => walkIns.map((w) => [
    w.ref,
    `${w.date}${w.time ? " " + w.time : ""}`,
    w.customer || "—",
    w.device || w.category || "—",
    w.source || "—",
    w.fromLead ? "Sent by Sales" : "Direct",
    w.kind === "ticket" ? "Ticket" : "Walk-In",
    w.statusLabel,
  ] as (string | number)[]), [walkIns]);
  const tableCols: Column[] = [
    { key: "id", label: "Ref" }, { key: "when", label: "Date & time" }, { key: "c", label: "Customer" },
    { key: "d", label: "Device" }, { key: "s", label: "Source" }, { key: "o", label: "Origin" },
    { key: "k", label: "Logged as" }, { key: "st", label: "Status" },
  ];

  if (walkIns.length === 0) {
    return (
      <Panel title="Walk-Ins" subtitle={`No walk-ins recorded in ${range.label.toLowerCase()}`}>
        <p className="py-10 text-center text-[13px] text-muted-foreground">Try a wider date range, or check the store filter.</p>
      </Panel>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <WalkInStat label="Walk-ins" value={String(sum.total)} sub={`${sum.direct} direct · ${sum.fromLeads} sent by Sales${sum.fromTickets ? ` · ${sum.fromTickets} via tickets` : ""}`} tone="text-[#4361EE]" />
        <WalkInStat label="Converted to ticket" value={String(sum.converted)} sub={`${pct(sum.conversionRate)} of walk-ins`} tone="text-emerald-700" />
        <WalkInStat label="Billed from walk-ins" value={formatINR(billed.billed)} sub={`${billed.invoiced} invoice${billed.invoiced === 1 ? "" : "s"} on converted tickets`} tone="text-indigo-800" />
        <WalkInStat label="Follow-ups overdue" value={String(sum.followUpsDue)} sub={`${sum.enquiry} enquiries · ${sum.visitor} visitors only`} tone={sum.followUpsDue > 0 ? "text-rose-600" : "text-foreground"} />
      </div>

      <Panel title="Walk-In Trend" subtitle={`Counter visits over ${range.label.toLowerCase()}: walk-in records plus tickets with Lead Type Walk-In`} actions={<DownloadBtn {...seriesExport("walkin-trend", "Period", "Walk-ins", trend, false)} />}>
        <AreaChartView data={trend} />
      </Panel>

      <Grid>
        <Panel title="Outcome" subtitle="What happened to each walk-in">
          <PieChartView data={outcomes} height={240} />
        </Panel>
        <Panel title="Where they came from" subtitle="Direct = no lead behind it. Sent by Sales = linked to a lead.">
          <PieChartView data={origin} height={240} />
        </Panel>
        <Panel title="Peak hours" subtitle="Hour of day customers arrive. Use it to plan staffing." actions={<DownloadBtn {...seriesExport("walkin-by-hour", "Hour", "Walk-ins", byHour, false)} />}>
          <BarChartView data={byHour} height={240} />
        </Panel>
        <Panel title="Busiest days" subtitle="Walk-ins by day of week">
          <BarChartView data={byWeekday} height={240} />
        </Panel>
        <Panel title="By source" actions={<DownloadBtn {...seriesExport("walkin-by-source", "Source", "Walk-ins", bySource, false)} />}>
          <BarChartView data={bySource} height={240} />
        </Panel>
        <Panel title="By device category" actions={<DownloadBtn {...seriesExport("walkin-by-device", "Category", "Walk-ins", byDevice, false)} />}>
          <BarChartView data={byDevice} height={240} />
        </Panel>
        {multiStore && (
          <Panel title="By store" actions={<DownloadBtn {...seriesExport("walkin-by-store", "Store", "Walk-ins", byStore, false)} />}>
            <Leaderboard data={byStore} />
          </Panel>
        )}
        {byHandler.length > 0 && (
          <Panel title="Handled by" subtitle="Sales person recorded on the walk-in" actions={<DownloadBtn {...seriesExport("walkin-by-handler", "Person", "Walk-ins", byHandler, false)} />}>
            <Leaderboard data={byHandler} />
          </Panel>
        )}
      </Grid>

      <Panel
        title="Walk-In Register"
        subtitle={`${walkIns.length} walk-in${walkIns.length === 1 ? "" : "s"} in ${range.label.toLowerCase()}`}
        actions={<DownloadBtn
          onExcel={() => exportSingleXLSX("walkin-register", tableCols.map((c) => c.label), tableRows)}
          onCsv={() => exportSingleCSV("walkin-register", tableCols.map((c) => c.label), tableRows)}
        />}
      >
        <DataTable columns={tableCols} rows={tableRows} maxHeight={460} />
      </Panel>
    </div>
  );
}
