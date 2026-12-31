"use client";
/* Add expense head — creates an Expense category (the same list the Create Expense form uses), so the new head
   shows up there at once and starts collecting figures on Account Management. */
import { useEffect, useState } from "react";
import { FolderTree } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { addCategory, useExpenseCategories } from "@/lib/expense-store";
import { validateHeadName } from "@/lib/chart-of-accounts";

export function AddHeadForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const categories = useExpenseCategories();
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setName(""); setTouched(false); } }, [open]);
  const error = validateHeadName(name, categories);
  async function save() {
    setTouched(true);
    if (error) return;
    setSaving(true);
    try { const c = await addCategory(name); toast.success(`${c.label} added`); onClose(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not add it"); } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={FolderTree} width="max-w-md" title="Add expense head" subtitle="A new place to book spending. It also appears in Create Expense."
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>Add head</Button></div>}>
      <Label>Name *</Label>
      <Input className="mt-1.5" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} placeholder="e.g. Packaging materials" />
      {touched && error && <p className="mt-1.5 text-[12px] font-medium text-rose-600">{error}</p>}
    </RoxCenteredForm>
  );
}
