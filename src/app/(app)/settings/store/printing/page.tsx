"use client";

import { useState, useEffect } from "react";
import { Ticket, Receipt } from "lucide-react";
import { Input, Label, Textarea } from "@/components/ui/input";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { useStoreSettings, type StoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

/**
 * Settings → Store → Printing
 *
 * Single place to manage the text that prints on documents:
 *   • Ticket   → Terms & Notes printed on Ticket documents (independent).
 *   • Invoice  → Terms & Notes printed on Invoice documents (independent).
 *   • Other    → footer printed on quotations and credit notes.
 */
function Field({ label, children, span }: { label: string; children: React.ReactNode; span?: boolean }) {
  return (
    <div className={`space-y-1.5 ${span ? "md:col-span-2" : ""}`}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}

export default function PrintingSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.printing);
  const { settings, updateSettings, hydrated } = useStoreSettings();
  const [draft, setDraft] = useState<StoreSettings>(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (hydrated) setDraft(settings);
  }, [hydrated]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: keyof StoreSettings, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    setSaving(true);
    updateSettings({
      // Quotation / credit note footer
      printFooter: draft.printFooter,
      // Ticket print Terms & Notes (independent)
      ticketTerms: draft.ticketTerms,
      ticketWarrantyText: draft.ticketWarrantyText,
      ticketFooter: draft.ticketFooter,
      // Invoice print Terms & Notes (independent)
      invoiceTerms: draft.invoiceTerms,
      invoiceWarrantyText: draft.invoiceWarrantyText,
      invoiceFooter: draft.invoiceFooter,
      invoiceSlogan: draft.invoiceSlogan,
    });
    setTimeout(() => setSaving(false), 600);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Store", href: "/settings/store" }, { label: "Printing" }]}
      title="Printing"
      description="Terms, warranty, footer and slogan printed on documents."
      onSave={handleSave}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection title="Ticket Terms & Notes" description="Printed on every ticket" icon={Ticket} tone="amber">
        <div className="grid grid-cols-1 gap-3">
          <Field label="Terms & Conditions" span>
            <Textarea value={draft.ticketTerms} onChange={(e) => set("ticketTerms", e.target.value)} rows={3} className="min-h-0 font-mono text-xs" placeholder="Terms & conditions that appear on ticket documents…" />
          </Field>
          <Field label="Warranty Text" span>
            <Textarea value={draft.ticketWarrantyText} onChange={(e) => set("ticketWarrantyText", e.target.value)} rows={3} className="min-h-0 font-mono text-xs" placeholder="Warranty details that appear on ticket documents…" />
          </Field>
          <Field label="Footer" span>
            <Input value={draft.ticketFooter} onChange={(e) => set("ticketFooter", e.target.value)} placeholder="Thank you for choosing RepairOX!" />
          </Field>
        </div>
      </SettingsSection>

      <SettingsSection title="Invoice Terms & Notes" description="Printed on every invoice" icon={Receipt} tone="amber">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field label="Terms & Conditions" span>
            <Textarea value={draft.invoiceTerms} onChange={(e) => set("invoiceTerms", e.target.value)} rows={3} className="min-h-0 font-mono text-xs" placeholder="Terms & conditions that appear on invoice documents…" />
          </Field>
          <Field label="Warranty Text" span>
            <Textarea value={draft.invoiceWarrantyText} onChange={(e) => set("invoiceWarrantyText", e.target.value)} rows={3} className="min-h-0 font-mono text-xs" placeholder="Warranty details that appear on invoice documents…" />
          </Field>
          <Field label="Footer">
            <Input value={draft.invoiceFooter} onChange={(e) => set("invoiceFooter", e.target.value)} placeholder="THANK YOU FOR CHOOSING…" />
          </Field>
          <Field label="Slogan">
            <Input value={draft.invoiceSlogan} onChange={(e) => set("invoiceSlogan", e.target.value)} placeholder="Your invoice slogan" />
          </Field>
          <Field label="Quotation & Credit Note Footer" span>
            <Input value={draft.printFooter} onChange={(e) => set("printFooter", e.target.value)} placeholder="Thank you message" />
          </Field>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
