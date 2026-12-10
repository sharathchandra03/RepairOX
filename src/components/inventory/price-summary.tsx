"use client";
/* Price summary for purchasing documents (Purchase Order, Direct Purchase).
   Layout rules (client feedback):
   • Every label sits left and every amount right on ONE shared right edge, which is
     also the right edge of the Grand total pill's amount (same px-4 inset), so the
     numbers line up in a single column.
   • Things the user TYPES (discount, shipping, advance) live in a separate tinted
     "Adjustments" box and use input controls (₹/% switch joined to the field), so
     they never look like the read-only figures below them. */
import { Calculator } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn, formatINR } from "@/lib/utils";

export type SummaryDiscount = { type: "amount" | "percent"; value: number };

/** Money/percent field: a joined ₹ | % switch + number box, or just a ₹ box. */
function AmountField({ value, onChange, unit, onUnit, ariaLabel }: {
  value: string; onChange: (v: string) => void; unit?: "amount" | "percent"; onUnit?: (u: "amount" | "percent") => void; ariaLabel: string;
}) {
  return (
    <div className="flex h-[34px] w-[168px] items-stretch overflow-hidden rounded-xl border border-input bg-card transition focus-within:border-[#4361EE] focus-within:ring-2 focus-within:ring-[#4361EE]/15">
      {onUnit ? (
        <div role="radiogroup" aria-label="Discount type" className="flex shrink-0 items-center gap-0.5 border-r border-input bg-muted/60 p-0.5">
          {(["amount", "percent"] as const).map((u) => (
            <button key={u} type="button" role="radio" aria-checked={unit === u} onClick={() => onUnit(u)}
              className={cn("h-full w-7 rounded-lg text-[12.5px] font-bold transition", unit === u ? "bg-[#4361EE] text-white shadow-sm" : "text-muted-foreground hover:text-[#4361EE]")}>
              {u === "amount" ? "₹" : "%"}
            </button>
          ))}
        </div>
      ) : (
        <span className="grid w-8 shrink-0 place-items-center border-r border-input bg-muted/60 text-[12.5px] font-bold text-muted-foreground">₹</span>
      )}
      <input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" aria-label={ariaLabel}
        data-filled={String(value !== "" && value !== "0")}
        className="min-w-0 flex-1 bg-transparent px-3 text-right text-[13px] font-medium tabular-nums outline-none" />
    </div>
  );
}

function Line({ label, value, tone, sub, strong }: { label: string; value: number; tone?: "rose"; sub?: boolean; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", sub ? "pl-3 text-[12.5px]" : "text-[13px]")}>
      <span className={cn(sub ? "text-muted-foreground" : strong ? "font-semibold text-foreground" : "text-foreground/80")}>{label}</span>
      <span className={cn("tabular-nums", sub ? "text-muted-foreground" : strong ? "font-bold text-foreground" : "font-semibold text-foreground", tone === "rose" && "text-rose-600")}>
        {tone === "rose" ? `− ${formatINR(Math.abs(value))}` : formatINR(value)}
      </span>
    </div>
  );
}

export function PriceSummary({
  totals, gstSplit, discount, onDiscount, discountLabel = "Additional discount", roundOff, onRoundOff,
  extraFields = [], chargesLabel = "Extra charges", showBeforeTax = true, advance, onAdvance,
}: {
  totals: { subtotal: number; discount: number; taxable: number; tax: number; charges: number; roundOff: number; grandTotal: number };
  gstSplit: readonly (readonly [string, number])[];
  discount: SummaryDiscount;
  onDiscount: (d: SummaryDiscount) => void;
  discountLabel?: string;
  roundOff: boolean;
  onRoundOff: () => void;
  /** More typed amounts shown in Adjustments (e.g. Shipping). */
  extraFields?: { label: string; value: string; onChange: (v: string) => void }[];
  chargesLabel?: string;
  showBeforeTax?: boolean;
  /** Advance paid to the supplier (PO only). */
  advance?: string;
  onAdvance?: (v: string) => void;
}) {
  const adv = Number(advance || 0);
  return (
    <section className="overflow-hidden rounded-2xl border-[1.5px] border-border bg-card shadow-[0_1px_2px_rgba(20,30,80,0.04),0_10px_30px_-18px_rgba(20,30,80,0.22)]">
      <div className="flex items-center gap-2.5 border-b border-border/70 px-5 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-50 text-violet-600 ring-1 ring-inset ring-violet-200/70"><Calculator className="h-3.5 w-3.5" /></span>
        <h3 className="font-display text-[14px] font-bold">Price summary</h3>
      </div>
      <div className="space-y-4 p-4">
        {/* What the user types */}
        <div className="space-y-2.5 rounded-xl border border-dashed border-[#B3BFF6]/80 bg-[#F5F7FF] p-3">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#4361EE]">Adjustments</p>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-foreground">{discountLabel}</span>
            <AmountField ariaLabel={discountLabel} value={discount.value ? String(discount.value) : ""} onChange={(v) => onDiscount({ ...discount, value: Number(v) || 0 })} unit={discount.type} onUnit={(type) => onDiscount({ ...discount, type })} />
          </div>
          {extraFields.map((f) => (
            <div key={f.label} className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-foreground">{f.label}</span>
              <AmountField ariaLabel={f.label} value={f.value} onChange={f.onChange} />
            </div>
          ))}
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-[13px] font-medium text-foreground"><Checkbox checked={roundOff} onChange={onRoundOff} aria-label="Round off" />Round off</span>
            <span className="pr-3 text-[12.5px] tabular-nums text-muted-foreground">{formatINR(totals.roundOff)}</span>
          </label>
        </div>
        {/* Read-only figures — one right-hand column, same inset as the Grand total amount */}
        <div className="space-y-2 px-4">
          <Line label="Subtotal" value={totals.subtotal} />
          {totals.discount > 0 && <Line label="Discount" value={totals.discount} tone="rose" />}
          {showBeforeTax && <Line label="Total (before tax)" value={totals.taxable} />}
          {gstSplit.map(([k, v]) => <Line key={k} label={k} value={v} sub />)}
          <Line label="Total tax" value={totals.tax} />
          {totals.charges > 0 && <Line label={chargesLabel} value={totals.charges} />}
        </div>
        <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-[#4361EE] to-[#5B7BFF] px-4 py-3 text-white shadow-[0_10px_24px_-12px_rgba(67,97,238,0.7)]">
          <span className="font-display text-[14px] font-bold">Grand total</span>
          <span className="font-display text-[22px] font-extrabold tabular-nums">{formatINR(totals.grandTotal)}</span>
        </div>
        {onAdvance && (
          <div className="space-y-2 px-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-foreground">Advance to pay</span>
              <AmountField ariaLabel="Advance to pay" value={advance ?? ""} onChange={onAdvance} />
            </div>
            {adv > 0 && <Line label="Balance due" value={Math.max(0, totals.grandTotal - adv)} strong />}
          </div>
        )}
      </div>
    </section>
  );
}
