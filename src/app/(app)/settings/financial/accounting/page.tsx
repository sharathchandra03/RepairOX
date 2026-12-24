"use client";
/* Settings → Financial → Accounting
   Decides which Daily Ledger book a payment lands in — the cash drawer or the
   bank — for every payment mode. Used when expenses, invoice refunds, supplier
   payments and manual ledger entries are posted to the Daily Ledger. */
import { useEffect, useState } from "react";
import { Banknote, Landmark, ArrowRightLeft } from "lucide-react";
import Link from "next/link";
import { SettingsPage, SettingsSection, SettingsNote } from "@/components/settings/settings-page";
import { SegmentedTabs } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings, DEFAULT_PAYMENT_ROUTING } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { cn } from "@/lib/utils";

const MODE_LABEL: Record<string, string> = {
  cash: "Cash", upi: "UPI", bank_transfer: "Bank Transfer", card: "Card", cheque: "Cheque", wallet: "Wallet", other: "Other",
};
const label = (m: string) => MODE_LABEL[m] ?? m.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function AccountingSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.financial);
  const { settings, updateSettings } = useStoreSettings();
  const [routing, setRouting] = useState(settings.paymentRouting);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setRouting(settings.paymentRouting); }, [settings.paymentRouting]);

  // Every mode the business accepts, plus cash (always present).
  const modes = Array.from(new Set(["cash", ...settings.invoicePaymentModes]));
  const account = (m: string) => routing[m] ?? (m === "cash" ? "Cash" : "Bank");
  const cashCount = modes.filter((m) => account(m) === "Cash").length;

  const save = () => {
    setSaving(true);
    updateSettings({ paymentRouting: { ...routing } });
    toast.success("Accounting settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Financial", href: "/settings/financial/currency" }, { label: "Accounting" }]}
      title="Accounting"
      description="Cash drawer or bank, per payment mode."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection
        title="Payment routing"
        description={`${cashCount} mode${cashCount === 1 ? "" : "s"} count as cash · ${modes.length - cashCount} go to the bank`}
        icon={ArrowRightLeft}
        tone="emerald"
        action={canEdit ? (
          <button type="button" onClick={() => setRouting({ ...DEFAULT_PAYMENT_ROUTING })} className="text-[11.5px] font-semibold text-[#4361EE] hover:underline">
            Reset to default
          </button>
        ) : undefined}
        bodyClassName="p-0"
      >
        <ul className="divide-y divide-border">
          {modes.map((m) => {
            const a = account(m);
            return (
              <li key={m} className="flex items-center justify-between gap-4 px-4 py-2">
                <div className="flex min-w-0 items-center gap-3">
                  <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg", a === "Cash" ? "bg-emerald-50 text-emerald-600" : "bg-[#EEF1FD] text-[#4361EE]")}>
                    {a === "Cash" ? <Banknote className="h-3.5 w-3.5" /> : <Landmark className="h-3.5 w-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-foreground">{label(m)}</p>
                  </div>
                </div>
                <SegmentedTabs size="sm" noScroll value={a}
                  onChange={(v) => canEdit && setRouting((r) => ({ ...r, [m]: v as "Cash" | "Bank" }))}
                  options={[{ label: "Cash drawer", value: "Cash" }, { label: "Bank", value: "Bank" }]} />
              </li>
            );
          })}
        </ul>
      </SettingsSection>

      <SettingsNote>
        Applies to new Daily Ledger entries. A supplier payment from a named account always uses that account.
        Add or remove modes in <Link href="/settings/invoice/payment" className="font-semibold underline">Invoice → Payment</Link>.
      </SettingsNote>
    </SettingsPage>
  );
}
