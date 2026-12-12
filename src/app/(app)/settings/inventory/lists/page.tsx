"use client";
import { useEffect, useState } from "react";
import { AlertTriangle, Boxes, Droplets, Gem, Info, Palette, Ruler } from "lucide-react";
import { SettingsPage } from "@/components/settings/settings-page";
import { InventoryListEditor } from "@/components/settings/inventory/list-editor";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { DEFAULT_INVENTORY_CONFIG, type InventoryConfig, type InventoryListKey } from "@/lib/inventory-config";

const LISTS: { key: InventoryListKey; icon: React.ComponentType<{ className?: string }>; tone: string }[] = [
  { key: "categories", icon: Boxes, tone: "bg-[#EEF1FD] text-[#4361EE]" },
  { key: "units", icon: Ruler, tone: "bg-sky-50 text-sky-600" },
  { key: "grades", icon: Gem, tone: "bg-violet-50 text-violet-600" },
  { key: "colours", icon: Palette, tone: "bg-pink-50 text-pink-600" },
  { key: "lossReasons", icon: AlertTriangle, tone: "bg-amber-50 text-amber-600" },
  { key: "damageReasons", icon: Droplets, tone: "bg-rose-50 text-rose-600" },
];

export default function InventoryListsSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.inventorySettings);
  const { settings, updateSettings } = useStoreSettings();
  const saved = settings.inventoryConfig;
  const [draft, setDraft] = useState<InventoryConfig>(saved);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(saved); }, [saved]);
  const dirty = LISTS.some(({ key }) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key]));
  const empty = LISTS.find(({ key }) => draft[key].length === 0);

  const save = () => {
    if (empty) { toast.error("A list cannot be empty", { description: "Add at least one value, or use Reset to restore the standard list." }); return; }
    setSaving(true);
    // Keep the default unit valid if it was removed from the units list.
    const unit = draft.units.includes(draft.defaults.unit) ? draft.defaults.unit : draft.units[0];
    updateSettings({ inventoryConfig: { ...draft, defaults: { ...draft.defaults, unit } } });
    toast.success("Item lists saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Inventory", href: "/settings/inventory/general" }, { label: "Item Lists" }]}
      title="Item Lists"
      description="The choices shown in the dropdowns on Add Item and Loss & Damage. Everyone in the organisation sees the same lists."
      onSave={dirty ? save : undefined}
      saving={saving}
      canEdit={canEdit}
    >
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-3 text-[12.5px] text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Removing a value only hides it from the dropdown. Items that already use it keep it and still show it. A value added from a dropdown on Add Item is added
          to the list here too, when the person has access to these settings. Brands and models are managed in the Price List catalogue.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {LISTS.map(({ key, icon, tone }) => (
          <InventoryListEditor
            key={key}
            listKey={key}
            icon={icon}
            tone={tone}
            items={draft[key]}
            defaults={DEFAULT_INVENTORY_CONFIG[key]}
            onChange={(next) => setDraft((d) => ({ ...d, [key]: next }))}
          />
        ))}
      </div>
    </SettingsPage>
  );
}
