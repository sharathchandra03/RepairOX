"use client";
/* Purchasing document page layout: the document and its editing on the left (half the page), a live print
   preview of the same document on the right (half the page). The preview renders the exact A4 used by the
   print page, scaled to fit, so what you see here is what prints. Below lg it stacks. */
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InventoryDocA4, inventoryDocTitle } from "@/components/inventory/inventory-doc-print";
import { PurchaseReturnNoteA4 } from "@/components/inventory/vendor-return/return-note";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useStoreSettings } from "@/lib/store-settings";
import { printUrlFor } from "@/lib/direct-purchase";
import type { InvDoc } from "@/lib/inventory-ops";
const A4_PX = 794; // 210mm at 96dpi
export const hasPrintPreview = (doc: Pick<InvDoc, "type">): boolean => doc.type === "purchase_order" || doc.type === "grn" || doc.type === "vendor_return";
function PreviewPane({ doc }: { doc: InvDoc }) {
  const { vendors } = useInventoryOps();
  const { settings } = useStoreSettings();
  const boxRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [h, setH] = useState(0);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const measure = () => {
      if (boxRef.current) setScale(boxRef.current.clientWidth / A4_PX);
      if (pageRef.current) setH(pageRef.current.offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (boxRef.current) ro.observe(boxRef.current);
    if (pageRef.current) ro.observe(pageRef.current);
    return () => ro.disconnect();
  }, [doc]);
  const vendor = vendors.find((v) => v.name === doc.party);
  const title = doc.type === "vendor_return" ? "Purchase return note" : inventoryDocTitle(doc);
  return (
    <div className="rounded-2xl border-[1.5px] border-border bg-card p-2.5 shadow-card">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Print preview</p>
          <p className="truncate text-[13px] font-semibold" title={title}>{title}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex items-center overflow-hidden rounded-full border border-border bg-card">
            <button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, +(z - 0.25).toFixed(2)))} className="grid h-7 w-7 place-items-center text-muted-foreground hover:bg-[#EEF1FD] hover:text-[#4361EE] disabled:opacity-40"><Minus className="h-3.5 w-3.5" /></button>
            <span className="w-11 text-center text-[11px] font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>
            <button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoom >= 2} onClick={() => setZoom((z) => Math.min(2, +(z + 0.25).toFixed(2)))} className="grid h-7 w-7 place-items-center text-muted-foreground hover:bg-[#EEF1FD] hover:text-[#4361EE] disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
          </div>
        <Button size="sm" variant="outline" className="shrink-0 gap-1.5" onClick={() => window.open(`${printUrlFor(doc.id)}?auto=1`, "_blank")}><Printer className="h-3.5 w-3.5" />Print</Button>
        </div>
      </div>
      <div ref={boxRef} className="overflow-hidden rounded-lg bg-zinc-100" style={{ height: h ? h * scale * zoom : undefined, overflowX: zoom > 1 ? "auto" : "hidden" }}>
        <div ref={pageRef} style={{ width: A4_PX, transform: `scale(${scale * zoom})`, transformOrigin: "top left" }}>
          {doc.type === "vendor_return" ? <PurchaseReturnNoteA4 doc={doc} settings={settings} vendor={vendor} /> : <InventoryDocA4 doc={doc} settings={settings} vendor={vendor} />}
        </div>
      </div>
    </div>
  );
}
export function DocSplitLayout({ doc, children }: { doc: InvDoc; children: React.ReactNode }) {
  if (!hasPrintPreview(doc)) return <>{children}</>;
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-6">{children}</div>
      <aside className="min-w-0 lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] lg:overflow-y-auto rox-rail-scroll"><PreviewPane doc={doc} /></aside>
    </div>
  );
}
/** The utility rail inside a split page is a normal stacked block (the preview owns the right column). */
export function RailStack({ doc, children, Pinned }: { doc: InvDoc; children: React.ReactNode; Pinned: React.ComponentType<{ children: React.ReactNode }> }) {
  return hasPrintPreview(doc) ? <div className="space-y-6">{children}</div> : <Pinned>{children}</Pinned>;
}
