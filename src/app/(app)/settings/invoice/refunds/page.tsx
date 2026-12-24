"use client";

import { useState, useCallback } from "react";
import { RotateCcw, Plus, X } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsSwitchRow, SettingsFields } from "@/components/settings/settings-page";
import { Input, Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { cn } from "@/lib/utils";
import { RETURN_DISPOSITION_LABEL, type ReturnDisposition } from "@/lib/mock-data";

/**
 * Settings → Invoice → Refunds (structured refund_config).
 *
 * The free-text Refund Policy (Store Information) is unchanged and still prints
 * on documents. This page edits the OPERATIONAL config the refund flow consumes:
 * the reason list, partial-refund toggle and the default
 * disposition for returned items. Payment methods reuse the Payment settings
 * list (no second list). Gated by CAP.settings.financial (view-vs-edit honoured
 * by SettingsPage's canEdit).
 */
export default function InvoiceRefundSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.financial);
  const { settings, updateSettings } = useStoreSettings();
  const [reasons, setReasons] = useState<string[]>(settings.refundConfig.reasons);
    const [allowPartial, setAllowPartial] = useState(settings.refundConfig.allowPartial);
  const [restockDefault, setRestockDefault] = useState<ReturnDisposition>(settings.refundConfig.restockDefault);
  const [newReason, setNewReason] = useState("");
  const [saving, setSaving] = useState(false);

  const addReason = useCallback(() => {
    const v = newReason.trim();
    if (!v) return;
    setReasons((prev) => (prev.some((r) => r.toLowerCase() === v.toLowerCase()) ? prev : [...prev, v]));
    setNewReason("");
  }, [newReason]);

  const removeReason = useCallback((reason: string) => {
    setReasons((prev) => prev.filter((r) => r !== reason));
  }, []);

  const handleSave = useCallback(() => {
    setSaving(true);
    updateSettings({
      refundConfig: { ...settings.refundConfig, reasons, allowPartial, restockDefault },
    });
    setTimeout(() => setSaving(false), 400);
  }, [settings.refundConfig, reasons, allowPartial, restockDefault, updateSettings]);

  const dispositionOptions = (Object.keys(RETURN_DISPOSITION_LABEL) as ReturnDisposition[]).map((d) => ({
    label: RETURN_DISPOSITION_LABEL[d],
    value: d,
  }));

  return (
    <SettingsPage
      breadcrumbs={[
        { label: "Invoice", href: "/settings/invoice/general" },
        { label: "Refunds" },
      ]}
      title="Refunds"
      description="Reasons and defaults for processing refunds."
      onSave={handleSave}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection
        title="Refund Rules"
        description="Reason is always required"
        icon={RotateCcw}
        tone="emerald"
      >
        <SettingsFields cols={2} className="items-end">
          <div className="space-y-1.5">
            <Label>Default disposition <InfoHint>The disposition proposed when a returned item is recorded. Restock increases saleable stock only when authorised and confirmed, valued at cost.</InfoHint></Label>
            <Select
              value={restockDefault}
              onChange={(e) => setRestockDefault(e.target.value as ReturnDisposition)}
              options={dispositionOptions}
            />
          </div>
          <SettingsSwitchRow
            title="Allow partial refunds"
            description="Refund less than the remaining balance"
            checked={allowPartial}
            onChange={setAllowPartial}
          />
        </SettingsFields>
        <div className="mt-3 border-t pt-3">
          <Label>Refund reasons <InfoHint>Shown in the Reason dropdown when processing a refund. Refund methods use the Payment settings list.</InfoHint></Label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {reasons.map((reason) => (
              <span key={reason} className="inline-flex h-7 items-center gap-1 rounded-full bg-[#EEF1FD] pl-3 pr-1 text-[12px] font-medium text-[#3347B8] ring-1 ring-inset ring-[#B3BFF6]">
                {reason}
                <button
                  onClick={() => removeReason(reason)}
                  className="grid h-5 w-5 place-items-center rounded-full text-[#3347B8]/70 transition hover:bg-rose-100 hover:text-rose-600"
                  title={`Remove ${reason}`}
                  aria-label={`Remove ${reason}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {reasons.length === 0 && (
              <p className="text-[13px] text-muted-foreground">No refund reasons. Add one.</p>
            )}
          </div>
          <div className="mt-2 flex max-w-sm items-center gap-2">
            <Input
              type="text"
              value={newReason}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewReason(e.target.value)}
              onKeyDown={(e: React.KeyboardEvent) => { if (e.key === "Enter") addReason(); }}
              placeholder="Add a reason (e.g. Price adjustment)"
            />
            <button
              onClick={addReason}
              className={cn(
                "inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-[#4361EE] px-3 text-[13px] font-semibold text-white transition hover:bg-[#3550d8]",
                !newReason.trim() && "opacity-50",
              )}
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
