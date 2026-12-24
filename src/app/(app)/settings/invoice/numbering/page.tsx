"use client";

import { useState, useCallback } from "react";
import { Hash } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsNote, SettingsFields } from "@/components/settings/settings-page";
import { Input, Label } from "@/components/ui/input";
import { useStoreSettings, type InvoiceNumberingConfig } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { cn } from "@/lib/utils";

function preview(cfg: InvoiceNumberingConfig): string {
  return `${cfg.prefix}${String(cfg.startNumber).padStart(cfg.digits, "0")}`;
}

export default function InvoiceNumberingSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.invoiceNumbering);
  const { settings, updateSettings } = useStoreSettings();
  const [numbering, setNumbering] = useState(settings.invoiceNumbering);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const update = useCallback(
    (series: "retail" | "business", key: keyof InvoiceNumberingConfig, value: string | number) => {
      setNumbering((n) => ({ ...n, [series]: { ...n[series], [key]: value } }));
    },
    []
  );

  const validate = (): boolean => {
    const errs: string[] = [];
    if (!numbering.retail.prefix.trim()) errs.push("Retail prefix cannot be empty.");
    if (!numbering.business.prefix.trim()) errs.push("Business prefix cannot be empty.");
    if (numbering.retail.prefix.trim() === numbering.business.prefix.trim())
      errs.push("Retail and Business prefixes must be different so the two series stay independent.");
    if (numbering.retail.digits < 1 || numbering.retail.digits > 8) errs.push("Retail digit length must be 1–8.");
    if (numbering.business.digits < 1 || numbering.business.digits > 8) errs.push("Business digit length must be 1–8.");
    setErrors(errs);
    return errs.length === 0;
  };

  const handleSave = useCallback(() => {
    if (!validate()) return;
    setSaving(true);
    updateSettings({ invoiceNumbering: numbering });
    setTimeout(() => setSaving(false), 400);
  }, [numbering, updateSettings]);

  return (
    <SettingsPage
      breadcrumbs={[
        { label: "Invoice", href: "/settings/invoice/general" },
        { label: "Numbering" },
      ]}
      title="Invoice Numbering"
      description="Independent numbering series for Retail and Business invoices."
      onSave={handleSave}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsNote tone="warn">
        Changes affect new invoices only. The next number continues from the highest existing one in each series; the start number applies only to an empty series.
      </SettingsNote>
      {errors.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5">
          {errors.map((e, i) => (
            <p key={i} className="text-[12.5px] text-rose-700">{e}</p>
          ))}
        </div>
      )}
      <SettingsSection title="Invoice Series" description="Retail and Business are numbered separately" icon={Hash} tone="indigo">
        <div className="space-y-3">
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5B6BB5]">Retail · individuals and walk-ins</p>
            <NumberingFields cfg={numbering.retail} onChange={(k, v) => update("retail", k, v)} tone="indigo" />
          </div>
          <div className="border-t pt-3">
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5B6BB5]">Business · companies with GST billing</p>
            <NumberingFields cfg={numbering.business} onChange={(k, v) => update("business", k, v)} tone="emerald" />
          </div>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}

function NumberingFields({
  cfg,
  onChange,
  tone,
}: {
  cfg: InvoiceNumberingConfig;
  onChange: (key: keyof InvoiceNumberingConfig, value: string | number) => void;
  tone: "indigo" | "emerald";
}) {
  const toneClasses = tone === "indigo" ? "border-indigo-200 bg-indigo-50/40" : "border-emerald-200 bg-emerald-50/40";
  return (
    <SettingsFields cols={4}>
      <div className="space-y-1.5">
        <Label>Prefix</Label>
        <Input value={cfg.prefix} onChange={(e) => onChange("prefix", e.target.value)} placeholder="INV" />
      </div>
      <div className="space-y-1.5">
        <Label>Start number</Label>
        <Input
          type="number"
          min={1}
          value={cfg.startNumber}
          onChange={(e) => onChange("startNumber", Math.max(1, parseInt(e.target.value) || 1))}
        />
      </div>
      <div className="space-y-1.5">
        <Label>Digits</Label>
        <Input
          type="number"
          min={1}
          max={8}
          value={cfg.digits}
          onChange={(e) => onChange("digits", Math.max(1, Math.min(8, parseInt(e.target.value) || 3)))}
        />
      </div>
      <div className="space-y-1.5">
        <Label>Preview</Label>
        <div className={cn("flex h-[34px] items-center justify-center rounded-lg border font-display text-[14px] font-bold tracking-tight", toneClasses)}>{preview(cfg)}</div>
      </div>
    </SettingsFields>
  );
}
