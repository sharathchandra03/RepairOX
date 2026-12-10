"use client";
/* Suppliers of ONE SKU. A part can be bought from several vendors, each with its
   own part number, agreed cost and lead time; one is marked preferred (its name is
   mirrored to the item's `vendor` label). Cost is shown only to roles that may see
   cost. Vendors come from the vendor register, but a new name can be typed too. */
import { useMemo, useState } from "react";
import { Plus, Star, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { InlineCombo } from "@/components/inventory/inline-combo";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import type { ItemSupplier } from "@/lib/inventory-ops";
import { cn } from "@/lib/utils";

export const newSupplierDraft = (preferred: boolean): ItemSupplier => ({
  id: crypto.randomUUID(), itemId: "", vendorId: "", vendorName: "", supplierSku: "", isPreferred: preferred, notes: "",
});

export function ItemSuppliersEditor({
  value, onChange, canSeeCost, canEditCost, disabled,
}: {
  value: ItemSupplier[];
  onChange: (next: ItemSupplier[]) => void;
  canSeeCost: boolean;
  canEditCost: boolean;
  disabled?: boolean;
}) {
  const { vendors } = useInventoryOps();
  const [extra, setExtra] = useState<string[]>([]);
  const names = useMemo(() => [...new Set([...vendors.filter((v) => v.active).map((v) => v.name), ...extra, ...value.map((v) => v.vendorName).filter(Boolean)])].sort((a, b) => a.localeCompare(b)), [vendors, extra, value]);

  // With no suppliers yet, show one blank row in the table. It only becomes a real row once something is entered.
  const [blank] = useState(() => newSupplierDraft(true));
  const rows = value.length ? value : [blank];
  const patch = (id: string, p: Partial<ItemSupplier>) => onChange(rows.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const setPreferred = (id: string) => onChange(rows.map((s) => ({ ...s, isPreferred: s.id === id })));
  const remove = (id: string) => {
    const next = value.filter((s) => s.id !== id);
    if (next.length && !next.some((s) => s.isPreferred)) next[0] = { ...next[0], isPreferred: true };
    onChange(next);
  };
  const pickVendor = (id: string, name: string) => {
    const v = vendors.find((x) => x.name === name);
    patch(id, { vendorName: name, vendorId: v?.id ?? "", leadTimeDays: v?.leadTimeDays });
  };
  const dupes = new Set(value.map((s) => s.vendorName.trim().toLowerCase()).filter((n, i, a) => n && a.indexOf(n) !== i));

  return (
    <div className="flex flex-1 flex-col gap-3">
      {(
        <div className="overflow-hidden rounded-xl border border-border">
          <div className={cn("hidden gap-2 bg-[#EEF1FD] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE] sm:grid", canSeeCost ? "grid-cols-[1fr_130px_96px_72px_56px]" : "grid-cols-[1fr_150px_72px_56px]")}>
            <span>Supplier</span><span>Their part no.</span>{canSeeCost && <span>Cost (₹)</span>}<span>Lead (days)</span><span className="text-center">Main</span>
          </div>
          <div className="divide-y divide-border">
            {rows.map((s) => (
              <div key={s.id} className={cn("grid items-center gap-2 px-3 py-3.5 sm:grid-cols-[var(--cols)]")} style={{ ["--cols" as string]: canSeeCost ? "1fr 130px 96px 72px 56px" : "1fr 150px 72px 56px" }}>
                <div className="flex min-w-0 items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <InlineCombo value={s.vendorName} onChange={(v) => pickVendor(s.id, v)} options={names} onCreate={(n) => { setExtra((e) => [n, ...e]); pickVendor(s.id, n); }} placeholder="Select or add supplier" createLabel="Add supplier" invalid={dupes.has(s.vendorName.trim().toLowerCase())} />
                  </div>
                </div>
                <Input value={s.supplierSku} onChange={(e) => patch(s.id, { supplierSku: e.target.value })} placeholder="Part no." disabled={disabled} className="font-mono" />
                {canSeeCost && (
                  <Input type="number" inputMode="decimal" value={s.unitCost ?? ""} onChange={(e) => patch(s.id, { unitCost: e.target.value === "" ? undefined : Number(e.target.value) })} placeholder="0" disabled={disabled || !canEditCost} />
                )}
                <Input type="number" inputMode="numeric" value={s.leadTimeDays ?? ""} onChange={(e) => patch(s.id, { leadTimeDays: e.target.value === "" ? undefined : Number(e.target.value) })} placeholder="—" disabled={disabled} />
                <div className="flex items-center justify-center gap-1">
                  <button type="button" disabled={disabled} onClick={() => setPreferred(s.id)} title={s.isPreferred ? "Main supplier" : "Make main supplier"} aria-label={s.isPreferred ? "Main supplier" : "Make main supplier"} className={cn("grid h-7 w-7 place-items-center rounded-full", s.isPreferred ? "text-amber-500" : "text-zinc-300 hover:text-amber-400")}>
                    <Star className={cn("h-4 w-4", s.isPreferred && "fill-current")} />
                  </button>
                  <button type="button" disabled={disabled} onClick={() => remove(s.id)} aria-label="Remove supplier" className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:bg-rose-50 hover:text-rose-600">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {dupes.size > 0 && <p className="text-[12px] font-medium text-rose-600">The same supplier is listed twice. Keep one row per supplier.</p>}
      {<button type="button" disabled={disabled} onClick={() => onChange([...rows, newSupplierDraft(rows.length === 0)])} className="inline-flex h-7 w-fit items-center gap-1 rounded-full bg-[#EEF1FD] px-3 text-[12px] font-semibold text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60 hover:bg-[#E3E9FC] disabled:opacity-60">
        <Plus className="h-3.5 w-3.5" /> Add supplier
      </button>}
    </div>
  );
}
