/* Inventory labels. One drawing (labelHtml) feeds both the on-screen preview and
   the printed page, so what you see is what comes out of the printer.

   Layout (matches the agreed sketch, centred):
       SKU  <sku id>            ← black band
       ┌─────────────────────┐
       │  ||||| barcode |||||  │  ← scannable Code 128 of the barcode value
       └─────────────────────┘
            MODEL INFO
         [ ITEM ID  · 3 / 20 ]   ← the Unit ID, in a pill
   Black and white only, so it prints cleanly on a thermal label printer. */
import { code128Svg } from "@/lib/code128";

export type ItemLabel = {
  skuId: string;
  /** Brand · model, or the item name when there is no model. */
  model: string;
  /** The Unit ID (or the item code for a SKU-level label). */
  itemId: string;
  /** Value encoded in the barcode. Defaults to itemId. */
  barcode?: string;
  /** Small caption in the ID pill, e.g. "3 / 20". */
  caption?: string;
};

export type LabelSize = "50x30" | "40x25" | "60x40";
export type LabelLayout = "roll" | "sheet";
export const LABEL_SIZES: { value: LabelSize; label: string; w: number; h: number }[] = [
  { value: "50x30", label: "50 × 30 mm", w: 50, h: 30 },
  { value: "40x25", label: "40 × 25 mm", w: 40, h: 25 },
  { value: "60x40", label: "60 × 40 mm", w: 60, h: 40 },
];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

/** Scoped CSS for a label of the given size. All dimensions in mm so it scales with the paper. */
export function labelCss(size: LabelSize, scope = ".rox-lbl"): string {
  const s = LABEL_SIZES.find((x) => x.value === size) ?? LABEL_SIZES[0];
  const k = s.h / 30; // type scale relative to 50×30
  const f = (n: number) => `${(n * Math.min(k, 1.25)).toFixed(2)}mm`;
  return `
${scope}{box-sizing:border-box;width:${s.w}mm;height:${s.h}mm;border:0.3mm solid #111;border-radius:1.6mm;overflow:hidden;display:flex;flex-direction:column;background:#fff;color:#111;font-family:Inter,Arial,Helvetica,sans-serif;text-align:center}
${scope} .top{display:flex;align-items:center;justify-content:center;gap:1.2mm;background:#111;color:#fff;padding:${f(0.45)} 1.5mm;min-height:${f(4.4)}}
${scope} .tag{font-size:${f(1.9)};font-weight:700;letter-spacing:.25mm;border:0.2mm solid #fff;border-radius:.8mm;padding:0 .9mm;line-height:1.5}
${scope} .sku{font-size:${f(3.0)};font-weight:800;font-family:ui-monospace,Menlo,Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:${s.w - 14}mm}
${scope} .bc{flex:1;min-height:0;margin:${f(1.0)} ${f(2.0)} 0;border:0.25mm solid #111;border-radius:1mm;padding:${f(0.8)} ${f(1.2)};display:flex;align-items:stretch}
${scope} .bc svg{width:100%;height:100%;display:block}
${scope} .model{font-size:${f(2.5)};font-weight:700;margin:${f(0.9)} ${f(2)} 0;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${scope} .id{display:flex;align-items:center;justify-content:center;gap:1mm;margin:${f(0.7)} auto ${f(1.2)};font-family:ui-monospace,Menlo,Consolas,monospace;font-size:${f(2.7)};font-weight:800;border:0.25mm solid #111;border-radius:2mm;padding:0 ${f(1.8)};line-height:1.55;max-width:${s.w - 5}mm;white-space:nowrap}
${scope} .id i{font-style:normal;font-family:Inter,Arial,sans-serif;font-weight:600;font-size:${f(2.1)};border-left:0.2mm solid #111;padding-left:1mm}`;
}

/** The markup of ONE label (no <style>). */
export function labelHtml(l: ItemLabel): string {
  const bars = code128Svg(l.barcode || l.itemId || l.skuId, { height: 40 });
  return `<div class="rox-lbl"><div class="top"><span class="tag">SKU</span><span class="sku">${esc(l.skuId)}</span></div><div class="bc">${bars}</div><div class="model">${esc(l.model)}</div><div class="id"><span>${esc(l.itemId)}</span>${l.caption ? `<i>${esc(l.caption)}</i>` : ""}</div></div>`;
}

/** Open the browser print dialog with every label. `roll` = one label per page (thermal), `sheet` = A4 grid. */
export function printLabels(labels: ItemLabel[], size: LabelSize, layout: LabelLayout = "roll"): boolean {
  if (labels.length === 0 || typeof window === "undefined") return false;
  const s = LABEL_SIZES.find((x) => x.value === size) ?? LABEL_SIZES[0];
  const page = layout === "roll"
    ? `@page{size:${s.w}mm ${s.h}mm;margin:0}body{margin:0}.rox-lbl{page-break-after:always;break-after:page}.rox-lbl:last-child{page-break-after:auto;break-after:auto}`
    : `@page{size:A4;margin:8mm}body{margin:0;display:flex;flex-wrap:wrap;gap:3mm}.rox-lbl{break-inside:avoid}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Labels</title><style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${page}${labelCss(size)}</style></head><body>${labels.map(labelHtml).join("")}</body></html>`;
  const w = window.open("", "_blank", "width=720,height=560");
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  // Let the SVG lay out before the dialog opens.
  setTimeout(() => { w.print(); }, 250);
  return true;
}
