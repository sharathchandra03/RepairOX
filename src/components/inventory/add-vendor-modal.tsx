"use client";
/* Add / edit a supplier (vendor). One shared dialog used by Inventory → Suppliers and by every
   purchasing form that picks a supplier (PO, GRN, Direct Purchase), so a missing supplier can be
   created on the spot. Saves through useInventoryOps().saveVendor, the same path as the Suppliers page. */
import { useState } from "react";
import { Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import type { Vendor } from "@/lib/inventory-ops";

const field = "mt-1.5 h-[34px] w-full rounded-xl border border-input bg-card px-3 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15";
const blank = (id: string, name = ""): Vendor => ({ id, name, contactPerson: "", phone: "", email: "", gstNumber: "", address: "", paymentTerms: "", leadTimeDays: undefined, notes: "", active: true });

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
  const [edit, setEdit] = useState<Vendor>(() => vendor ?? blank(newVendorId(), initialName));
  const [saving, setSaving] = useState(false);
  // Re-seed whenever the dialog (re)opens so stale input never leaks between opens.
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setEdit(vendor ?? blank(newVendorId(), initialName));
  }
  const set = (p: Partial<Vendor>) => setEdit((v) => ({ ...v, ...p }));
  const isEdit = !!vendor && vendors.some((v) => v.id === vendor.id);

  async function save() {
    const name = edit.name.trim();
    if (!name || saving) return;
    if (!isEdit && vendors.some((v) => v.name.trim().toLowerCase() === name.toLowerCase())) { toast.error(`A supplier named “${name}” already exists`); return; }
    setSaving(true);
    try {
      const v = { ...edit, name };
      if (await saveVendor(v)) { toast.success(`${name} saved`); onSaved?.(v); onClose(); }
    } finally { setSaving(false); }
  }

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title={isEdit ? "Edit Supplier" : "Add Supplier"}
      subtitle={edit.id}
      icon={Truck}
      canEdit={canManage}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!edit.name.trim() || saving}>{saving ? "Saving…" : "Save"}</Button></div>}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label>Supplier name *</Label><input className={field} value={edit.name} onChange={(e) => set({ name: e.target.value })} /></div>
        <div><Label>Contact person</Label><input className={field} value={edit.contactPerson} onChange={(e) => set({ contactPerson: e.target.value })} /></div>
        <div><Label>Phone</Label><input className={field} value={edit.phone} onChange={(e) => set({ phone: e.target.value })} /></div>
        <div><Label>Email</Label><input className={field} value={edit.email} onChange={(e) => set({ email: e.target.value })} /></div>
        <div><Label>GST number</Label><input className={field} value={edit.gstNumber} onChange={(e) => set({ gstNumber: e.target.value })} /></div>
        <div><Label>Payment terms</Label><input className={field} placeholder="e.g. Net 15" value={edit.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} /></div>
        <div><Label>Lead time (days)</Label><input type="number" min={0} className={field} value={edit.leadTimeDays ?? ""} onChange={(e) => set({ leadTimeDays: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
        <div className="sm:col-span-2"><Label>Address</Label><input className={field} value={edit.address} onChange={(e) => set({ address: e.target.value })} /></div>
        <div className="sm:col-span-2"><Label>Notes</Label><textarea rows={2} className="mt-1.5 w-full rounded-xl border border-input bg-card px-3 py-2 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" value={edit.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><Checkbox checked={edit.active} onChange={(v) => set({ active: v })} aria-label="Active supplier" />Active supplier</label>
      </div>
    </RoxCenteredForm>
  );
}

/** Small "+ Add supplier" text button shown beside a supplier picker (hidden without the vendors permission). */
export function AddVendorLink({ onClick }: { onClick: () => void }) {
  const { can } = usePermissions();
  if (!allow(can, CAP.inventory.vendors)) return null;
  return <button type="button" onClick={onClick} className="text-[11.5px] font-semibold text-[#4361EE] hover:underline">+ Add new supplier</button>;
}
