"use client";
/* Supplier details shown after a supplier is picked: identity header, contact / GST / terms pills and the
   supplier's address(es) as selectable pills (the first one is selected automatically). */
import { useEffect, useMemo } from "react";
import { BadgeCheck, Mail, MapPin, Phone, ReceiptText, WalletCards, AlertCircle } from "lucide-react";
import type { Vendor } from "@/lib/inventory-ops";
import { cn } from "@/lib/utils";

/** A supplier can keep several addresses in the one address field: one per line (or separated by "|"). */
export const vendorAddresses = (v?: Vendor): string[] => (v?.address ?? "").split(/\n|\|/).map((x) => x.trim()).filter(Boolean);

/** GSTIN badge for a party header (buyer or supplier): green with a tick, amber when missing. */
export function GstinBadge({ gstin }: { gstin?: string }) {
  return (
    <span title={gstin ? `GSTIN ${gstin}` : "GSTIN not added"} className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 ring-1 ring-inset", gstin ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200")}>
      {gstin ? <BadgeCheck className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
      <span className="leading-tight">
        <span className="block text-[9.5px] font-bold uppercase tracking-wider opacity-70">GSTIN</span>
        <span className="block font-mono text-[12px] font-bold">{gstin || "Not added"}</span>
      </span>
    </span>
  );
}
/** One labelled detail (icon · small label · value) in a 2-column grid. `warn` = missing but important. */
export function InfoTile({ icon: Icon, label, value, tone = "neutral", className, ghost }: {
  icon: React.ComponentType<{ className?: string }>; label: string; value?: React.ReactNode; tone?: "neutral" | "good" | "warn"; className?: string; ghost?: boolean;
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2",
      ghost ? "border-zinc-200 bg-white/70" : tone === "good" ? "border-emerald-200 bg-emerald-50/70" : tone === "warn" ? "border-amber-200 bg-amber-50/70" : "border-border bg-white", className)}>
      <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg",
        ghost ? "bg-zinc-100 text-zinc-400" : tone === "good" ? "bg-emerald-100 text-emerald-700" : tone === "warn" ? "bg-amber-100 text-amber-700" : "bg-violet-50 text-violet-600")}>
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0">
        <p className={cn("text-[10px] font-semibold uppercase leading-tight tracking-wider", ghost ? "text-zinc-400" : "text-muted-foreground")}>{label}</p>
        <p title={typeof value === "string" ? value : undefined} className={cn("text-[13px] font-semibold leading-snug [overflow-wrap:anywhere]", ghost ? "text-zinc-300" : tone === "good" ? "text-emerald-800" : tone === "warn" ? "text-amber-800" : "text-foreground")}>{value ?? "—"}</p>
      </div>
    </div>
  );
}
function Pill({ icon: Icon, children, tone = "neutral" }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; tone?: "neutral" | "warn" | "good" }) {
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium ring-1 ring-inset",
      tone === "warn" ? "bg-amber-50 text-amber-700 ring-amber-200" : tone === "good" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-white text-foreground ring-border")}>
      <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" /><span className="truncate">{children}</span>
    </span>
  );
}

