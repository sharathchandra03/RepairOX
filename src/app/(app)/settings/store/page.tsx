"use client";

import { useState, useRef, useEffect } from "react";
import { Building2, MapPin, Save, Upload, X } from "lucide-react";
import { Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { SettingsPage, SettingsSection, SettingsNote } from "@/components/settings/settings-page";
import { useStoreSettings, type StoreSettings } from "@/lib/store-settings";
import { StoreNumberingSection } from "@/components/settings/store-numbering-section";
import { toast } from "@/components/ui/toaster";
import { RequireCapability } from "@/components/common/require-capability";
import { CAP } from "@/lib/capabilities";
import { useCanEdit } from "@/lib/use-can-edit";

const EDITABLE_KEYS: (keyof StoreSettings)[] = [
  "logo", "storeName", "alternateName", "phone", "mobile", "email", "website",
  "address", "city", "state", "postCode", "country",
];

function Field({ label, children, span }: { label: string; children: React.ReactNode; span?: boolean }) {
  return (
    <div className={`space-y-1.5 ${span ? "sm:col-span-2" : ""}`}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}

export default function StoreSettingsPage() {
  // Anyone who can VIEW settings may OPEN this page (read-only). EDITING store
  // identity (name, GSTIN, currency, address, timezone) additionally requires
  // store-details authority — enforced by canEdit below, so a view-tier user
  // sees the info but every field is disabled and Save is hidden.
  return (
    <RequireCapability
      anyOf={CAP.settings.viewAny}
      title="Settings are restricted"
      description="Your role can't view settings. Ask an administrator to grant it in Settings → Roles & Permissions."
    >
      <StoreSettingsInner />
    </RequireCapability>
  );
}

function StoreSettingsInner() {
  const canEdit = useCanEdit(CAP.settings.storeInfo);
  const { settings, updateSettings, hydrated } = useStoreSettings();
  const [draft, setDraft] = useState<StoreSettings>(settings);
  const [saved, setSaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (hydrated) setDraft(settings);
  }, [hydrated]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: keyof StoreSettings, value: any) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    // Write ONLY the fields this page edits. Saving the whole draft would
    // overwrite settings changed elsewhere since this page loaded.
    const patch: Partial<StoreSettings> = {};
    for (const k of EDITABLE_KEYS) (patch as Record<string, unknown>)[k] = draft[k];
    updateSettings(patch);
    toast.success("Store information saved");
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) { toast.error("Logo must be under 500KB"); return; }
    const reader = new FileReader();
    reader.onloadend = () => set("logo", reader.result as string);
    reader.readAsDataURL(file);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Store", href: "/settings/store" }, { label: "Store Information" }]}
      title="Store Information"
      description="Your business identity. This information is displayed on all printed documents and communications."
      canEdit={canEdit}
    >
      {/* Identity: logo beside the two names */}
      <SettingsSection title="Business identity" description="Shown at the top of every printed document" icon={Building2}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            <button type="button" onClick={() => fileRef.current?.click()} title="Upload logo"
              className="group relative grid h-[76px] w-[76px] place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-[#B3BFF6] bg-[#F5F7FF] text-[#4361EE] transition hover:border-[#4361EE]">
              {draft.logo
                ? <img src={draft.logo} alt="Store logo" className="h-full w-full object-contain p-1.5" />
                : <span className="flex flex-col items-center gap-0.5 text-[10.5px] font-semibold"><Upload className="h-4 w-4" />Logo</span>}
            </button>
            {draft.logo
              ? <button type="button" onClick={() => set("logo", "")} className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-600 hover:underline"><X className="h-3 w-3" />Remove</button>
              : <span className="text-[10.5px] text-muted-foreground">PNG/JPG · 500KB</span>}
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
          </div>
          <div className="grid flex-1 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
            <Field label="Store name">
              <Input value={draft.storeName} onChange={(e) => set("storeName", e.target.value)} placeholder="Your store name" />
            </Field>
            <Field label="Alternate name">
              <Input value={draft.alternateName} onChange={(e) => set("alternateName", e.target.value)} placeholder="Trading name (optional)" />
            </Field>
            <Field label="Website" span>
              <Input value={draft.website} onChange={(e) => set("website", e.target.value)} placeholder="www.example.com" />
            </Field>
          </div>
        </div>
      </SettingsSection>

      {/* Contact + address in one card */}
      <SettingsSection title="Contact & address" description="Printed on invoices, tickets and receipts" icon={MapPin} tone="violet">
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-3">
          <Field label="Phone">
            <Input value={draft.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+91 …" />
          </Field>
          <Field label="Mobile">
            <Input value={draft.mobile} onChange={(e) => set("mobile", e.target.value)} placeholder="+91 …" />
          </Field>
          <Field label="Email">
            <Input value={draft.email} onChange={(e) => set("email", e.target.value)} placeholder="store@example.com" type="email" />
          </Field>
          <div className="space-y-1.5 sm:col-span-3">
            <Label>Street address</Label>
            <Input value={draft.address} onChange={(e) => set("address", e.target.value)} placeholder="Building, street, area" />
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Field label="City">
            <Input value={draft.city} onChange={(e) => set("city", e.target.value)} placeholder="City" />
          </Field>
          <Field label="State">
            <Input value={draft.state} onChange={(e) => set("state", e.target.value)} placeholder="State" />
          </Field>
          <Field label="PIN code">
            <Input value={draft.postCode} inputMode="numeric" onChange={(e) => set("postCode", e.target.value)} placeholder="560001" />
          </Field>
          <Field label="Country">
            <Input value={draft.country} onChange={(e) => set("country", e.target.value)} placeholder="India" />
          </Field>
        </div>
      </SettingsSection>
      <SettingsNote>
        GSTIN and HSN code are in <Link href="/settings/financial/tax" className="font-semibold underline">Financial → Tax &amp; GST</Link>.
        Time zone and clock format are in <Link href="/settings/system/timezone" className="font-semibold underline">System → Date &amp; Time</Link>.
      </SettingsNote>
      {/* Store-specific document numbering prefixes (KOR-T-0001, KOR-INV001…).
          Only shown when operating inside a specific store; saves to that
          store's branch_settings independently of the fields above. */}
      <StoreNumberingSection />

      {/* Printing configuration lives under Store → Printing (a single place for
          Store, Ticket and Invoice print terms). */}

      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saved}>
            <Save className="h-3.5 w-3.5" /> {saved ? "Saved" : "Save Changes"}
          </Button>
        </div>
      )}
    </SettingsPage>
  );
}
