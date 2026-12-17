"use client";
/* Inventory → Item Usage. Where every Part and Service was used: which ticket, which invoice, which store,
   who, how much. Also shows customer returns, purchase returns and supplier replacements, so the stock story
   of an item is complete. Read-only: the log is written by the database (migration 0146). */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClipboardList, Layers, RotateCcw, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/tabs";
import { ScrollHint } from "@/components/common/scroll-hint";
import { TableSearch } from "@/components/common/table-utility-bar";
import { DateRangePicker } from "@/components/filters/date-range-picker";
import { StoreMultiSelect, matchesStoreSelection } from "@/components/common/store-multi-select";
import { StoreContextCell } from "@/components/common/store-context-cell";
import { ExportMenu } from "@/components/inventory/export-menu";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { downloadCSV, downloadXLSX, toCSV } from "@/lib/csv-utils";
import { STANDARD_DATE_STRIP, isInListDateRange, type ListDatePreset } from "@/lib/date-filter";
import { USAGE_EVENT_LABEL, summariseUsage, usageReference, useInventoryUsage, type UsageEvent, type UsageRow, type UsageSummary } from "@/lib/inventory-usage";
import { useStoreContext } from "@/lib/store-context";
import { useDisplayId } from "@/lib/display-id";
import { cn } from "@/lib/utils";

type View = "log" | "items";
type EventTab = "all" | "used" | "ticket_use" | "invoice_sale" | "customer_return" | "purchase_return" | "replacement_received";
const EVENT_TONE: Record<UsageEvent, string> = {
  ticket_use: "bg-sky-50 text-sky-700 ring-sky-200",
  invoice_sale: "bg-[#EEF1FD] text-[#4361EE] ring-[#B3BFF6]",
  customer_return: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  purchase_return: "bg-amber-50 text-amber-800 ring-amber-200",
  replacement_received: "bg-violet-50 text-violet-700 ring-violet-200",
};
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? "—" : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); };

