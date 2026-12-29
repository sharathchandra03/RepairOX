"use client";
/* Quick Expense Settings: opened from the gear on the Expenses list and on the Create Expense form.
   Numbering (own prefix + sequence) and the GST default. Categories live in Settings → Store → Expenses. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Hash, Percent, Settings2, Tag } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { SettingsSwitchRow } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { saveExpenseSettings, useExpenseSettings, type ExpenseSettings } from "@/lib/expense-store";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";

export function ExpenseSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const saved = useExpenseSettings();
  const { can } = usePermissions();
  const canEdit = allow(can, CAP.expense.edit) || allow(can, CAP.settings.financial);
  const [draft, setDraft] = useState<ExpenseSettings>(saved);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (open) setDraft(saved); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const prefixOk = !draft.prefixEnabled || /^[A-Za-z0-9_-]{1,12}$/.test(draft.prefix.trim());
  const preview = `${draft.prefix.trim() || "EXP"}-${String(Math.max(1, draft.nextNumber || 1)).padStart(4, "0")}`;

  async function save() {
    if (!canEdit || !dirty || !prefixOk) return;
    setSaving(true);
    try {
      await saveExpenseSettings(draft);
      toast.success("Expense settings saved");
      onClose();
    } catch (e) {
      toast.error("Could not save the settings", { description: e instanceof Error ? e.message : undefined });
    } finally {
      setSaving(false);
    }
  }

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      icon={Settings2}
      title="Quick Expense Settings"
      subtitle="Numbering and defaults for new expenses"
      width="max-w-lg"
      canEdit={canEdit}
      readOnlyFooter={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!dirty || !prefixOk || saving}>Save</Button>
        </div>
      }
    >
      <div className="space-y-3">
        <SettingsSwitchRow
          icon={Hash}
          title="Expense prefix & sequence number"
          description="Add your own prefix and running number for expense numbering"
          checked={draft.prefixEnabled}
          onChange={(v) => setDraft((d) => ({ ...d, prefixEnabled: v }))}
          disabled={!canEdit}
        />
        {draft.prefixEnabled && (
          <div className="grid grid-cols-2 gap-3 rounded-xl border-[1.5px] border-[#B3BFF6] bg-[#F5F7FF] p-3.5">
            <div className="space-y-1.5">
              <Label>Prefix <span className="rox-req">*</span></Label>
              <Input
                value={draft.prefix}
                maxLength={12}
                placeholder="e.g. EXP"
                invalid={!prefixOk}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, prefix: e.target.value.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase() }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Next number <InfoHint>The number the next expense gets. It goes up by one after every expense you save.</InfoHint></Label>
              <Input
                inputMode="numeric"
                value={String(draft.nextNumber || "")}
                placeholder="1"
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, nextNumber: Number(e.target.value.replace(/\D/g, "")) || 0 }))}
              />
            </div>
            <p className="col-span-2 text-[12.5px] text-muted-foreground">Next expense will be <span className="font-semibold text-foreground">{preview}</span></p>
          </div>
        )}
        <SettingsSwitchRow
          icon={Percent}
          title="Expense with GST by default"
          description="New expenses open with the GST switch on and a GST rate per item"
          checked={draft.gstDefault}
          onChange={(v) => setDraft((d) => ({ ...d, gstDefault: v }))}
          disabled={!canEdit}
        />
        <Link
          href="/settings/store/expenses"
          onClick={onClose}
          className="flex items-center gap-2 rounded-xl border-[1.5px] border-border bg-card px-3.5 py-2.5 text-[13px] font-semibold text-[#4361EE] transition hover:border-[#B3BFF6] hover:bg-[#F5F7FF]"
        >
          <Tag className="h-4 w-4" /> Manage expense categories
        </Link>
      </div>
    </RoxCenteredForm>
  );
}
