"use client";
/* Print the labels for everything a document brought into stock (a purchase, a goods receipt, an opening balance).
   One label per Unit ID, grouped across every item on the document. Opens straight after the stock is added so the
   labels are at hand. Single-item printing stays in print-labels-dialog.tsx. */
import { useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStoreSettings } from "@/lib/store-settings";
import { Label } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { ChoiceChips } from "@/components/inventory/choice-chips";
import { LABEL_SIZES, labelCss, labelHtml, printLabels, type ItemLabel, type LabelLayout, type LabelSize } from "@/lib/item-label";
import { useStore } from "@/lib/store";
import { useInventoryOps } from "@/lib/inventory-ops-context";

/** Units that arrived on a document. `receivedDoc` is the document id (e.g. GRN-0012, or "Opening stock"). */
export function useReceiptUnits(docIds: string | string[] | null | undefined) {
  const { serials } = useInventoryOps();
  const { inventory } = useStore();
  return useMemo(() => {
    const ids = new Set((Array.isArray(docIds) ? docIds : docIds ? [docIds] : []).filter(Boolean));
    if (ids.size === 0) return { labels: [] as ItemLabel[], items: 0, units: 0 };
    const byItem = new Map<string, typeof serials>();
    for (const s of serials) if (s.unitCode && ids.has(s.receivedDoc)) byItem.set(s.itemId, [...(byItem.get(s.itemId) ?? []), s]);
    const labels: ItemLabel[] = [];
    for (const [itemId, list] of byItem) {
      const it = inventory.find((i) => i.id === itemId);
      const model = it?.brandModel?.trim() || it?.name || itemId;
      [...list].sort((a, b) => (a.unitCode ?? "").localeCompare(b.unitCode ?? "")).forEach((u, i) => labels.push({ skuId: itemId, model, itemId: u.unitCode ?? itemId, barcode: u.unitCode ?? itemId, caption: `${i + 1}/${list.length}` }));
    }
    return { labels, items: byItem.size, units: labels.length };
  }, [serials, inventory, docIds]);
}

export function PrintReceiptLabelsDialog({ open, onClose, docIds, title = "Print labels" }: { open: boolean; onClose: () => void; docIds: string | string[]; title?: string }) {
  const { labels, items, units } = useReceiptUnits(docIds);
  const { settings } = useStoreSettings();
  const [size, setSize] = useState<LabelSize>(settings.inventoryConfig.labels.size);
  const [layout, setLayout] = useState<LabelLayout>(settings.inventoryConfig.labels.layout);
  const css = useMemo(() => labelCss(size, ".rox-prev .rox-lbl"), [size]);
  const sz = LABEL_SIZES.find((s) => s.value === size)!;
  function print() {
    if (!printLabels(labels, size, layout)) toast.error("The print window was blocked. Allow pop-ups for this site and try again.");
    else onClose();
  }
  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title={title}
      subtitle={units ? `${units} label${units === 1 ? "" : "s"} · ${items} item${items === 1 ? "" : "s"}` : "No unit IDs yet"}
      icon={Printer}
      width="max-w-3xl"
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Close</Button><Button className="gap-2" disabled={units === 0} onClick={print}><Printer className="h-4 w-4" />Print {units} label{units === 1 ? "" : "s"}</Button></div>}
    >
      {units === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">No unit IDs were created for this document. Only parts that arrive as stock get unit IDs.</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-[minmax(260px,1fr)_auto]">
          <div className="min-w-0 space-y-4">
            <div className="space-y-1.5"><Label>Label size</Label><ChoiceChips ariaLabel="Label size" value={size} onChange={setSize} options={LABEL_SIZES.map((s) => ({ label: s.label, value: s.value }))} /></div>
            <div className="space-y-1.5"><Label>Paper</Label><ChoiceChips ariaLabel="Paper" value={layout} onChange={setLayout} options={[{ label: "Label roll", value: "roll" }, { label: "A4 sheet", value: "sheet" }]} /></div>
            <p className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">One label for every piece that came in, each with its own Unit ID in the barcode. Choose your label printer in the print window and set margins to none.</p>
          </div>
          <div className="flex flex-col items-center gap-2 md:border-l md:border-border md:pl-6">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preview</p>
            <div className="rox-prev rounded-xl bg-muted/40 p-4" style={{ width: `${sz.w * 3.78 * 1.5 + 32}px` }}>
              <style>{css}</style>
              <div style={{ transform: "scale(1.5)", transformOrigin: "top left", width: `${sz.w}mm`, height: `${sz.h}mm`, marginBottom: `${sz.h * 3.78 * 0.5}px` }} dangerouslySetInnerHTML={{ __html: labels[0] ? labelHtml(labels[0]) : "" }} />
            </div>
          </div>
        </div>
      )}
    </RoxCenteredForm>
  );
}
