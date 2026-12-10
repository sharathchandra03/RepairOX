"use client";
/* The highlighted "Items" section of a purchasing document form (Purchase Order,
   Direct Purchase, and any future stock document). It is the most important part of
   the form, so it gets a brand-blue header band, a tinted toolbar with a prominent
   search, and a framed table. Pages pass their own search box, action buttons, table
   and totals — this only owns the look, so every document form stays identical. */
import { PackagePlus } from "lucide-react";
import { formatINR } from "@/lib/utils";

export function LineItemsCard({
  count, units, total, totalLabel = "Subtotal", subtitle = "Search inventory to add parts, or create a new one.", search, actions, children,
}: {
  count: number;
  /** Total quantity across lines (optional summary chip). */
  units?: number;
  /** Running total shown in the header (omit for roles that can't see cost). */
  total?: number;
  totalLabel?: string;
  subtitle?: string;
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
          <div className="rounded-xl bg-white shadow-[0_6px_18px_-8px_rgba(10,20,80,0.55)] ring-1 ring-white/60">{search}</div>
        </div>
        {actions && <div className="relative flex flex-wrap items-center gap-2 text-foreground">{actions}</div>}
        {((units != null && units > 0) || total != null) && (
          <div className="relative flex shrink-0 items-center gap-2">
            {units != null && units > 0 && (
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ring-1 ring-inset ring-white/25">{units} unit{units === 1 ? "" : "s"}</span>
            )}
            {total != null && (
              <span className="inline-flex items-baseline gap-1.5 rounded-full bg-white px-2.5 py-0.5 shadow-sm"><span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{totalLabel}</span><span className="text-[13px] font-extrabold tabular-nums text-emerald-700">{formatINR(total)}</span></span>
            )}
          </div>
        )}
      </div>
      <div className="p-4">{children}</div>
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
