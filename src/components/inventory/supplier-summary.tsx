"use client";
/* Supplier details shown after a supplier is picked: identity header, contact / GST / terms pills and the
   supplier's address(es) as selectable pills (the first one is selected automatically). */
import { useEffect, useMemo } from "react";
import { BadgeCheck, CalendarClock, Mail, MapPin, Phone, ReceiptText, WalletCards, AlertCircle } from "lucide-react";
import type { Vendor } from "@/lib/inventory-ops";
import { cn } from "@/lib/utils";

/** A supplier can keep several addresses in the one address field: one per line (or separated by "|"). */
export const vendorAddresses = (v?: Vendor): string[] => (v?.address ?? "").split(/\n|\|/).map((x) => x.trim()).filter(Boolean);

function Pill({ icon: Icon, children, tone = "neutral" }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; tone?: "neutral" | "warn" | "good" }) {
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium ring-1 ring-inset",
      tone === "warn" ? "bg-amber-50 text-amber-700 ring-amber-200" : tone === "good" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-white text-foreground ring-border")}>
      <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" /><span className="truncate">{children}</span>
    </span>
  );
}

export function SupplierSummary({ vendor, address, onAddress }: { vendor: Vendor; address: string; onAddress: (a: string) => void }) {
  const addresses = useMemo(() => vendorAddresses(vendor), [vendor]);
  // Auto-select the first address when the supplier changes (or the saved one no longer belongs to this supplier).
  useEffect(() => {
    if (addresses.length && !addresses.includes(address)) onAddress(addresses[0]);
    if (!addresses.length && address) onAddress("");
  }, [vendor.id, addresses]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="overflow-hidden rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-white to-white">
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-600 text-[16px] font-bold text-white shadow-[0_8px_18px_-8px_rgba(124,58,237,0.7)]">{vendor.name.trim().charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold leading-tight">{vendor.name}</p>
          <p className="truncate text-[12px] text-muted-foreground">{[vendor.id, vendor.contactPerson].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", vendor.active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-zinc-100 text-zinc-600 ring-zinc-200")}>{vendor.active ? "Active" : "Inactive"}</span>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-violet-100 px-4 py-3">
        {vendor.phone ? <Pill icon={Phone}>{vendor.phone}</Pill> : <Pill icon={Phone} tone="warn">No phone</Pill>}
        {vendor.email && <Pill icon={Mail}>{vendor.email}</Pill>}
        {vendor.gstNumber ? <Pill icon={BadgeCheck} tone="good">GSTIN {vendor.gstNumber}</Pill> : <Pill icon={AlertCircle} tone="warn">No GSTIN</Pill>}
        {vendor.paymentTerms && <Pill icon={WalletCards}>{vendor.paymentTerms}</Pill>}
        {vendor.leadTimeDays != null && <Pill icon={CalendarClock}>{vendor.leadTimeDays} day lead time</Pill>}
      </div>
      <div className="border-t border-violet-100 px-4 py-3">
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
