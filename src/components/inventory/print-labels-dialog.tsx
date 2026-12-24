"use client";
/* Print labels for one SKU: a label per unit (each with its own Unit ID), or plain
   SKU labels. Shows exactly what will be printed. */
import { useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStoreSettings } from "@/lib/store-settings";
import { Input, Label } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { ChoiceChips } from "@/components/inventory/choice-chips";
import { LABEL_SIZES, labelCss, labelHtml, printLabels, type ItemLabel, type LabelLayout, type LabelSize } from "@/lib/item-label";
import type { Serial } from "@/lib/inventory-ops";
import type { InventoryItem } from "@/lib/inventory-data";

type Scope = "units" | "selected" | "sku";

export function PrintLabelsDialog({
  open, onClose, item, units, selected,
}: {
  open: boolean;
  onClose: () => void;
  item: InventoryItem;
  /** Every unit of the SKU. */
  units: Serial[];
  /** Units the user ticked / clicked, when printing from the table. */
  selected?: Serial[];
}) {
  const inStock = useMemo(() => units.filter((u) => u.status === "in_stock" && u.unitCode), [units]);
  const [scope, setScope] = useState<Scope>(selected && selected.length ? "selected" : inStock.length ? "units" : "sku");
  const { settings } = useStoreSettings();
  const [size, setSize] = useState<LabelSize>(settings.inventoryConfig.labels.size);
  const [layout, setLayout] = useState<LabelLayout>(settings.inventoryConfig.labels.layout);
  const [copies, setCopies] = useState("1");

  const model = item.brandModel?.trim() || item.name;
  const labels = useMemo<ItemLabel[]>(() => {
    if (scope === "sku") {
      const n = Math.max(1, Math.min(200, Math.floor(Number(copies) || 1)));
      return Array.from({ length: n }, () => ({ skuId: item.id, model, itemId: item.itemCode || item.id, barcode: item.barcode || item.id }));
    }
    const list = scope === "selected" ? (selected ?? []) : inStock;
    return list.map((u, i) => ({ skuId: item.id, model, itemId: u.unitCode || item.id, barcode: u.unitCode || item.id, caption: `${i + 1}/${list.length}` }));
  }, [scope, selected, inStock, item, model, copies]);

  const css = useMemo(() => labelCss(size, ".rox-prev .rox-lbl"), [size]);
  const sz = LABEL_SIZES.find((s) => s.value === size)!;
  const scopes: { label: string; value: Scope }[] = [
    ...(selected && selected.length ? [{ label: `Selected (${selected.length})`, value: "selected" as Scope }] : []),
    ...(inStock.length ? [{ label: `All in-stock units (${inStock.length})`, value: "units" as Scope }] : []),
    { label: "SKU label", value: "sku" },
  ];

  function print() {
    if (!printLabels(labels, size, layout)) toast.error("The print window was blocked. Allow pop-ups for this site and try again.");
    else onClose();
  }

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title="Print labels"
      subtitle={`${item.name} · ${item.id}`}
      icon={Printer}
      width="max-w-3xl"
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button className="gap-2" disabled={labels.length === 0} onClick={print}><Printer className="h-4 w-4" />Print {labels.length} label{labels.length === 1 ? "" : "s"}</Button></div>}
    >
      <div className="grid gap-6 md:grid-cols-[minmax(260px,1fr)_auto]">
        <div className="min-w-0 space-y-4">
          <div className="space-y-1.5"><Label>What to print</Label><ChoiceChips ariaLabel="What to print" value={scope} onChange={setScope} options={scopes} /></div>
          {scope === "sku" && (
            <div className="w-28 space-y-1.5"><Label>Copies</Label><Input type="number" inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value)} /></div>
          )}
          <div className="space-y-1.5"><Label>Label size</Label><ChoiceChips ariaLabel="Label size" value={size} onChange={setSize} options={LABEL_SIZES.map((s) => ({ label: s.label, value: s.value }))} /></div>
          <div className="space-y-1.5"><Label>Paper</Label><ChoiceChips ariaLabel="Paper" value={layout} onChange={setLayout} options={[{ label: "Label roll", value: "roll" }, { label: "A4 sheet", value: "sheet" }]} /></div>
          {inStock.length === 0 && scope !== "sku" && <p className="text-[12.5px] text-amber-700">No units to print yet. Create unit IDs first, or print a SKU label.</p>}
          <p className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">Label roll prints one label per page; A4 sheet fits many per page. The barcode on a unit label holds its Unit ID. Choose your label printer in the print window and set margins to none.</p>
        </div>
        <div className="flex flex-col items-center gap-2 md:border-l md:border-border md:pl-6">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preview</p>
          <div className="rox-prev rounded-xl bg-muted/40 p-4" style={{ width: `${sz.w * 3.78 * 1.5 + 32}px` }}>
            <style>{css}</style>
            <div style={{ transform: "scale(1.5)", transformOrigin: "top left", width: `${sz.w}mm`, height: `${sz.h}mm`, marginBottom: `${sz.h * 3.78 * 0.5}px` }} dangerouslySetInnerHTML={{ __html: labels[0] ? labelHtml(labels[0]) : "" }} />
          </div>
        </div>
      </div>
    </RoxCenteredForm>
  );
}
