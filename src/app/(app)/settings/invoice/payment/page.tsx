"use client";

import { useState, useCallback } from "react";
import { Wallet, Plus, X } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsFields } from "@/components/settings/settings-page";
import { Input, Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { cn } from "@/lib/utils";

/** Known payment modes with friendly labels. Custom values are title-cased. */
const KNOWN_LABELS: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  bank_transfer: "Bank Transfer",
  card: "Card",
  cheque: "Cheque",
  wallet: "Wallet",
  other: "Other",
};

function labelFor(mode: string): string {
  return KNOWN_LABELS[mode] ?? mode.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function slugify(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
}

export default function InvoicePaymentSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.paymentModes);
  const { settings, updateSettings } = useStoreSettings();
  const [modes, setModes] = useState<string[]>(settings.invoicePaymentModes);
  const [defaultMode, setDefaultMode] = useState<string>(settings.invoiceDefaults.paymentMode);
  const [newMode, setNewMode] = useState("");
  const [saving, setSaving] = useState(false);

  const addMode = useCallback(() => {
    const slug = slugify(newMode);
    if (!slug) return;
    setModes((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
    setNewMode("");
  }, [newMode]);

  const removeMode = useCallback((mode: string) => {
    setModes((prev) => prev.filter((m) => m !== mode));
    setDefaultMode((d) => (d === mode ? "" : d));
  }, []);

  const move = useCallback((index: number, dir: -1 | 1) => {
    setModes((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }, []);

  const handleSave = useCallback(() => {
    setSaving(true);
    updateSettings({
      invoicePaymentModes: modes,
      invoiceDefaults: { ...settings.invoiceDefaults, paymentMode: defaultMode },
    });
    setTimeout(() => setSaving(false), 400);
  }, [modes, defaultMode, settings.invoiceDefaults, updateSettings]);

  return (
    <SettingsPage
      breadcrumbs={[
        { label: "Invoice", href: "/settings/invoice/general" },
        { label: "Payment" },
      ]}
      title="Payment"
      description="Modes offered when recording payments."
      onSave={handleSave}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection
        title="Payment Modes"
        description="Selection options only; amounts are unchanged"
        icon={Wallet}
        tone="emerald"
      >
        <div className="divide-y divide-border rounded-lg border border-border">
          {modes.map((mode, i) => (
            <div key={mode} className="flex items-center gap-3 px-3 py-1.5">
              <span className="flex flex-col text-[9px] text-muted-foreground">
                <button
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="leading-none disabled:opacity-30 hover:text-foreground"
                  aria-label="Move up"
                >▲</button>
                <button
                  onClick={() => move(i, 1)}
                  disabled={i === modes.length - 1}
                  className="leading-none disabled:opacity-30 hover:text-foreground"
                  aria-label="Move down"
                >▼</button>
              </span>
              <span className="flex-1 text-[13px] font-medium">{labelFor(mode)}</span>
              <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{mode}</code>
              <button
                onClick={() => removeMode(mode)}
                className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground transition hover:bg-rose-100 hover:text-rose-600"
                title={`Remove ${labelFor(mode)}`}
                aria-label={`Remove ${labelFor(mode)}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {modes.length === 0 && (
            <p className="px-3 py-2 text-[13px] text-muted-foreground">No payment modes. Add one below.</p>
          )}
        </div>
        <SettingsFields cols={2} className="mt-3 items-end">
          <div className="space-y-1.5">
            <Label>Add a mode</Label>
            <div className="flex items-center gap-2">
              <Input
                type="text"
                value={newMode}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewMode(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent) => { if (e.key === "Enter") addMode(); }}
                placeholder="e.g. Store Credit"
              />
              <button
                onClick={addMode}
                className={cn(
                  "inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-[#4361EE] px-3 text-[13px] font-semibold text-white transition hover:bg-[#3550d8]",
                  !newMode.trim() && "opacity-50"
                )}
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Default mode <InfoHint>Pre-selected on new invoices. Leave unset to ask each time. Removing a mode does not change invoices already recorded with it.</InfoHint></Label>
            <Select
              value={defaultMode}
              onChange={(e) => setDefaultMode(e.target.value)}
              options={[
                { label: "No default — ask each time", value: "" },
                ...modes.map((m) => ({ label: labelFor(m), value: m })),
              ]}
            />
          </div>
        </SettingsFields>
      </SettingsSection>
    </SettingsPage>
  );
}
