"use client";
/* Settings → Financial → Tax & GST
   One place for tax: the GST registration printed on documents (GSTIN, HSN /
   SAC) and the GST rates offered on invoices (+ the default for new invoices).
   Replaces the old Invoice → Tax page, which now redirects here. */
import { useCallback, useEffect, useState } from "react";
import { Landmark, Plus, X } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsFields } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

/* 15 characters: 2-digit state code, 10-char PAN, entity no., Z, checksum. */
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export default function TaxSettingsPage() {
  const canEdit = useCanEdit([...CAP.settings.invoiceTax, ...CAP.settings.financial]);
  const { settings, updateSettings } = useStoreSettings();
  const [gstin, setGstin] = useState(settings.registrationNumber);
  const [hsn, setHsn] = useState(settings.hsnCode);
  const [rates, setRates] = useState<number[]>(settings.invoiceGstRates);
  const [defaultRate, setDefaultRate] = useState<number>(settings.invoiceDefaults.gstRate);
  const [newRate, setNewRate] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setGstin(settings.registrationNumber); setHsn(settings.hsnCode);
    setRates(settings.invoiceGstRates); setDefaultRate(settings.invoiceDefaults.gstRate);
  }, [settings.registrationNumber, settings.hsnCode, settings.invoiceGstRates, settings.invoiceDefaults.gstRate]);

  const gstinClean = gstin.trim().toUpperCase();
  const gstinInvalid = gstinClean !== "" && !GSTIN_RE.test(gstinClean);

  const addRate = useCallback(() => {
    const v = parseFloat(newRate);
    if (isNaN(v) || v < 0 || v > 100) { toast.error("Enter a rate between 0 and 100"); return; }
    setRates((prev) => (prev.includes(v) ? prev : [...prev, v].sort((a, b) => a - b)));
    setNewRate("");
  }, [newRate]);

  const save = () => {
    if (gstinInvalid) { toast.error("Check the GSTIN", { description: "It must be 15 characters, for example 29AABCU9603R1ZP." }); return; }
    setSaving(true);
    updateSettings({
      registrationNumber: gstinClean,
      hsnCode: hsn.trim().toUpperCase(),
      invoiceGstRates: rates,
      // The default rate lives on invoiceDefaults so there is one source of truth.
      invoiceDefaults: { ...settings.invoiceDefaults, gstRate: defaultRate },
    });
    toast.success("Tax settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  const rateOptions = [
    ...rates.map((r) => ({ label: `${r}%`, value: String(r) })),
    ...(rates.includes(defaultRate) ? [] : [{ label: `${defaultRate}%`, value: String(defaultRate) }]),
  ];
  const half = (r: number) => Math.round((r / 2) * 100) / 100;

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Financial", href: "/settings/financial/currency" }, { label: "Tax & GST" }]}
      title="Tax & GST"
      description="GST registration and invoice rates. Saved invoices keep their tax."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection title="GST Registration & Rates" description="Printed on tax invoices" icon={Landmark} tone="indigo">
        <SettingsFields cols={3}>
          <div className="space-y-1.5">
            <Label>GSTIN <InfoHint>Your 15-character GST number. Leave empty if you are not registered.</InfoHint></Label>
            <Input value={gstin} invalid={gstinInvalid} maxLength={15} className="font-mono uppercase"
              onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/\s/g, ""))} placeholder="29AABCU9603R1ZP" />
            {gstinInvalid && <p className="text-[11.5px] text-rose-600">A GSTIN has 15 characters, for example 29AABCU9603R1ZP.</p>}
          </div>
          <div className="space-y-1.5">
            <Label>HSN / SAC code <InfoHint>Printed as &quot;HSN CODE&quot; on A4 invoices and tickets. Repair services usually use SAC 998729.</InfoHint></Label>
            <Input value={hsn} maxLength={10} className="font-mono uppercase" onChange={(e) => setHsn(e.target.value.replace(/[^0-9A-Za-z]/g, ""))} placeholder="998729" />
          </div>
          <div className="space-y-1.5">
            <Label>Default rate <InfoHint>Used for new invoices. One GST rate per invoice, split equally into SGST and CGST (18% becomes 9% + 9%).</InfoHint></Label>
            <Select value={String(defaultRate)} onChange={(e) => setDefaultRate(Number(e.target.value))} options={rateOptions} />
          </div>
        </SettingsFields>
        <div className="mt-3 border-t pt-3">
          <Label>Quick-pick GST rates <InfoHint>Shown on the invoice pricing step. A custom rate is always available too.</InfoHint></Label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {rates.map((rate) => (
              <span key={rate} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-amber-50 pl-3 pr-1 text-[12px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                {rate}%
                <span className="text-[10.5px] font-medium text-amber-700/80">({half(rate)} + {half(rate)})</span>
                {canEdit && (
                  <button type="button" onClick={() => setRates((p) => p.filter((r) => r !== rate))}
                    className="grid h-5 w-5 place-items-center rounded-full text-amber-700 transition hover:bg-rose-100 hover:text-rose-600" aria-label={`Remove ${rate}% rate`}>
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
            {rates.length === 0 && <p className="text-[13px] text-muted-foreground">No preset rates. Add one.</p>}
            <div className="ml-1 w-24">
              <Input type="number" min={0} max={100} step="0.01" value={newRate} placeholder="e.g. 28" aria-label="New GST rate"
                onChange={(e) => setNewRate(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addRate(); }} />
            </div>
            <Button size="sm" className="h-8 rounded-full" onClick={addRate} disabled={!newRate}><Plus className="h-3.5 w-3.5" /> Add</Button>
          </div>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
