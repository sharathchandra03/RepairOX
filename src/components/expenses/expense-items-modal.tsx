"use client";
/* "Add Expense Items": pick from the company's reusable expense items, or create / edit / remove one.
   Picking adds a line to the Create Expense form; the dialog stays open so several can be added. */
import { useMemo, useState } from "react";
import { Calculator, Check, Pencil, Plus, ReceiptText, Search, Trash2, WalletMinimal } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, Label, NumericInput } from "@/components/ui/input";
import { RSelect } from "@/components/ui/rselect";
import { GstRateSelect } from "@/components/inventory/gst-rate-select";
import { toast } from "@/components/ui/toaster";
import {
  addCategory, addExpenseItem, removeExpenseItem, updateExpenseItem, useExpenseCategories, useExpenseItems, type ExpenseItem,
} from "@/lib/expense-store";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { cn, formatINR } from "@/lib/utils";

type Draft = { id?: string; name: string; defaultRate: number; gstRate: number; category: string };
const EMPTY: Draft = { name: "", defaultRate: 0, gstRate: 0, category: "" };

export function ExpenseItemsModal({ open, onClose, onPick, pickedCount, showGst }: {
  open: boolean;
  onClose: () => void;
  onPick: (item: ExpenseItem) => void;
  /** How many lines of each item are already on the form. */
  pickedCount: (itemId: string) => number;
  /** Whether the form is "with GST" (the GST rate column is only meaningful then). */
  showGst: boolean;
}) {
  const items = useExpenseItems();
  const categories = useExpenseCategories();
  const { can } = usePermissions();
  const canCreate = allow(can, CAP.expense.create);
  const canEdit = allow(can, CAP.expense.edit);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<ExpenseItem | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => i.active && (!q || `${i.name} ${i.category}`.toLowerCase().includes(q)));
  }, [items, query]);
  const activeCount = items.filter((i) => i.active).length;
  const catOptions = useMemo(() => categories.map((c) => ({ label: c.label, value: c.label })), [categories]);

  function close() { setDraft(null); setQuery(""); setTried(false); onClose(); }

  async function saveDraft() {
    if (!draft) return;
    setTried(true);
    if (!draft.name.trim()) { toast.error("Please fill the mandatory fields", { description: "Item name" }); return; }
    setBusy(true);
    try {
      if (draft.id) {
        await updateExpenseItem(draft.id, { name: draft.name, defaultRate: draft.defaultRate, gstRate: draft.gstRate, category: draft.category });
        toast.success("Item updated");
      } else {
        const created = await addExpenseItem({ name: draft.name, defaultRate: draft.defaultRate, gstRate: draft.gstRate, category: draft.category });
        toast.success("Item created");
        onPick(created);
      }
      setDraft(null); setTried(false);
    } catch (e) {
      toast.error("Could not save the item", { description: e instanceof Error ? e.message : undefined });
    } finally { setBusy(false); }
  }

  async function confirmRemove() {
    if (!removing) return;
    try { await removeExpenseItem(removing.id); toast.success("Item removed"); }
    catch (e) { toast.error("Could not remove the item", { description: e instanceof Error ? e.message : undefined }); }
    setRemoving(null);
  }

  const editing = !!draft;

  return (
    <>
      <RoxCenteredForm
        open={open}
        onClose={close}
        icon={ReceiptText}
        title={editing ? (draft?.id ? "Edit Expense Item" : "Create Expense Item") : "Add Expense Items"}
        subtitle={editing ? "Saved once, reused on every expense" : "Pick the items this expense is for"}
        width="max-w-2xl"
        footer={editing ? (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setDraft(null); setTried(false); }}>Back</Button>
            <Button onClick={saveDraft} disabled={busy}>{draft?.id ? "Save item" : "Create & add"}</Button>
          </div>
        ) : (
          <div className="flex justify-end"><Button onClick={close}>Done</Button></div>
        )}
      >
        {editing && draft ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Item name <span className="rox-req">*</span></Label>
              <Input autoFocus value={draft.name} invalid={tried && !draft.name.trim()} placeholder="e.g. Shop rent, Courier charges, Tea & snacks"
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Default rate (₹)</Label>
              <NumericInput value={draft.defaultRate} min={0} placeholder="0" onChange={(n) => setDraft({ ...draft, defaultRate: n })} />
            </div>
            <div className="space-y-1.5">
              <Label>GST rate</Label>
              <GstRateSelect value={draft.gstRate} onChange={(r) => setDraft({ ...draft, gstRate: r })} className="h-[44px]" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Category</Label>
              <RSelect
                value={draft.category}
                onChange={(v) => setDraft({ ...draft, category: v })}
                options={[{ label: "No default category", value: "" }, ...catOptions]}
                placeholder="No default category"
                searchable
                searchPlaceholder="Search categories…"
                onAddNew={allow(can, CAP.expense.create) ? async (name) => { const c = await addCategory(name); setDraft((d) => d && { ...d, category: c.label }); } : undefined}
                addLabel='Add category "{name}"'
              />
            </div>
          </div>
        ) : activeCount === 0 ? (
          <div className="flex flex-col items-center px-4 py-10 text-center">
            <div className="relative mb-5 grid h-28 w-40 place-items-center">
              <Calculator className="absolute left-2 top-2 h-16 w-16 text-zinc-200" strokeWidth={1.4} />
              <WalletMinimal className="relative h-14 w-14 text-[#4361EE]/70" strokeWidth={1.5} />
            </div>
            <h3 className="font-display text-xl font-bold">No Expense Items yet</h3>
            <p className="mt-1 text-[13px] text-muted-foreground">Create your first expense item, for example Rent or Courier.</p>
            {canCreate && <Button className="mt-5 gap-2" onClick={() => { setDraft({ ...EMPTY }); setTried(false); }}><Plus className="h-4 w-4" />Create Expense Item</Button>}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-9" value={query} placeholder="Search expense items by name or category…"
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)} />
              </div>
              {canCreate && <Button className="shrink-0 gap-1.5" onClick={() => { setDraft({ ...EMPTY, name: query.trim() }); setTried(false); }}><Plus className="h-4 w-4" />Create Expense Item</Button>}
            </div>
            <div className="overflow-hidden rounded-xl border-2 border-zinc-300">
              {visible.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">No item matches “{query}”.</p>}
              {visible.map((it, i) => {
                const n = pickedCount(it.id);
                return (
                  <div key={it.id} className={cn("flex items-center gap-3 px-4 py-3", i > 0 && "border-t border-zinc-300")}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold">{it.name}</p>
                      <p className="truncate text-[12px] text-muted-foreground">
                        {it.category || "No category"} · {it.defaultRate > 0 ? formatINR(it.defaultRate) : "Rate set on the expense"}{showGst && it.gstRate > 0 ? ` · GST ${it.gstRate}%` : ""}
                      </p>
                    </div>
                    {canEdit && (
                      <>
                        <button type="button" aria-label={`Edit ${it.name}`} title="Edit" onClick={() => { setDraft({ id: it.id, name: it.name, defaultRate: it.defaultRate, gstRate: it.gstRate, category: it.category }); setTried(false); }}
                          className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"><Pencil className="h-4 w-4" /></button>
                        <button type="button" aria-label={`Remove ${it.name}`} title="Remove" onClick={() => setRemoving(it)}
                          className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </>
                    )}
                    <Button size="sm" variant={n > 0 ? "outline" : "primary"} className="w-[84px] shrink-0 gap-1" onClick={() => onPick(it)}>
                      {n > 0 ? <><Check className="h-3.5 w-3.5" />×{n}</> : <><Plus className="h-3.5 w-3.5" />Add</>}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </RoxCenteredForm>
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        title={`Remove “${removing?.name ?? ""}”?`}
        description="It disappears from this list. Expenses that already use it keep their lines."
        confirmLabel="Remove"
      />
    </>
  );
}
