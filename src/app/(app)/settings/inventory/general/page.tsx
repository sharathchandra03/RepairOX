"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Boxes, ListChecks, ShoppingCart } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { Input, Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { formatINR } from "@/lib/utils";
import { SwitchRow } from "@/components/inventory/choice-chips";

const GST_RATES = [0, 5, 12, 18, 28];
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

export default function InventorySettingsPage() {
  const canEdit = useCanEdit(CAP.settings.inventorySettings);
  const { settings, updateSettings } = useStoreSettings();
  const cfg = settings.inventoryConfig;
  const [unit, setUnit] = useState(cfg.defaults.unit);
  const [gst, setGst] = useState(String(cfg.defaults.gstRate));
  const [minStock, setMinStock] = useState(cfg.defaults.minStock != null ? String(cfg.defaults.minStock) : "");
  const [maxStock, setMaxStock] = useState(cfg.defaults.maxStock != null ? String(cfg.defaults.maxStock) : "");
  const [prefix, setPrefix] = useState(cfg.defaults.skuPrefix);
  const [trackStock, setTrackStock] = useState(cfg.defaults.trackStock);
  const [poLimit, setPoLimit] = useState(settings.poApprovalLimit ? String(settings.poApprovalLimit) : "");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setUnit(cfg.defaults.unit); setGst(String(cfg.defaults.gstRate));
    setMinStock(cfg.defaults.minStock != null ? String(cfg.defaults.minStock) : "");
    setMaxStock(cfg.defaults.maxStock != null ? String(cfg.defaults.maxStock) : "");
    setPrefix(cfg.defaults.skuPrefix);
    setTrackStock(cfg.defaults.trackStock);
  }, [cfg]);
  useEffect(() => { setPoLimit(settings.poApprovalLimit ? String(settings.poApprovalLimit) : ""); }, [settings.poApprovalLimit]);

  const min = numOrNull(minStock), max = numOrNull(maxStock), po = numOrNull(poLimit);
  const bad = (n: number | null) => n !== null && (!Number.isFinite(n) || n < 0);
  const errors = {
    min: bad(min) ? "Enter 0 or more." : "",
    max: bad(max) ? "Enter 0 or more." : min !== null && max !== null && max > 0 && max < min ? "Maximum must be at least the minimum." : "",
    po: bad(po) ? "Enter an amount of 0 or more." : "",
  };
  const hasError = Object.values(errors).some(Boolean);

  const save = () => {
    if (hasError) { toast.error("Fix the highlighted fields first"); return; }
    setSaving(true);
    updateSettings({
      inventoryConfig: { ...cfg, defaults: { unit, gstRate: Number(gst), minStock: min, maxStock: max, skuPrefix: prefix.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6), trackStock } },
      poApprovalLimit: po && po > 0 ? po : null,
    });
    toast.success("Inventory settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Inventory", href: "/settings/inventory/general" }, { label: "Inventory Settings" }]}
      title="Inventory Settings"
      description="Defaults for new items and the approval rule for purchase orders."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection title="New item defaults" description="Pre-filled on Add Item. The person adding the item can still change every value." icon={Boxes}>
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Label>Unit of measure <InfoHint>How a new item is counted. Choose from Item Lists, where you can add more units.</InfoHint></Label>
            <Select className="mt-1.5 h-[34px]" value={unit} onChange={(e) => setUnit(e.target.value)} options={cfg.units.map((u) => ({ label: u, value: u }))} />
          </div>
          <div>
            <Label>GST rate <InfoHint>Tax % pre-filled on the selling price of a new item.</InfoHint></Label>
            <Select className="mt-1.5 h-[34px]" value={gst} onChange={(e) => setGst(e.target.value)} options={GST_RATES.map((r) => ({ label: `${r}%`, value: String(r) }))} />
          </div>
          <div>
            <Label>SKU prefix <InfoHint>Used when the system generates a SKU. With RX the next SKU looks like RX-0421. Leave empty to use the first letters of the item name.</InfoHint></Label>
            <Input className="mt-1.5" value={prefix} maxLength={6} onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder="e.g. RX" />
            <p className="mt-1 text-[11.5px] text-muted-foreground">Example: <span className="font-mono font-semibold">{(prefix || "ITM")}-0421</span></p>
          </div>
          <div>
            <Label>Minimum stock <InfoHint>The reorder level. An item at or below this shows as Low stock.</InfoHint></Label>
            <Input className="mt-1.5" type="number" min={0} inputMode="numeric" value={minStock} onChange={(e) => setMinStock(e.target.value)} placeholder="0" />
            {errors.min && <p className="mt-1 text-[11.5px] text-rose-600">{errors.min}</p>}
          </div>
          <div>
            <Label>Maximum stock <InfoHint>Above this an item counts as overstocked. Leave empty for no limit.</InfoHint></Label>
            <Input className="mt-1.5" type="number" min={0} inputMode="numeric" value={maxStock} onChange={(e) => setMaxStock(e.target.value)} placeholder="0" />
            {errors.max && <p className="mt-1 text-[11.5px] text-rose-600">{errors.max}</p>}
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="Purchase orders" description="Who has to approve a purchase order before it is sent to the supplier." icon={ShoppingCart}>
        <div className="max-w-sm">
          <Label>Approval needed above <InfoHint>A purchase order whose total is above this amount must be approved by someone other than the person who made it. Leave empty for no approval step.</InfoHint></Label>
          <div className="relative mt-1.5">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-muted-foreground">₹</span>
            <Input className="pl-7" type="number" min={0} inputMode="numeric" value={poLimit} onChange={(e) => setPoLimit(e.target.value)} placeholder="No approval step" />
          </div>
          {errors.po ? <p className="mt-1 text-[11.5px] text-rose-600">{errors.po}</p>
            : <p className="mt-1 text-[11.5px] text-muted-foreground">{po && po > 0 ? `Orders above ${formatINR(po)} need approval.` : "Every order can be sent without approval."}</p>}
        </div>
      </SettingsSection>

      <Link href="/settings/inventory/lists" className="group flex items-center gap-4 rounded-xl border border-border bg-card px-5 py-4 transition hover:border-[#4361EE]/40 hover:shadow-card">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#EEF1FD] text-[#4361EE]"><ListChecks className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Item lists</span>
          <span className="block text-[12px] text-muted-foreground">Item types, units, qualities, colours and the reasons used for loss and damage.</span>
        </span>
        <ArrowRight className="h-4 w-4 text-[#4361EE] transition-transform group-hover:translate-x-0.5" />
      </Link>
    </SettingsPage>
  );
}
