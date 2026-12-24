"use client";
/* Settings → Financial → Currency & Format
   How money is shown across RepairOX (tables, dashboards, KPI cards, prints).
   Every formatINR()/formatMoney() call follows this setting live. */
import { useEffect, useState } from "react";
import { Coins, Eye } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsNote } from "@/components/settings/settings-page";
import { Label, Select } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/ui/tabs";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings, type CurrencyCode } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { formatMoneyWith } from "@/lib/utils";

const CURRENCIES: { label: string; value: CurrencyCode }[] = [
  { label: "Indian Rupee (₹ INR)", value: "INR" },
  { label: "US Dollar ($ USD)", value: "USD" },
  { label: "UAE Dirham (AED)", value: "AED" },
  { label: "British Pound (£ GBP)", value: "GBP" },
  { label: "Euro (€ EUR)", value: "EUR" },
];
const SAMPLES = [499, 12850, 1245000.5];

export default function CurrencySettingsPage() {
  const canEdit = useCanEdit(CAP.settings.financial);
  const { settings, updateSettings } = useStoreSettings();
  const [code, setCode] = useState<CurrencyCode>(settings.currencyConfig.code);
  const [decimals, setDecimals] = useState<0 | 2>(settings.currencyConfig.decimals);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setCode(settings.currencyConfig.code); setDecimals(settings.currencyConfig.decimals); }, [settings.currencyConfig]);

  const save = () => {
    setSaving(true);
    updateSettings({ currencyConfig: { code, decimals } });
    toast.success("Currency settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Financial", href: "/settings/financial/currency" }, { label: "Currency & Format" }]}
      title="Currency & Format"
      description="How amounts are shown. Stored amounts never change."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection title="Currency & Preview" description="Display only" icon={Coins} tone="emerald">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Currency <InfoHint>Changes the symbol and number grouping only. It does not convert amounts.</InfoHint></Label>
            <Select value={code} onChange={(e) => setCode(e.target.value as CurrencyCode)} options={CURRENCIES} />
          </div>
          <div className="space-y-1.5">
            <Label>Decimal places <InfoHint>Whole amounts (₹1,250) or with paise / cents (₹1,250.00).</InfoHint></Label>
            <div>
              <SegmentedTabs size="sm" value={String(decimals)} onChange={(v) => setDecimals(v === "2" ? 2 : 0)}
                options={[{ label: "Whole (1,250)", value: "0" }, { label: "Two decimals (1,250.00)", value: "2" }]} />
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#5B6BB5]"><Eye className="h-3 w-3" /> Preview</span>
          {SAMPLES.map((n) => (
            <span key={n} className="inline-flex h-8 items-center rounded-full border border-border bg-[#F5F7FF] px-3 font-display text-[13px] font-bold tabular-nums text-foreground">
              {formatMoneyWith(n, code, decimals)}
            </span>
          ))}
        </div>
      </SettingsSection>
      {code !== "INR" && (
        <SettingsNote tone="warn">
          GST invoices in India must show amounts in rupees. Pick another currency only if you bill outside India.
        </SettingsNote>
      )}
    </SettingsPage>
  );
}
