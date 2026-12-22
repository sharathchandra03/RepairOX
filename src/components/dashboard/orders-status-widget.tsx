"use client";

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  FileSpreadsheet, FileText, MapPin, MoreHorizontal, Package, Truck,
} from "lucide-react";
import { WalkInIcon } from "@/components/ui/icon-walk-in";
import { InfoHint } from "@/components/ui/info-hint";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { Drawer } from "@/components/ui/drawer";
import { cn, formatINR } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { useStoreSettings } from "@/lib/store-settings";
import { useStoreAssigned } from "@/lib/store-assigned";
import { logActivity } from "@/lib/activity-log";
import { downloadCSV, downloadXLSX, toCSV } from "@/lib/csv-utils";
import type { DashboardDatePreset } from "@/lib/date-filter";
import {
  deriveStoreOrdersStatus,
  type StoreOrderDetail,
  type StoreOrderMetric,
  type StoreOrderStatusRow,
  type StoreOrderType,
} from "@/lib/store-orders-status";

type OrderTypeRow = StoreOrderStatusRow & {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

const TYPE_CONFIG: Record<StoreOrderType, {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  dot: string;
}> = {
  pickup: { label: "Pickup", icon: Truck, dot: "bg-violet-500" },
  onsite: { label: "On-site", icon: MapPin, dot: "bg-sky-500" },
  walkin: { label: "Walk-in", icon: WalkInIcon, dot: "bg-emerald-500" },
};

const METRIC_LABEL: Record<StoreOrderMetric, string> = {
  assigned: "Assigned",
  received: "Received",
  organic: "Organic",
  total: "Total",
};

const METRIC_BUTTON: Record<StoreOrderMetric, string> = {
  assigned: "text-[#4361EE] hover:bg-[#4361EE]/10",
  received: "text-emerald-700 hover:bg-emerald-50",
  organic: "text-amber-700 hover:bg-amber-50",
  total: "text-indigo-800 hover:bg-indigo-50",
};

function detailSource(detail: StoreOrderDetail): string {
  if (detail.source === "assignment") return "Store assignment";
  if (detail.source === "invoice") return "Invoice created";
  return "Ticket created";
}

function OrderTypeDetailDrawer({
  row,
  column,
  open,
  onClose,
}: {
  row: OrderTypeRow | null;
  column: StoreOrderMetric | null;
  open: boolean;
  onClose: () => void;
}) {
  const details = row && column ? row.details[column] : [];
  const Icon = row ? row.icon : Package;
  const title = row && column ? `${row.label} — ${METRIC_LABEL[column]}` : "Orders";
  const subtitle = `${details.length} customer${details.length === 1 ? "" : "s"}`;
  const totalValue = details.reduce((sum, detail) => sum + detail.amount, 0);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={Icon}
      width="max-w-md"
    >
      {row && column && (
        <div className="space-y-4">
          <div className="rounded-xl border-2 border-zinc-200 bg-card p-4 shadow-card">
            <div className="grid grid-cols-2 gap-3">
              <div className="text-center">
                <p className="text-2xl font-bold text-foreground">{details.length}</p>
                <p className="text-[11px] text-muted-foreground">{METRIC_LABEL[column]}</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold text-[#4361EE]">{formatINR(totalValue)}</p>
                <p className="text-[11px] text-muted-foreground">Order value</p>
              </div>
            </div>
          </div>

          {details.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">No customers found.</div>
          ) : (
            <div className="max-h-[390px] space-y-2 overflow-y-auto pr-0.5">
              {details.slice(0, 50).map((detail) => (
                <div
                  key={`${detail.source}:${detail.key}:${detail.operationalReference}`}
                  className="flex items-center gap-3 rounded-xl border border-border p-3 transition hover:bg-muted/30"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-mono text-[11px] font-semibold text-[#3347B8]">
                        {detail.reference || "—"}
                      </span>
                      <span className="text-[10px] font-medium text-muted-foreground">
                        {detailSource(detail)}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-sm font-medium">{detail.customer || "Customer"}</p>
                    <p className="truncate text-xs text-muted-foreground">{detail.device || "Service"}</p>
                    {detail.operationalReference && detail.operationalReference !== detail.reference && (
                      <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                        {detail.operationalReference}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[11px] font-semibold text-foreground">
                      {detail.amount > 0 ? formatINR(detail.amount) : "—"}
                    </p>
                    {detail.at && (
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {new Date(detail.at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                      </p>
                    )}
                  </div>
                </div>
              ))}
              {details.length > 50 && (
                <p className="py-2 text-center text-[11px] text-muted-foreground">+{details.length - 50} more customers</p>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function OrdersStatusWidget({
  className,
  datePreset = "today",
  customRange,
}: {
  className?: string;
  datePreset?: DashboardDatePreset;
  customRange?: { start: Date | null; end: Date | null };
}) {
  const { tickets, invoices, walkIns } = useStore();
  const { settings } = useStoreSettings();
  const tz = settings.timeZone || "Asia/Kolkata";
  // Fetch the full store assignment pool. The KPI applies its own date window:
  // assignment date drives Assigned, while Ticket/Invoice creation drives Received.
  const { items: assignments, error } = useStoreAssigned({
    preset: "all",
    q: "",
    tz,
  });
  const [selectedRow, setSelectedRow] = React.useState<OrderTypeRow | null>(null);
  const [selectedColumn, setSelectedColumn] = React.useState<StoreOrderMetric | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  const orderRows = React.useMemo<OrderTypeRow[]>(() => {
    return deriveStoreOrdersStatus({
      assignments,
      tickets,
      invoices,
      walkIns,
      datePreset,
      customRange,
    }).map((row) => ({ ...row, label: TYPE_CONFIG[row.type].label, icon: TYPE_CONFIG[row.type].icon }));
  }, [assignments, tickets, invoices, walkIns, datePreset, customRange]);

  const totals = React.useMemo(() => ({
    assigned: orderRows.reduce((sum, row) => sum + row.assigned, 0),
    received: orderRows.reduce((sum, row) => sum + row.received, 0),
    organic: orderRows.reduce((sum, row) => sum + row.organic, 0),
    total: orderRows.reduce((sum, row) => sum + row.total, 0),
  }), [orderRows]);

  const openDetail = (row: OrderTypeRow, column: StoreOrderMetric) => {
    if (row[column] === 0) return;
    setSelectedRow(row);
    setSelectedColumn(column);
    setDrawerOpen(true);
    logActivity({
      module: "Ticket",
      action: "Order Status Viewed",
      severity: "info",
      entity: "Ticket",
      reference: `${row.label} — ${METRIC_LABEL[column]}`,
      description: `Viewed ${row.label} ${METRIC_LABEL[column].toLowerCase()} customers (${row[column]}).`,
    });
  };

  const exportColumns = ["Type", "Assigned", "Received", "Organic", "Total"];
  const buildExportRows = (): (string | number)[][] => [
    ...orderRows.map((row) => [row.label, row.assigned, row.received, row.organic, row.total]),
    ["Total", totals.assigned, totals.received, totals.organic, totals.total],
  ];
  const exportName = () => `orders-status-${new Date().toISOString().slice(0, 10)}`;
  const logExport = () => logActivity({
    module: "Ticket",
    action: "Orders Summary Exported",
    severity: "info",
    entity: "Ticket",
    description: "Exported orders status summary.",
  });
  const handleExportExcel = () => {
    void downloadXLSX(exportName(), exportColumns, buildExportRows(), "Orders Status");
    logExport();
  };
  const handleExportCSV = () => {
    downloadCSV(exportName(), toCSV(exportColumns, buildExportRows()));
    logExport();
  };

  const metrics: StoreOrderMetric[] = ["assigned", "received", "organic", "total"];
  return (
    <div className={cn("flex flex-col rounded-2xl border-[2.2px] border-[#B3BFF6]/50 bg-card px-5 pb-5 pt-3 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_4px_12px_-4px_rgba(0,0,0,0.06)] sm:px-6 sm:pb-6 sm:pt-4", className)}>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">Orders Status</p>
          <InfoHint label="How Orders Status is calculated">
            <div className="space-y-1.5 text-left">
              <p><b>Assigned</b>: customers Sales or Field sent to this store in the selected period.</p>
              <p><b>Received</b>: assigned customers who came and got a Ticket or Invoice.</p>
              <p><b>Organic</b>: customers who came on their own, with no Sales or Field assignment.</p>
              <p><b>Total</b> = Assigned + Organic. Received is already inside Assigned, so nobody is counted twice.</p>
              <p>A Ticket and its Invoice count once.</p>
            </div>
          </InfoHint>
        </div>
        <div className="flex items-center gap-1.5">
          <Dropdown
            align="right"
            width="w-44"
            trigger={({ toggle }) => (
              <button
                onClick={toggle}
                className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"
                aria-label="Orders status actions"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuItem icon={FileSpreadsheet} onClick={() => { handleExportExcel(); close(); }}>Export Excel (.xlsx)</MenuItem>
                <MenuItem icon={FileText} onClick={() => { handleExportCSV(); close(); }}>Export CSV (.csv)</MenuItem>
              </>
            )}
          </Dropdown>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border-2 border-zinc-200">
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="grid grid-cols-[minmax(140px,1.4fr)_repeat(4,minmax(70px,1fr))] items-center bg-[#EEF1FD] px-5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-[#3347B8]">
            <div>Type</div>
            <div className="text-center">Assigned</div>
            <div className="text-center">Received</div>
            <div className="text-center">Organic</div>
            <div className="text-center">Total</div>
          </div>

          <AnimatePresence initial={false}>
            {orderRows.map((row, index) => {
              const config = TYPE_CONFIG[row.type];
              const Icon = config.icon;
              return (
                <motion.div
                  key={row.type}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.05 * index }}
                  className="grid grid-cols-[minmax(140px,1.4fr)_repeat(4,minmax(70px,1fr))] items-center min-h-[52px] flex-1 border-t border-border px-5 py-2 text-sm transition hover:bg-[#EEF1FD]/40"
                >
                  <div className="flex items-center gap-2.5">
                    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl text-white", config.dot)}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="text-[15px] font-semibold text-foreground">{row.label}</span>
                  </div>
                  {metrics.map((metric) => (
                    <button
                      key={metric}
                      onClick={() => openDetail(row, metric)}
                      className={cn(
                        "mx-auto grid h-9 w-14 place-items-center rounded-lg text-[17px] font-bold tabular-nums transition",
                        row[metric] > 0 ? cn(METRIC_BUTTON[metric], "cursor-pointer") : "cursor-default text-muted-foreground/50",
                      )}
                      disabled={row[metric] === 0}
                      aria-label={`View ${row.label} ${METRIC_LABEL[metric].toLowerCase()} customers`}
                    >
                      {row[metric]}
                    </button>
                  ))}
                </motion.div>
              );
            })}
          </AnimatePresence>

          <div className="grid grid-cols-[minmax(140px,1.4fr)_repeat(4,minmax(70px,1fr))] items-center border-t-2 border-zinc-200 bg-[#EEF1FD] px-5 py-2.5 text-[16px] font-bold">
            <div className="text-foreground">Total</div>
            <div className="text-center tabular-nums text-[#4361EE]">{totals.assigned}</div>
            <div className="text-center tabular-nums text-emerald-700">{totals.received}</div>
            <div className="text-center tabular-nums text-amber-700">{totals.organic}</div>
            <div className="text-center tabular-nums text-indigo-800">{totals.total}</div>
          </div>
        </div>
      </div>

      {error && <p className="mt-2 text-[11px] text-rose-600">Assignment data could not refresh: {error}</p>}

      <OrderTypeDetailDrawer
        row={selectedRow}
        column={selectedColumn}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
