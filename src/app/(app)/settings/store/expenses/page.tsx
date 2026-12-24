"use client";
/* Settings → Store → Expenses
   Master list of expense categories offered when recording an expense. Removing
   a category only hides it from NEW expenses; existing expenses keep the
   category text they were saved with, so reports stay accurate. */
import { useState } from "react";
import { Plus, Trash2, Tag } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { useExpenseCategories, addCategory, removeCategory } from "@/lib/expense-store";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

export default function ExpenseSettingsPage() {
  const canEdit = useCanEdit(CAP.settings.financial);
  const categories = useExpenseCategories();
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const handleAdd = async () => {
    const label = newLabel.trim();
    if (!label) return;
    if (categories.some((c) => c.label.toLowerCase() === label.toLowerCase())) {
      toast.error("That category already exists");
      return;
    }
    setBusy(true);
    try {
      await addCategory(label);
      setNewLabel("");
      toast.success("Category added");
    } catch (e) {
      toast.error("Could not add the category", { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    try {
      await removeCategory(id);
      toast.success("Category removed");
    } catch (e) {
      toast.error("Could not remove the category", { description: e instanceof Error ? e.message : undefined });
    }
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Store", href: "/settings/store" }, { label: "Expenses" }]}
      title="Expenses"
      description="Manage the expense categories offered when recording an expense."
      canEdit={canEdit}
    >
      <SettingsSection
        title={`Expense Categories (${categories.length})`}
        description="Removing only hides it from new expenses"
        icon={Tag}
      >
        <div className="flex items-end gap-3">
          <div className="max-w-sm flex-1 space-y-1.5">
            <Label>New category</Label>
            <Input
              value={newLabel}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewLabel(e.target.value)}
              placeholder="e.g. Insurance, Legal Fees, Internet"
              onKeyDown={(e: React.KeyboardEvent) => e.key === "Enter" && void handleAdd()}
            />
          </div>
          <Button size="sm" className="h-10" onClick={() => void handleAdd()} disabled={!newLabel.trim() || busy}>
            <Plus className="h-4 w-4" /> Add
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {categories.map((cat) => (
            <span key={cat.id} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#EEF1FD] pl-3 pr-1.5 text-[12.5px] font-medium text-[#3347B8] ring-1 ring-inset ring-[#B3BFF6]">
              {cat.label}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void handleRemove(cat.id)}
                  className="grid h-6 w-6 place-items-center rounded-full text-[#3347B8]/70 transition hover:bg-rose-100 hover:text-rose-600"
                  title="Remove category"
                  aria-label={`Remove ${cat.label}`}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
