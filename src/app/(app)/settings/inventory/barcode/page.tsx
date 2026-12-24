"use client";
/* Settings → Inventory → Barcode & Labels
   Default label size and paper used by every "Print labels" dialog. Staff can
   still change them for a single print. The preview is drawn by the same code
   that prints, so it matches the printed label. */
import { useEffect, useMemo, useState } from "react";
import { Printer, ScanBarcode } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { ChoiceChips } from "@/components/inventory/choice-chips";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { LABEL_SIZES, labelCss, labelHtml, printLabels, type ItemLabel, type LabelLayout, type LabelSize } from "@/lib/item-label";

const SAMPLE: ItemLabel = { skuId: "SKU-0421", model: "iPhone 13 · OLED Screen", itemId: "U-000123", barcode: "U-000123", caption: "1 / 20" };

export default function BarcodeSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.barcode);
  const { settings, updateSettings } = useStoreSettings();
  const cfg = settings.inventoryConfig;
  const [size, setSize] = useState<LabelSize>(cfg.labels.size);
  const [layout, setLayout] = useState<LabelLayout>(cfg.labels.layout);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setSize(cfg.labels.size); setLayout(cfg.labels.layout); }, [cfg.labels.size, cfg.labels.layout]);

  const css = useMemo(() => labelCss(size, ".rox-prev .rox-lbl"), [size]);
  const sz = LABEL_SIZES.find((s) => s.value === size)!;

  const save = () => {
    setSaving(true);
    updateSettings({ inventoryConfig: { ...cfg, labels: { size, layout } } });
    toast.success("Label settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Inventory", href: "/settings/inventory/general" }, { label: "Barcode & Labels" }]}
      title="Barcode & Labels"
      description="Default label size and paper for Print labels."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection title="Default label" description="Can be changed per print" icon={ScanBarcode} tone="teal">
        <div className="grid gap-4 md:grid-cols-[minmax(260px,1fr)_auto]">
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Label size</Label>
              <ChoiceChips ariaLabel="Label size" value={size} onChange={setSize} options={LABEL_SIZES.map((s) => ({ label: s.label, value: s.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Paper <InfoHint>Label roll prints one label per page for a thermal label printer. A4 sheet fits many labels on one page.</InfoHint></Label>
              <ChoiceChips ariaLabel="Paper" value={layout} onChange={setLayout} options={[{ label: "Label roll", value: "roll" }, { label: "A4 sheet", value: "sheet" }]} />
            </div>
            <Button
              variant="outline"
              className="gap-2"
              onClick={() => { if (!printLabels([SAMPLE], size, layout)) toast.error("The print window was blocked. Allow pop-ups for this site and try again."); }}
            >
              <Printer className="h-4 w-4" /> Print a test label
            </Button>
          </div>
          <div className="flex flex-col items-center gap-2 md:border-l md:border-border md:pl-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preview</p>
            <div className="rox-prev rounded-xl bg-muted/40 p-4" style={{ width: `${sz.w * 3.78 * 1.5 + 32}px` }}>
              <style>{css}</style>
              <div style={{ transform: "scale(1.5)", transformOrigin: "top left", width: `${sz.w}mm`, height: `${sz.h}mm`, marginBottom: `${sz.h * 3.78 * 0.5}px` }} dangerouslySetInnerHTML={{ __html: labelHtml(SAMPLE) }} />
            </div>
          </div>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