export function SupplierSummary({ vendor, address, onAddress, className }: { vendor: Vendor; address: string; onAddress: (a: string) => void; className?: string }) {
  const addresses = useMemo(() => vendorAddresses(vendor), [vendor]);
  // Auto-select the first address when the supplier changes (or the saved one no longer belongs to this supplier).
  useEffect(() => {
    if (addresses.length && !addresses.includes(address)) onAddress(addresses[0]);
    if (!addresses.length && address) onAddress("");
  }, [vendor.id, addresses]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cn("flex flex-col overflow-hidden rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-white to-white", className)}>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-600 text-[16px] font-bold text-white shadow-[0_8px_18px_-8px_rgba(124,58,237,0.7)]">{vendor.name.trim().charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <p title={vendor.name} className="line-clamp-2 text-[15px] font-bold leading-tight">{vendor.name}</p>
          <p className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <span className="truncate">{[vendor.id, vendor.contactPerson].filter(Boolean).join(" · ")}</span>
            <span className={cn("shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold ring-1 ring-inset", vendor.active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-zinc-100 text-zinc-600 ring-zinc-200")}>{vendor.active ? "Active" : "Inactive"}</span>
          </p>
        </div>
        {/* GSTIN beside the company name (same badge as the buyer card) */}
        <GstinBadge gstin={vendor.gstNumber} />
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-violet-100 px-4 py-3">
        <InfoTile icon={Phone} label="Phone" value={vendor.phone || "Not added"} tone={vendor.phone ? "neutral" : "warn"} />
        <InfoTile icon={WalletCards} label="Payment terms" value={vendor.paymentTerms || "Not set"} />
        <InfoTile icon={Mail} label="Email" value={vendor.email || "Not added"} className="col-span-2" />
      </div>
      <div className="flex-1 border-t border-violet-100 px-4 py-3">
        <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"><MapPin className="h-3.5 w-3.5" />{addresses.length > 1 ? "Supplier address · choose one" : "Supplier address"}</p>
        {addresses.length === 0 ? <p className="text-[12.5px] text-muted-foreground">No address on file. Add it from the supplier record.</p> : (
          <div role="radiogroup" aria-label="Supplier address" className="flex flex-col gap-2">
            {addresses.map((a) => {
              const on = a === address;
              return (
                <button key={a} type="button" role="radio" aria-checked={on} onClick={() => onAddress(a)}
                  className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-left text-[12.5px] leading-snug transition",
                    on ? "border-violet-500 bg-violet-50 font-medium text-violet-900" : "border-input bg-white hover:border-violet-300")}>
                  <span className={cn("mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border-2", on ? "border-violet-600" : "border-zinc-300")}>{on && <span className="h-1.5 w-1.5 rounded-full bg-violet-600" />}</span>
                  <span className="min-w-0 break-words">{a}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {vendor.notes && <div className="flex items-start gap-2 border-t border-violet-100 px-4 py-2.5 text-[12px] text-muted-foreground"><ReceiptText className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="break-words">{vendor.notes}</span></div>}
    </div>
  );
}
/** Shown before a supplier is picked: the same card, greyed out and not clickable, so the
 *  user can see which details will appear once they choose one. No real data. */
export function SupplierSummaryPlaceholder({ className }: { className?: string } = {}) {
  return (
    <div aria-disabled="true" className={cn("pointer-events-none flex select-none flex-col overflow-hidden rounded-2xl border border-dashed border-zinc-300 bg-gradient-to-br from-zinc-50 via-white to-white", className)}>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-zinc-200 text-[16px] font-bold text-zinc-400">?</span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-[15px] font-bold leading-tight text-zinc-400">Supplier name</p>
          <p className="text-[12px] text-zinc-400">Supplier ID · Contact person</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-zinc-400 ring-1 ring-inset ring-zinc-200"><BadgeCheck className="h-3.5 w-3.5" /><span className="leading-tight"><span className="block text-[9.5px] font-bold uppercase tracking-wider">GSTIN</span><span className="block font-mono text-[12px] font-bold">— — —</span></span></span>
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-zinc-200/80 px-4 py-3">
        <InfoTile ghost icon={Phone} label="Phone" value="—" />
        <InfoTile ghost icon={WalletCards} label="Payment terms" value="—" />
        <InfoTile ghost icon={Mail} label="Email" value="—" className="col-span-2" />
      </div>
      <div className="flex-1 border-t border-zinc-200/80 px-4 py-3">
        <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400"><MapPin className="h-3.5 w-3.5" />Supplier address</p>
        <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white/70 px-3 py-2 text-[12.5px] text-zinc-400">
          <span className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-zinc-300" />Address appears here
        </div>
      </div>
      <p className="border-t border-zinc-200/80 bg-zinc-50 px-4 py-2 text-center text-[11.5px] font-medium text-zinc-500">Choose a supplier above to fill in these details</p>
    </div>
  );
}
