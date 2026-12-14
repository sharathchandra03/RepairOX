"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Add Inventory modal (centered).

   Opens the CANONICAL Inventory Master create form (InventoryItemFields) inside
   the shared RoxCenteredForm shell so a new Inventory Master record can be
   created WITHOUT leaving the Create Invoice / Ticket flow. It persists through
   the same DB-first path as the Inventory module (useStore().addInventoryItem) —
   there is no invoice-only inventory record, and a part created here may carry
   an opening stock quantity through the canonical `opening` side-channel just
   like the Inventory → Add Item page. On success it returns the created
   InventoryItem so the caller can optionally add it as an invoice line item.

   This modal is DISTINCT from adding an invoice line item:
     • Add Inventory (this modal)  → creates a canonical Inventory Master item.
     • Search Inventory / Add Line → bills an existing item / a service on the
       invoice (handled by the invoice flow, not here).

   Gate the trigger with CAP.inventory.create per the permission-matrix steering.
   ────────────────────────────────────────────────────────────────────────── */

import { useStoreSettings } from "@/lib/store-settings";
import { useState } from "react";
import { PackagePlus } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useStore } from "@/lib/store";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { newSupplierDraft } from "@/components/inventory/item-suppliers-editor";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import type { InventoryItem } from "@/lib/inventory-data";
import {
  InventoryItemFields,
  emptyInventoryForm,
  validateInventoryForm,
  invalidInventoryFields,
  focusFirstInvalidField,
  buildInventoryItem,
  type InventoryFormValues,
  type InventoryFieldKey,
} from "@/components/inventory/inventory-item-form";

export function AddInventoryModal({
  open,
  onClose,
  onCreated,
  /** Prefill the item name (e.g. the term the user just searched for). */
  initialName,
  initialValues,
  purchase = false,
  supplierName,
  onSupplierChange,
}: {
  open: boolean;
  onClose: () => void;
  /** Fired after a successful create with the persisted item, so the caller can
   *  add it as an invoice line item. */
  onCreated?: (item: InventoryItem, purchase?: { qty: number; unitCost: number }) => void;
  /** Opened from Direct Purchase / PO: quantity + cost go to the purchase line, not to opening stock. */
  purchase?: boolean;
  /** Supplier already chosen on the parent PO / GRN / Direct Purchase form: pre-selected here. */
  supplierName?: string;
  /** Fired when the user picks a different main supplier inside this form, so the parent form follows. */
  onSupplierChange?: (name: string) => void;
  initialName?: string;
  /** Prefill more fields (SKU, selling price, category, brand/model…). */
  initialValues?: Partial<InventoryFormValues>;
}) {
  const { can } = usePermissions();
  const { addInventoryItem } = useStore();
  const { settings: storeSettings } = useStoreSettings();
  const itemDefaults = storeSettings.inventoryConfig.defaults;
  const canCreate = allow(can, CAP.inventory.create);

  const { vendors } = useInventoryOps();
  const seed = (): InventoryFormValues => {
    const base = { ...emptyInventoryForm(itemDefaults), name: initialName ?? "", ...initialValues };
    const sn = supplierName?.trim();
    if (!sn || base.suppliers.some((x) => x.vendorName === sn)) return base;
    const v = vendors.find((x) => x.name === sn);
    const row = { ...newSupplierDraft(true), vendorName: sn, vendorId: v?.id ?? "", ...(v?.leadTimeDays != null ? { leadTimeDays: v.leadTimeDays } : {}), isPreferred: true };
    return { ...base, suppliers: [row, ...base.suppliers.map((x) => ({ ...x, isPreferred: false }))] };
  };
  const [values, setValues] = useState<InventoryFormValues>(seed);
  const [saving, setSaving] = useState(false);
  const [invalid, setInvalid] = useState<Set<InventoryFieldKey>>(() => new Set());

  // Re-seed the form whenever the modal (re)opens so a fresh search term
  // prefills the name and stale input never leaks between opens.
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) { setValues(seed()); setInvalid(new Set()); }
  }

  const patch = (p: Partial<InventoryFormValues>) => {
    setValues((v) => ({ ...v, ...p }));
    if (p.suppliers && onSupplierChange) {
      const main = (p.suppliers.find((x) => x.isPreferred) ?? p.suppliers[0])?.vendorName?.trim();
      if (main && main !== supplierName) onSupplierChange(main);
    }
    // Clear a field's error as soon as the user edits it again.
    if (invalid.size) {
      setInvalid((prev) => {
        if (!Object.keys(p).some((k) => prev.has(k as InventoryFieldKey))) return prev;
        const next = new Set(prev);
        Object.keys(p).forEach((k) => next.delete(k as InventoryFieldKey));
        return next;
      });
    }
  };

  async function handleSave() {
    if (saving) return; // guard against double submit
    const bad = invalidInventoryFields(values);
    if (bad.size > 0) {
      setInvalid(bad);
      focusFirstInvalidField(bad);
      toast.error("Please fill the required fields highlighted in red.");
      return;
    }
    // Purchase flow: the quantity/cost belong to the purchase line. Strip them so no opening stock is posted.
    const buying = purchase ? { qty: Math.max(0, Math.floor(Number(values.currentStock || 0))), unitCost: Number(values.openingUnitCost !== "" ? values.openingUnitCost : values.costPrice || 0) } : undefined;
    const toSave = purchase ? { ...values, currentStock: "", openingUnitCost: "" } : values;
    const err = validateInventoryForm(toSave);
    if (err) { toast.error(err); return; }
    setSaving(true);
    try {
      // A part may carry an opening stock quantity entered here; it flows through
      // the canonical `opening = {qty, unitCost}` side-channel → the atomic
      // post_opening_stock RPC (ledger layer + Inward movement + master balance),
      // exactly like the Inventory → Add Item page. A cost-authorized creator
      // also forwards `cost`. Services never produce an opening layer.
      const { item, cost, opening } = buildInventoryItem(toSave);
      await addInventoryItem(item, { cost, opening });
      toast.success(`${item.name} added to Inventory Master`);
      onCreated?.(item, buying);
      onClose();
    } catch (e) {
      toast.error("Couldn't create inventory item. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title="Add Inventory"
      subtitle="Create a new item in the Inventory Master"
      icon={PackagePlus}
      width="max-w-5xl"
      canEdit={canCreate}
      readOnlyNote="You don't have permission to create inventory items. Ask an administrator for the Create Item permission."
      readOnlyFooter={<Button variant="outline" onClick={onClose}>Close</Button>}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : "Save to Inventory"}
          </Button>
        </>
      }
    >
      <InventoryItemFields values={values} onChange={patch} canEdit={canCreate} invalidFields={invalid} purchaseMode={purchase} />
    </RoxCenteredForm>
  );
}
