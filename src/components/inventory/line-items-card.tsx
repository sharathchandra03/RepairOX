"use client";
/* The highlighted "Items" section of a purchasing document form (Purchase Order,
   Direct Purchase, and any future stock document). It is the most important part of
   the form, so it gets a brand-blue header band, a tinted toolbar with a prominent
   search, and a framed table. Pages pass their own search box, action buttons, table
   and totals — this only owns the look, so every document form stays identical. */
import { Fragment, useState } from "react";
import { PackagePlus, Plus, Tag, Trash2, X } from "lucide-react";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { GstRateSelect } from "@/components/inventory/gst-rate-select";
import { availableStock } from "@/lib/inventory-analytics";
import type { InventoryItem } from "@/lib/inventory-data";
import type { DocLine } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";

export function LineItemsCard({
  count, subtitle = "Search inventory to add parts, or create a new one.", search, actions, sellingOn, onToggleSelling, children,
}: {
  count: number;
  subtitle?: string;
  /** When set, the header shows the "Selling price" switch that adds the selling columns to the table. */
  sellingOn?: boolean;
  onToggleSelling?: () => void;
  search: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border-2 border-[#4361EE]/35 bg-card shadow-[0_2px_4px_rgba(67,97,238,0.06),0_18px_44px_-24px_rgba(67,97,238,0.55)]">
      {/* Header band: title · search · actions · subtotal, all on the blue band */}
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 overflow-hidden bg-gradient-to-r from-[#4361EE] via-[#4B63E6] to-[#5368D4] px-4 py-2.5 text-white">
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex shrink-0 items-center gap-2.5" title={subtitle}>
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/15 ring-1 ring-inset ring-white/30 backdrop-blur-sm">
            <PackagePlus className="h-4 w-4" />
          </span>
          <h2 className="flex h-7 items-center gap-2 font-display text-[15px] font-bold leading-none">
            <span className="leading-none">Items</span>
            {/* Fixed-height pill with its own centred box so it sits on the text's centre line */}
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 font-sans text-[11.5px] font-bold leading-none tabular-nums text-[#4361EE]">{count}</span>
          </h2>
        </div>
        {/* Search — white field with a soft glow so it reads clearly on the blue */}
        <div className="relative min-w-[260px] flex-1 text-foreground">
          <div data-line-search className="rounded-xl bg-white shadow-[0_6px_18px_-8px_rgba(10,20,80,0.55)] ring-1 ring-white/60 transition-shadow duration-300">{search}</div>
        </div>
        {actions && <div className="relative flex flex-wrap items-center gap-2 text-foreground">{actions}</div>}
        {onToggleSelling && (
          <button type="button" onClick={onToggleSelling} aria-pressed={!!sellingOn}
            title={sellingOn ? "Remove the selling price columns" : "Add Selling price, Selling GST and Selling total columns"}
            className={cn("relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold ring-1 ring-inset transition",
              sellingOn ? "bg-emerald-500 text-white ring-emerald-300 hover:bg-emerald-600" : "bg-white/15 text-white ring-white/40 hover:bg-white/25")}>
            <Tag className="h-3.5 w-3.5" />{sellingOn ? "Selling price on" : "Add selling price"}
          </button>
        )}
      </div>
      <div className="p-4" data-line-items-body>{children}</div>
    </section>
  );
}

/** Empty state shown inside the items table body. */
export function LineItemsEmpty({ hint, action }: { hint: string; action?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-8 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-[#EEF1FD] to-white text-[#4361EE] shadow-[0_8px_20px_-12px_rgba(67,97,238,0.7)] ring-1 ring-inset ring-[#B3BFF6]/70">
        <PackagePlus className="h-7 w-7" />
      </span>
      <p className="mt-3 text-[15px] font-bold">No items added yet</p>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">{hint}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

const TH = "h-11 whitespace-nowrap px-2 text-[10.5px] font-bold uppercase tracking-wider text-[#4361EE]";
const TH_SELL = "text-emerald-700 shadow-[inset_0_3px_0_0_rgb(16_185_129)]";
const inputCls = "h-[34px] w-full rounded-lg border border-input bg-card px-2 text-center text-[13px] tabular-nums outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15";

type TotalLine = { taxable: number; tax: number; total: number } | undefined;

/** The items table shared by Purchase Order, Direct Purchase / GRN and any future purchasing form.
 *  Columns: # · Item (SKU + stock under the name) · Qty · Unit cost · GST % · Total, and, when the
 *  "Add selling price" switch is on, Selling price · Selling GST % · Selling total. */
export function PurchaseLinesTable({
  lines, inventory, lineTotals, patch, remove, showSelling, empty, onAddItem, onAddInventory,
}: {
  lines: (DocLine & { unitCost: number; taxPct: number })[];
  inventory: InventoryItem[];
  lineTotals: TotalLine[];
  patch: (i: number, v: Partial<DocLine & { unitCost: number; taxPct: number }>) => void;
  remove: (i: number) => void;
  showSelling: boolean;
  empty: React.ReactNode;
  /** Called when an inventory item is picked in a new search row (the "+" beside a row's delete icon). */
  onAddItem: (item: InventoryItem) => void;
  /** Shown in the search row's empty state; pass only when the user can create inventory. */
  onAddInventory?: (term: string) => void;
}) {
  const cols = 7 + (showSelling ? 3 : 0);
  /** Blank search rows opened with the "+" button; each sits under the row it was opened from. */
  const [drafts, setDrafts] = useState<{ id: number; after: number }[]>([]);
  const addDraft = (after: number) => setDrafts((d) => [...d, { id: Date.now() + d.length, after }]);
  const dropDraft = (id: number) => setDrafts((d) => d.filter((x) => x.id !== id));
  const sellTotal = (l: DocLine) => Math.max(0, (l.qty || 0) * (l.sellPrice || 0) * (1 + (l.sellTaxPct || 0) / 100));
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className={cn("w-full table-fixed text-[13px]", showSelling ? "min-w-[1320px]" : "min-w-[880px]")}>
        <colgroup>
          <col style={{ width: 40 }} /><col />
          <col style={{ width: 90 }} /><col style={{ width: 130 }} /><col style={{ width: 110 }} /><col style={{ width: 130 }} />
          {showSelling && <><col style={{ width: 130 }} /><col style={{ width: 110 }} /><col style={{ width: 130 }} /></>}
          <col style={{ width: 120 }} />
        </colgroup>
        <thead>
          <tr className="bg-[#EEF1FD] text-left">
            <th className={TH}>#</th><th className={TH}>Item</th>
            <th className={cn(TH, "text-center")}>Qty</th><th className={cn(TH, "text-center")}>Unit cost</th><th className={cn(TH, "text-center")}>GST %</th><th className={cn(TH, "text-center")}>Total</th>
            {showSelling && <>
              <th className={cn(TH, TH_SELL, "border-l-2 border-emerald-200 text-center")}>Selling price</th>
              <th className={cn(TH, TH_SELL, "text-center")}>Selling GST %</th>
              <th className={cn(TH, TH_SELL, "text-center")}>Selling total</th>
            </>}
            <th className={cn(TH, "text-center")}>Add row</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const it = inventory.find((x) => x.id === l.itemId);
            const t = lineTotals[i];
            const bad = !(Number.isInteger(l.qty) && l.qty > 0);
            return (
              <Fragment key={l.itemId}>
              <tr className="border-t border-border align-middle transition-colors even:bg-muted/20 hover:bg-[#EEF1FD]/50">
                <td className="px-2 py-2.5 text-[12px] font-semibold text-muted-foreground">{i + 1}</td>
                <td className="px-2 py-2.5">
                  <p className="truncate font-semibold leading-tight" title={l.name}>{l.name}</p>
                  <p className="mt-0.5 flex items-center gap-2 text-[11px]">
                    <span className="truncate font-mono text-muted-foreground" title={l.itemId}>{l.itemId}</span>
                    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-px text-[10.5px] font-semibold ring-1 ring-inset", it && availableStock(it) <= 0 ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-[#EEF1FD] text-[#4361EE] ring-[#B3BFF6]/70")}>
                      Stock {it ? availableStock(it) : "—"}
                    </span>
                  </p>
                </td>
                <td className="px-2 py-2.5"><input inputMode="numeric" value={l.qty || ""} onChange={(e) => patch(i, { qty: Number(e.target.value.replace(/[^0-9]/g, "")) })} className={cn(inputCls, bad && "!border-rose-400")} /></td>
                <td className="px-2 py-2.5"><input inputMode="decimal" value={l.unitCost || ""} placeholder="0" onChange={(e) => patch(i, { unitCost: Number(e.target.value.replace(/[^0-9.]/g, "")) || 0 })} className={inputCls} /></td>
                <td className="px-2 py-2.5"><GstRateSelect value={l.taxPct} onChange={(r) => patch(i, { taxPct: r })} /></td>
                <td className="px-2 py-2.5 text-center font-bold tabular-nums">{formatINR(t?.total ?? 0)}</td>
                {showSelling && <>
                  <td className="border-l-2 border-emerald-200 bg-emerald-50/40 px-2 py-2.5"><input inputMode="decimal" value={l.sellPrice || ""} placeholder="0" onChange={(e) => patch(i, { sellPrice: Number(e.target.value.replace(/[^0-9.]/g, "")) || 0 })} className={inputCls} /></td>
                  <td className="bg-emerald-50/40 px-2 py-2.5"><GstRateSelect value={l.sellTaxPct ?? 0} onChange={(r) => patch(i, { sellTaxPct: r })} /></td>
                  <td className="bg-emerald-50/40 px-2 py-2.5 text-center font-bold tabular-nums text-emerald-700">{formatINR(sellTotal(l))}</td>
                </>}
                <td className="px-1 py-2.5 text-center">
                  <div className="flex items-center justify-center gap-4">
                    <button type="button" onClick={() => addDraft(i)} aria-label="Add a row below" title="Add a row" className="grid h-7 w-7 place-items-center rounded-full bg-[#EEF1FD] text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/70 transition hover:bg-[#4361EE] hover:text-white"><Plus className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => { setDrafts([]); remove(i); }} aria-label={`Remove ${l.name}`} className="text-muted-foreground hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </td>
              </tr>
              {drafts.filter((d) => d.after === i).map((d) => (
                <tr key={d.id} className="border-t border-border bg-[#F7F9FF]">
                  <td className="px-2 py-2 text-[12px] font-semibold text-muted-foreground">+</td>
                  <td colSpan={cols - 2} className="px-2 py-2">
                    <InventorySearchBox compact blueFocus kind="part" placeholder="Search a part by name or SKU…"
                      onSelect={(it) => { onAddItem(it); dropDraft(d.id); }} onAddInventory={onAddInventory} />
                  </td>
                  <td className="px-1 py-2 text-center"><button type="button" onClick={() => dropDraft(d.id)} aria-label="Cancel this row" className="text-muted-foreground hover:text-rose-600"><X className="h-4 w-4" /></button></td>
                </tr>
              ))}
              </Fragment>
            );
          })}
          {lines.length === 0 && <tr><td colSpan={cols}>{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