export default function ItemUsagePage() {
  const { rows: all, loading, error, reload } = useInventoryUsage();
  const { stores, getStore, isAllShops } = useStoreContext();
  const { displayId } = useDisplayId();
  const multiStore = isAllShops && stores.length > 1;
  const [view, setView] = useState<View>("items");
  const [preset, setPreset] = useState<ListDatePreset>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [tab, setTab] = useState<EventTab>("all");
  const [kind, setKind] = useState<"all" | "part" | "service">("all");
  const [storeSel, setStoreSel] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [item, setItem] = useState("");
  // Deep link from an item: /inventory/usage?item=SKU
  useEffect(() => {
    const it = new URLSearchParams(window.location.search).get("item");
    if (it) { setItem(it); setView("log"); }
  }, []);
  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((r) =>
      isInListDateRange(r.at, preset, customFrom, customTo) &&
      (kind === "all" || r.kind === kind) &&
      (!multiStore || matchesStoreSelection(r.branchId, storeSel)) &&
      (!item || r.itemId === item) &&
      (!q || `${r.itemName} ${r.itemId} ${r.ticketId} ${displayId(r.ticketId)} ${r.invoiceId} ${r.docId} ${r.usedBy} ${r.technician} ${r.unitCodes.join(" ")}`.toLowerCase().includes(q)));
  }, [all, preset, customFrom, customTo, kind, storeSel, multiStore, item, query, displayId]);
  const rows = useMemo(() => scoped.filter((r) => tab === "all" || (tab === "used" ? r.event === "ticket_use" || r.event === "invoice_sale" : r.event === tab)), [scoped, tab]);
  const summary = useMemo(() => summariseUsage(scoped), [scoped]);
  const count = (t: EventTab) => scoped.filter((r) => t === "all" || (t === "used" ? r.event === "ticket_use" || r.event === "invoice_sale" : r.event === t)).length;
  const kpi = useMemo(() => {
    const used = scoped.filter((r) => r.event === "ticket_use" || r.event === "invoice_sale");
    const docs = new Set(used.map((r) => r.ticketId || r.invoiceId));
    docs.delete("");
    return {
      items: new Set(used.map((r) => r.itemId)).size,
      docs: docs.size,
      parts: used.filter((r) => r.kind === "part").reduce((s, r) => s + r.qty, 0),
      hours: used.filter((r) => r.kind === "service" && /^hour/i.test(r.uom)).reduce((s, r) => s + r.qty, 0),
      customer: scoped.filter((r) => r.event === "customer_return").reduce((s, r) => s + r.qty, 0),
      supplier: scoped.filter((r) => r.event === "purchase_return").reduce((s, r) => s + r.qty, 0),
    };
  }, [scoped]);
  const itemName = item ? all.find((r) => r.itemId === item)?.itemName ?? item : "";

  const storeCell = (r: UsageRow) => <StoreContextCell store={r.branchId ? getStore(r.branchId) : null} />;
  const refCell = (r: UsageRow) => {
    const ref = usageReference(r);
    return ref ? <Link href={ref.href} className="font-semibold text-[#4361EE] hover:underline" onClick={(e) => e.stopPropagation()}>{displayId(ref.label)}</Link> : <span className="text-muted-foreground">—</span>;
  };
  const logColumns: InvColumn<UsageRow>[] = [
    { key: "at", pct: 13, align: "center", header: "When", render: (r) => <span className="whitespace-nowrap text-[12.5px]">{when(r.at)}{r.backfilled && <span className="ml-1.5 rounded bg-zinc-100 px-1 text-[10px] font-semibold text-zinc-500" title="Added from older records">old</span>}</span> },
    ...(multiStore ? [{ key: "store", pct: 10, align: "center", header: "Store", render: storeCell } as InvColumn<UsageRow>] : []),
    { key: "item", pct: 22, align: "left", header: "Item", render: (r) => <div className="min-w-0 text-left"><p className="truncate font-medium" title={r.itemName}>{r.itemName}</p><p className="truncate text-[11.5px] text-muted-foreground">{r.itemId} · {r.kind === "service" ? "Service" : "Part"}{r.unitCodes.length > 0 ? ` · ${r.unitCodes.slice(0, 2).join(", ")}${r.unitCodes.length > 2 ? "…" : ""}` : ""}</p></div> },
    { key: "event", pct: 15, align: "center", header: "What happened", render: (r) => <span className={cn("inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", EVENT_TONE[r.event])}>{USAGE_EVENT_LABEL[r.event]}</span> },
    { key: "qty", pct: 10, align: "center", header: "Quantity", render: (r) => <span className={cn("font-semibold tabular-nums", r.direction === "in" ? "text-emerald-700" : "text-foreground")}>{r.direction === "in" ? "+" : "−"}{num(r.qty)} <span className="text-[11.5px] font-normal text-muted-foreground">{r.uom}</span></span> },
    { key: "ref", pct: 15, align: "center", header: "Ticket / Invoice / Document", render: (r) => <div>{refCell(r)}{r.ticketId && r.invoiceId && <p className="text-[11.5px] text-muted-foreground">{displayId(r.ticketId)}</p>}</div> },
    { key: "by", pct: 15, align: "center", header: "Used by", render: (r) => <div className="min-w-0"><p className="truncate">{r.technician || r.usedBy || "—"}</p>{r.technician && r.usedBy && r.technician !== r.usedBy && <p className="truncate text-[11.5px] text-muted-foreground">saved by {r.usedBy}</p>}</div> },
  ];
  const itemColumns: InvColumn<UsageSummary>[] = [
    { key: "item", pct: 24, align: "left", header: "Item", render: (s) => <div className="min-w-0 text-left"><p className="truncate font-medium" title={s.itemName}>{s.itemName}</p><p className="truncate text-[11.5px] text-muted-foreground">{s.itemId} · {s.kind === "service" ? "Service" : "Part"}</p></div> },
    { key: "used", pct: 10, align: "center", header: "Used", render: (s) => <span className="font-semibold tabular-nums">{num(s.used)} <span className="text-[11.5px] font-normal text-muted-foreground">{s.uom}</span></span> },
    { key: "cr", pct: 11, align: "center", header: "Customer returned", render: (s) => <span className="tabular-nums">{s.customerReturned ? num(s.customerReturned) : "—"}</span> },
    { key: "net", pct: 9, align: "center", header: "Net used", render: (s) => <span className="font-bold tabular-nums">{num(s.netUsed)}</span> },
    { key: "sr", pct: 11, align: "center", header: "Sent to supplier", render: (s) => <span className="tabular-nums">{s.supplierReturned ? num(s.supplierReturned) : "—"}</span> },
    { key: "rp", pct: 9, align: "center", header: "Replaced", render: (s) => <span className="tabular-nums">{s.replaced ? num(s.replaced) : "—"}</span> },
    { key: "docs", pct: 11, align: "center", header: "Tickets / invoices", render: (s) => <span className="tabular-nums">{s.docs}</span> },
    { key: "last", pct: 15, align: "center", header: "Last activity", render: (s) => <span className="whitespace-nowrap text-[12.5px]">{when(s.last)}</span> },
  ];

  async function doExport(format: "xlsx" | "csv") {
    const stamp = new Date().toISOString().slice(0, 10);
    let headers: string[]; let body: (string | number)[][]; let name: string;
    if (view === "items") {
      name = `item-usage-summary-${stamp}`;
      headers = ["Item", "SKU", "Type", "Unit", "Used", "Customer returned", "Net used", "Sent to supplier", "Replaced by supplier", "Tickets / invoices", "Last activity"];
      body = summary.map((s) => [s.itemName, s.itemId, s.kind === "service" ? "Service" : "Part", s.uom, s.used, s.customerReturned, s.netUsed, s.supplierReturned, s.replaced, s.docs, when(s.last)]);
    } else {
      name = `item-usage-log-${stamp}`;
      headers = ["When", "Store", "Item", "SKU", "Type", "What happened", "Direction", "Quantity", "Unit", "Ticket", "Invoice", "Document", "Unit IDs", "Technician", "Saved by"];
      body = rows.map((r) => [when(r.at), r.branchId ? getStore(r.branchId)?.name ?? "" : "", r.itemName, r.itemId, r.kind === "service" ? "Service" : "Part", USAGE_EVENT_LABEL[r.event], r.direction === "in" ? "In" : "Out", r.qty, r.uom, displayId(r.ticketId), r.invoiceId, r.docId, r.unitCodes.join(", "), r.technician, r.usedBy]);
    }
    if (format === "xlsx") await downloadXLSX(`${name}.xlsx`, headers, body, view === "items" ? "By item" : "Usage log");
    else downloadCSV(`${name}.csv`, toCSV(headers, body));
  }

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader
        icon={Layers}
        title="Item Usage"
        subtitle="Which parts and services were used, where, by whom and how much"
        hint="Every time a Part or Service is used on a ticket or billed on an invoice, it is recorded here with the ticket or invoice number, the store and the person. Parts are counted in pieces. Services are counted in hours by default. Customer returns, purchase returns and supplier replacements are recorded too, so you can see the full story of each item. This page only shows records; it cannot be edited."
        actions={<><Button variant="outline" onClick={() => void reload()} disabled={loading}>{loading ? "Loading…" : "Refresh"}</Button><ExportMenu onExport={doExport} disabled={loading || (view === "items" ? summary.length === 0 : rows.length === 0)} /></>}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InvKpi label="Items used" value={kpi.items} hint={`${kpi.docs} tickets / invoices`} icon={Layers} tone="brand" />
        <InvKpi label="Parts used" value={num(kpi.parts)} hint="pieces on tickets and invoices" icon={ClipboardList} tone="sky" />
        <InvKpi label="Service hours" value={num(kpi.hours)} hint="services counted in hours" icon={ClipboardList} tone="violet" />
        <InvKpi label="Returned" value={`${num(kpi.customer)} / ${num(kpi.supplier)}`} hint="from customers / to suppliers" icon={kpi.supplier ? Undo2 : RotateCcw} tone="amber" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ScrollHint framed className="min-w-0 flex-initial">
          <SegmentedTabs size="sm" value={preset} onChange={(v) => setPreset(v as ListDatePreset)} className="border-0 bg-transparent p-0"
            options={STANDARD_DATE_STRIP.map((d) => ({ label: d.label, value: d.value }))} />
        </ScrollHint>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          {multiStore && <StoreMultiSelect value={storeSel} onChange={setStoreSel} />}
          <TableSearch value={query} onChange={setQuery} className="w-full sm:w-[320px]"
            placeholder="Search usage by item, SKU, ticket, invoice, person or Unit ID…"
            animatedPrefix="Search by " animatedWords={["item name", "SKU", "ticket ID", "invoice ID", "technician", "Unit ID"]} />
        </div>
      </div>
      <DateRangePicker open={preset === "custom"} from={customFrom} to={customTo} onFromChange={setCustomFrom} onToChange={setCustomTo} />
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedTabs size="sm" value={view} onChange={(v) => setView(v as View)} options={[{ label: "By item", value: "items" }, { label: "Usage log", value: "log" }]} />
        <StatusTabs<"all" | "part" | "service"> value={kind} onChange={setKind} options={[{ value: "all", label: "Parts & services" }, { value: "part", label: "Parts" }, { value: "service", label: "Services" }]} />
        {view === "log" && (
          <ScrollHint framed className="min-w-0 flex-initial">
            <SegmentedTabs size="sm" value={tab} onChange={(v) => setTab(v as EventTab)} className="border-0 bg-transparent p-0"
              options={[
                { value: "all", label: `All (${count("all")})` },
                { value: "used", label: `Used (${count("used")})` },
                { value: "ticket_use", label: `Tickets (${count("ticket_use")})` },
                { value: "invoice_sale", label: `Invoices (${count("invoice_sale")})` },
                { value: "customer_return", label: `Customer returns (${count("customer_return")})` },
                { value: "purchase_return", label: `Purchase returns (${count("purchase_return")})` },
                { value: "replacement_received", label: `Replacements (${count("replacement_received")})` },
              ]} />
          </ScrollHint>
        )}
        {item && (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#EEF1FD] pl-3 pr-1.5 text-[12.5px] font-semibold text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]">
            {itemName}
            <button type="button" aria-label="Remove item filter" onClick={() => setItem("")} className="grid h-5 w-5 place-items-center rounded-full hover:bg-[#4361EE]/15"><X className="h-3 w-3" /></button>
          </span>
        )}
      </div>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">Could not load usage: {error}</p>}
      {view === "items" ? (
        <InvTable fill columns={itemColumns} rows={summary} rowKey={(s) => `${s.itemId}|${s.uom}`} itemLabel="item"
          onRowClick={(s) => { setItem(s.itemId); setView("log"); }} resetKey={`${preset}|${customFrom}|${customTo}|${kind}|${storeSel.join()}|${query}|${item}`}
          emptyTitle={loading ? "Loading usage…" : "No usage recorded yet"} emptyHint="Items appear here as soon as they are used on a ticket or billed on an invoice." />
      ) : (
        <InvTable fill columns={logColumns} rows={rows} rowKey={(r) => r.id} itemLabel="record"
          resetKey={`${view}|${tab}|${preset}|${customFrom}|${customTo}|${kind}|${storeSel.join()}|${query}|${item}`}
          emptyTitle={loading ? "Loading usage…" : "No usage records match"} emptyHint="Try a wider date range, or clear the filters." />
      )}
    </div>
  );
}
