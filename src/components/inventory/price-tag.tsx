"use client";
import { formatINR, cn } from "@/lib/utils";
import { PRICE_BASIS_LABEL, type UnitPrice } from "@/lib/inventory-pricing";

/** Price as it will be billed: the amount, with the normal price struck through and a small
 *  "Promo" / "Group price" tag when a rule changed it. */
export function PriceTag({ price, className }: { price: UnitPrice; className?: string }) {
  const changed = price.basis !== "standard" && price.price !== price.standard;
  return (
    <span className={cn("inline-flex flex-col items-end leading-tight", className)}>
      <span className="font-semibold tabular-nums">{formatINR(price.price)}</span>
      {changed && (
        <span className="flex items-center gap-1 text-[10px]">
          <span className="tabular-nums text-muted-foreground line-through">{formatINR(price.standard)}</span>
          <span className={cn("rounded-full px-1.5 py-px font-semibold", price.basis === "promo" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>{PRICE_BASIS_LABEL[price.basis]}</span>
        </span>
      )}
    </span>
  );
}
