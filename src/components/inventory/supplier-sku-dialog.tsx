"use client";
/* "Multiple supplier SKUs": the part numbers each vendor uses for THIS SKU.
   Pick a supplier, type their code, Add. One supplier can have several codes.
   The codes live on the same supplier rows as cost and lead time (Suppliers
   section), and they are searchable: typing a vendor's code in inventory search
   finds our SKU. */
import { useMemo, useState } from "react";
import { Plus, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { InlineCombo } from "@/components/inventory/inline-combo";
import { newSupplierDraft } from "@/components/inventory/item-suppliers-editor";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { joinSupplierSkus, supplierSkuCodes, type ItemSupplier } from "@/lib/inventory-ops";

export function SupplierSkuDialog({
  open, onClose, value, onChange, itemSku,
}: {
  open: boolean;
  onClose: () => void;
  value: ItemSupplier[];
  onChange: (next: ItemSupplier[]) => void;
  /** Our own SKU, shown for context. */
  itemSku?: string;
}) {
  const { vendors } = useInventoryOps();
  const [vendor, setVendor] = useState("");
  const [code, setCode] = useState("");
  const [extra, setExtra] = useState<string[]>([]);
  const names = useMemo(() => [...new Set([...vendors.filter((v) => v.active).map((v) => v.name), ...extra, ...value.map((s) => s.vendorName).filter(Boolean)])].sort((a, b) => a.localeCompare(b)), [vendors, extra, value]);

  // Is this code already used by ANOTHER supplier row of this SKU? (Same code twice is harmless but pointless.)
  const clash = code.trim() && value.some((s) => supplierSkuCodes(s).some((c) => c.toLowerCase() === code.trim().toLowerCase()) && s.vendorName.toLowerCase() !== vendor.trim().toLowerCase());
  const canAdd = vendor.trim() !== "" && code.trim() !== "";

  function add() {
    if (!canAdd) return;
    const name = vendor.trim();
    const hit = value.find((s) => s.vendorName.toLowerCase() === name.toLowerCase());
    if (hit) {
      onChange(value.map((s) => (s === hit ? { ...s, supplierSku: joinSupplierSkus([...supplierSkuCodes(s), code]) } : s)));
    } else {
      const v = vendors.find((x) => x.name.toLowerCase() === name.toLowerCase());
      onChange([...value, { ...newSupplierDraft(value.length === 0), vendorName: v?.name ?? name, vendorId: v?.id ?? "", leadTimeDays: v?.leadTimeDays, supplierSku: code.trim() }]);
    }
    setCode("");
  }
  const removeCode = (s: ItemSupplier, c: string) =>
    onChange(value.map((x) => (x === s ? { ...x, supplierSku: joinSupplierSkus(supplierSkuCodes(x).filter((k) => k !== c)) } : x)));

  const rows = value.filter((s) => s.vendorName.trim() && supplierSkuCodes(s).length > 0);

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title="Multiple supplier SKUs"
      subtitle={itemSku ? `Vendor part numbers for ${itemSku}` : "Vendor part numbers for this item"}
      icon={Truck}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1.5"><Label>Supplier</Label><InlineCombo value={vendor} onChange={setVendor} options={names} onCreate={(n) => { setExtra((e) => [n, ...e]); setVendor(n); }} placeholder="Select supplier" createLabel="Add supplier" /></div>
          <div className="space-y-1.5"><Label>Supplier&apos;s SKU</Label><Input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="Enter SKU" className="font-mono" /></div>
          <Button type="button" className="h-[34px] gap-1.5" disabled={!canAdd} onClick={add}><Plus className="h-4 w-4" />Add</Button>
        </div>
        {clash && <p className="text-[12px] text-amber-700">Another supplier already uses this code for this item.</p>}

        {rows.length === 0 ? (
          <div className="rounded-xl border border-border px-4 py-5 text-center">
            <p className="text-[13.5px] font-semibold">No supplier SKU added</p>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">Select a supplier, type their SKU, then click Add.</p>
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {rows.map((s) => (
              <div key={s.id} className="flex items-start gap-3 px-3.5 py-2.5">
                <p className="w-40 shrink-0 truncate pt-0.5 text-[13px] font-semibold" title={s.vendorName}>{s.vendorName}{s.isPreferred && <span className="ml-1.5 rounded-full bg-amber-50 px-1.5 py-px text-[9.5px] font-bold uppercase text-amber-700 ring-1 ring-inset ring-amber-200">Main</span>}</p>
                <div className="flex flex-1 flex-wrap gap-1.5">
                  {supplierSkuCodes(s).map((c) => (
                    <span key={c} className="inline-flex h-6 items-center gap-1 rounded-full bg-[#EEF1FD] pl-2.5 pr-1 font-mono text-[12px] font-medium text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60">
                      {c}
                      <button type="button" aria-label={`Remove ${c}`} onClick={() => removeCode(s, c)} className="grid h-4 w-4 place-items-center rounded-full hover:bg-[#4361EE]/15"><X className="h-3 w-3" /></button>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-[12px] text-muted-foreground">Cost, lead time and the main supplier are set in the Suppliers section of the item. Typing a supplier&apos;s code in inventory search finds this item.</p>
      </div>
    </RoxCenteredForm>
  );
}
