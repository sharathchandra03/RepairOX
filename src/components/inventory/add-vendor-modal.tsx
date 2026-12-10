"use client";
/* Add / edit a supplier (vendor). One shared dialog used by Inventory → Suppliers and by every
   purchasing form that picks a supplier (PO, GRN, Direct Purchase), so a missing supplier can be
   created on the spot. Saves through useInventoryOps().saveVendor, the same path as the Suppliers page.
   Layout: Contact person → Company (GST) → Address → Additional details → Purchasing terms. */
import { useState } from "react";
import { Plus, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { InfoHint } from "@/components/ui/info-hint";
import { AddressFields, F, GstFields, SectionRule, type AddressErrors } from "@/components/inventory/supplier-fields";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import type { Vendor } from "@/lib/inventory-ops";
import { checkGstin, gstTypeNeedsNumber, isEmail, isPincode, normGstin } from "@/lib/supplier-profile";
const blank = (id: string, name = ""): Vendor => ({
  id, name, contactPerson: "", contactEmail: "", phone: "", email: "", gstNumber: "", gstType: "Regular", address: "", addressLine2: "", pincode: "", city: "", state: "", country: "India",
  paymentTerms: "", leadTimeDays: undefined, notes: "", active: true, referenceCode: "", tags: [], contacts: [], billingAddresses: [], deliveryLocations: [],
});
type Errors = AddressErrors & { contactPerson?: string; contactEmail?: string; name?: string; email?: string; gstNumber?: string; phone?: string };
export function AddVendorModal({ open, onClose, onSaved, vendor, initialName }: {
  open: boolean;
  onClose: () => void;
  /** Fired after the supplier is saved, so the caller can select it. */
  onSaved?: (v: Vendor) => void;
  /** Edit this supplier instead of creating a new one. */
  vendor?: Vendor | null;
  initialName?: string;
}) {
  const { vendors, saveVendor, newVendorId } = useInventoryOps();
  const { can } = usePermissions();
  const canManage = allow(can, CAP.inventory.vendors);
  const seed = () => { const v = vendor ?? blank(newVendorId(), initialName); return { ...blank(v.id), ...v, gstType: v.gstType || "Regular", country: v.country || "India" }; };
  const [edit, setEdit] = useState<Vendor>(seed);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [tag, setTag] = useState("");
  // Re-seed whenever the dialog (re)opens so stale input never leaks between opens.
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) { setEdit(seed()); setTried(false); setTag(""); }
  }
  const set = (p: Partial<Vendor>) => setEdit((v) => ({ ...v, ...p }));
  const isEdit = !!vendor && vendors.some((v) => v.id === vendor.id);
  const name = edit.name.trim();
  const errors: Errors = {};
  if (!edit.contactPerson.trim()) errors.contactPerson = "Enter the contact person's name";
  if (!edit.contactEmail?.trim()) errors.contactEmail = "Enter the contact person's email"; else if (!isEmail(edit.contactEmail)) errors.contactEmail = "This email doesn't look right";
  if (edit.phone.trim() && edit.phone.replace(/\D/g, "").length < 7) errors.phone = "This phone number looks too short";
  if (!name) errors.name = "Enter the company name";
  if (!edit.email.trim()) errors.email = "Enter the company email"; else if (!isEmail(edit.email)) errors.email = "This email doesn't look right";
  if (edit.gstNumber.trim() && gstTypeNeedsNumber(edit.gstType)) { const g = checkGstin(edit.gstNumber); if (!g.ok) errors.gstNumber = g.reason; }
  if (!edit.address.trim()) errors.line1 = "Enter the address";
  if ((edit.country || "India") === "India" ? !isPincode(edit.pincode ?? "") : !(edit.pincode ?? "").trim()) errors.pincode = "Enter a valid pincode";
  if (!(edit.city ?? "").trim()) errors.city = "Enter the city";
  if (!(edit.state ?? "").trim()) errors.state = "Select the state";
  if (!(edit.country ?? "").trim()) errors.country = "Select the country";
  const show = (k: keyof Errors) => (tried ? errors[k] : undefined);
  const addTag = () => { const t = tag.trim(); if (t && !(edit.tags ?? []).some((x) => x.toLowerCase() === t.toLowerCase())) set({ tags: [...(edit.tags ?? []), t] }); setTag(""); };
  async function save() {
    if (saving) return;
    setTried(true);
    if (Object.keys(errors).length) { toast.error("Please fix the highlighted fields"); return; }
    if (!isEdit && vendors.some((v) => v.name.trim().toLowerCase() === name.toLowerCase())) { toast.error(`A supplier named “${name}” already exists`); return; }
    const gst = normGstin(edit.gstNumber);
    const dup = gst ? vendors.find((v) => v.id !== edit.id && normGstin(v.gstNumber) === gst) : undefined;
    if (dup) { toast.error(`GST number ${gst} already belongs to ${dup.name}`); return; }
    setSaving(true);
    try {
      const v: Vendor = { ...edit, name, gstNumber: gst, address: edit.address.trim(), contactPerson: edit.contactPerson.trim(), email: edit.email.trim(), contactEmail: (edit.contactEmail ?? "").trim() };
      if (await saveVendor(v)) { toast.success(`${name} saved`); onSaved?.(v); onClose(); }
    } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      width="max-w-3xl"
      title={isEdit ? "Edit Supplier" : "Add Supplier"}
      subtitle={edit.id}
      icon={Truck}
      canEdit={canManage}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button></div>}
    >
      <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
        <SectionRule title="Contact person details" />
        <F label="Name" required error={show("contactPerson")}><Input invalid={!!show("contactPerson")} value={edit.contactPerson} onChange={(e) => set({ contactPerson: e.target.value })} /></F>
        <F label="Email" required error={show("contactEmail")}><Input type="email" invalid={!!show("contactEmail")} value={edit.contactEmail ?? ""} onChange={(e) => set({ contactEmail: e.target.value })} /></F>
        <F label="Phone no." error={show("phone")} className="sm:col-span-2 sm:max-w-[calc(50%-0.5rem)]"><Input type="tel" invalid={!!show("phone")} value={edit.phone} onChange={(e) => set({ phone: e.target.value })} /></F>

        <SectionRule title="Company details" />
        <F label="Company name" required error={show("name")}><Input invalid={!!show("name")} value={edit.name} onChange={(e) => set({ name: e.target.value })} /></F>
        <F label="Company email" required error={show("email")}><Input type="email" invalid={!!show("email")} value={edit.email} onChange={(e) => set({ email: e.target.value })} /></F>
        <GstFields gstin={edit.gstNumber} gstType={edit.gstType ?? "Regular"} error={show("gstNumber")}
          onChange={(p) => set({ ...(p.gstNumber !== undefined ? { gstNumber: p.gstNumber } : {}), ...(p.gstType !== undefined ? { gstType: p.gstType } : {}) })}
          onVerified={({ state }) => set({ state, country: "India" })} />
        <AddressFields value={{ line1: edit.address, line2: edit.addressLine2 ?? "", pincode: edit.pincode ?? "", city: edit.city ?? "", state: edit.state ?? "", country: edit.country ?? "India" }}
          errors={tried ? errors : {}} onChange={(p) => set({ ...(p.line1 !== undefined ? { address: p.line1 } : {}), ...(p.line2 !== undefined ? { addressLine2: p.line2 } : {}), ...(p.pincode !== undefined ? { pincode: p.pincode } : {}), ...(p.city !== undefined ? { city: p.city } : {}), ...(p.state !== undefined ? { state: p.state } : {}), ...(p.country !== undefined ? { country: p.country } : {}) })} />

        <SectionRule title="Additional details" />
        <F label="Company reference code"><Input value={edit.referenceCode ?? ""} onChange={(e) => set({ referenceCode: e.target.value })} /></F>
        <div>
          <Label>Tags</Label>
          <div className="mt-1.5 flex min-h-[38px] flex-wrap items-center gap-1.5 rounded-xl border border-input bg-card px-2 py-1 focus-within:border-[#4361EE] focus-within:ring-2 focus-within:ring-[#4361EE]/15">
            {(edit.tags ?? []).map((t) => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full bg-[#EEF1FD] px-2 py-0.5 text-[12px] font-semibold text-[#3347B8]">{t}<button type="button" aria-label={`Remove tag ${t}`} onClick={() => set({ tags: (edit.tags ?? []).filter((x) => x !== t) })}><X className="h-3 w-3" /></button></span>
            ))}
            <input value={tag} onChange={(e) => setTag(e.target.value)} onBlur={addTag} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(); } else if (e.key === "Backspace" && !tag && (edit.tags ?? []).length) set({ tags: (edit.tags ?? []).slice(0, -1) }); }}
              placeholder={(edit.tags ?? []).length ? "" : "Type a tag and press Enter"} className="min-w-[8rem] flex-1 bg-transparent px-1 text-[13px] outline-none" />
          </div>
        </div>

        <SectionRule title="Purchasing terms" />
        <F label="Payment terms"><Input placeholder="e.g. Net 15" value={edit.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} /></F>
        <div>
          <Label className="inline-flex items-center gap-1.5">Lead time (days)<InfoHint>How many days this supplier usually takes to deliver. Used when planning reorders.</InfoHint></Label>
          <div className="mt-1.5"><Input type="number" min={0} value={edit.leadTimeDays ?? ""} onChange={(e) => set({ leadTimeDays: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
        </div>
        <F label="Notes" className="sm:col-span-2"><Textarea rows={2} value={edit.notes} onChange={(e) => set({ notes: e.target.value })} /></F>
        <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><Checkbox checked={edit.active} onChange={(v) => set({ active: v })} aria-label="Active supplier" />Active supplier</label>
      </div>
    </RoxCenteredForm>
  );
}
/** Small "+ Add supplier" text button shown beside a supplier picker (hidden without the vendors permission). */
export function AddVendorLink({ onClick }: { onClick: () => void }) {
  const { can } = usePermissions();
  if (!allow(can, CAP.inventory.vendors)) return null;
  // A real button (solid brand blue + soft glow), not a text link, so it is easy to spot.
  return (
    <button type="button" onClick={onClick}
      className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full bg-[#4361EE] px-3 text-[11.5px] font-semibold text-white shadow-[0_6px_16px_-8px_rgba(67,97,238,0.8)] ring-1 ring-[#4361EE] transition hover:bg-[#3450D8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40 focus-visible:ring-offset-1">
      <Plus className="h-3.5 w-3.5" />Add new supplier
    </button>
  );
}
