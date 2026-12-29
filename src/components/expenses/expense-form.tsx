"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Create / Edit Expense: one full page (opened from /expenses → Create Expense, or Edit on a record).
     • details card   : GST switch · category · expense number
     • payment card   : original invoice no. · date · payment mode · paid-from account · party · note · bill
     • items          : "+ Add Item" opens the Expense Items dialog; lines are editable in place
     • total          : grand total (incl. GST) = `amount`, the one number the ledger, Cash & Bank,
                        Daily Ledger and Reports all read (lib/expense-accounting-emitter.ts posts it).
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileText, ListPlus, Paperclip, Plus, Receipt, Settings2, Trash2, Upload, Wallet } from "lucide-react";
import { FormSectionCard } from "@/components/common/form-section-card";
import { NoPermission } from "@/components/common/no-permission";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Label, NumericInput, Textarea } from "@/components/ui/input";
import { RSelect } from "@/components/ui/rselect";
import { toast } from "@/components/ui/toaster";
import { SettingsSwitchRow } from "@/components/settings/settings-page";
import { GstRateSelect } from "@/components/inventory/gst-rate-select";
import { ExpenseItemsModal } from "@/components/expenses/expense-items-modal";
import { ExpenseSettingsModal } from "@/components/expenses/expense-settings-modal";
import {
  addCategory, addExpense, isExpenseNumberTaken, PAYMENT_MODE_OPTIONS, suggestExpenseNumber, updateExpense,
  useExpenseCategories, useExpenseSettings, useExpenses, type Expense, type ExpenseItem, type PaymentMode,
} from "@/lib/expense-store";
import { expenseTotals, lineTotal, newLineId, summariseLines, type ExpenseLine } from "@/lib/expense-calc";
import { emitExpenseCreated, emitExpenseUpdated } from "@/lib/expense-accounting-emitter";
import { useLedger } from "@/lib/accounting-service";
import { useCashBank } from "@/lib/cash-bank-context";
import { postedEntryFor, setNextPaymentAccount } from "@/lib/cash-bank-store";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { requireFields } from "@/lib/form-validation";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { cn, formatINR } from "@/lib/utils";

const NOTE_INPUT = "border-amber-300 bg-amber-50/60 focus:border-amber-500";
const toIso = (date: string, time: string) => {
  const d = new Date(`${date}T${time || "00:00"}:00`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};
const pad = (n: number) => String(n).padStart(2, "0");
const splitIso = (iso: string) => {
  const d = new Date(iso);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
};

/** An expense saved before items existed becomes one line, so editing it just works. */
function linesFor(e: Expense): ExpenseLine[] {
  if (e.items.length > 0) return e.items;
  return [{ id: newLineId(), name: e.description || e.category, qty: 1, rate: e.amount, gstRate: 0 }];
}

export function ExpenseForm({ expenseId }: { expenseId?: string }) {
  const router = useRouter();
  const { can, currentUser } = usePermissions();
  const all = useExpenses();
  const categories = useExpenseCategories();
  const settings = useExpenseSettings();
  const accounting = useLedger();
  const { accounts: cbAccounts, balanceOf } = useCashBank();
  const { vendors } = useInventoryOps();

  const existing = expenseId ? all.find((e) => e.id === expenseId) : undefined;
  const isEdit = !!expenseId;
  const canSave = isEdit ? allow(can, CAP.expense.edit) : allow(can, CAP.expense.create);
  const canCreateCategory = allow(can, CAP.expense.create);

  const [gst, setGst] = useState(false);
  const [category, setCategory] = useState("");
  const [number, setNumber] = useState("");
  const [numberTouched, setNumberTouched] = useState(false);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [dateIso, setDateIso] = useState(() => new Date().toISOString());
  const [paymentMode, setPaymentMode] = useState<string>("cash");
  const [accountId, setAccountId] = useState("");
  const [party, setParty] = useState("");
  const [note, setNote] = useState("");
  const [attachment, setAttachment] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState("");
  const [lines, setLines] = useState<ExpenseLine[]>([]);

  const [itemsOpen, setItemsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const loadedFor = useRef<string | null>(null);
  const savedOnce = useRef(false);

  // Fill the form: from the record when editing, from the company defaults when creating.
  useEffect(() => {
    if (isEdit) {
      if (!existing || loadedFor.current === existing.id) return;
      loadedFor.current = existing.id;
      setGst(existing.gstEnabled);
      setCategory(existing.category);
      setNumber(existing.expenseId);
      setInvoiceNo(existing.originalInvoiceNo);
      setDateIso(toIso(existing.date, existing.time));
      setPaymentMode(existing.paymentMode);
      setAccountId(postedEntryFor("expense", existing.id)?.accountId ?? "");
      setParty(existing.vendor);
      setNote(existing.internalNotes);
      setAttachment(existing.attachment);
      setAttachmentName(existing.attachment ? "Bill / receipt" : "");
      setLines(linesFor(existing));
      setDirty(false);
    } else if (loadedFor.current !== "new") {
      loadedFor.current = "new";
      setGst(settings.gstDefault);
      setDirty(false);
    }
  }, [isEdit, existing, settings.gstDefault]);

  // New expense: keep the suggested number in step with the date and the company's numbering settings until the user types their own.
  const { date, time } = splitIso(dateIso);
  useEffect(() => {
    if (isEdit || numberTouched) return;
    setNumber(suggestExpenseNumber(date));
  }, [isEdit, numberTouched, date, settings.prefixEnabled, settings.prefix, settings.nextNumber, all.length]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { if (!savedOnce.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };

  const totals = useMemo(() => expenseTotals(lines, gst), [lines, gst]);
  const categoryOptions = useMemo(() => categories.map((c) => ({ label: c.label, value: c.label })), [categories]);
  const accountOptions = useMemo(
    () => [{ label: "Automatic", value: "" }, ...cbAccounts.filter((a) => a.active || a.id === accountId).map((a) => ({ label: `${a.name}  ·  ${formatINR(balanceOf(a.id))}`, value: a.id }))],
    [cbAccounts, accountId, balanceOf],
  );
  const pickedCount = (itemId: string) => lines.filter((l) => l.itemId === itemId).length;
  const numberTaken = !!number.trim() && isExpenseNumberTaken(number, existing?.id);

  function addItemLine(it: ExpenseItem) {
    setLines((ls) => [...ls, { id: newLineId(), itemId: it.id, name: it.name, qty: 1, rate: it.defaultRate, gstRate: it.gstRate }]);
    if (!category && it.category) setCategory(it.category);
    setDirty(true);
  }
  const addCustomLine = () => { setLines((ls) => [...ls, { id: newLineId(), name: "", qty: 1, rate: 0, gstRate: 0 }]); setDirty(true); };
  const patchLine = (id: string, p: Partial<ExpenseLine>) => { setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l))); setDirty(true); };
  const removeLine = (id: string) => { setLines((ls) => ls.filter((l) => l.id !== id)); setDirty(true); };

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast.error("That file is too large", { description: "Choose a bill or photo under 5 MB." }); return; }
    setAttachmentName(f.name);
    const r = new FileReader();
    r.onload = () => { setAttachment(r.result as string); setDirty(true); };
    r.readAsDataURL(f);
  }

  const backHref = isEdit && existing ? `/expenses/${existing.id}` : "/expenses";
  const leave = () => { if (dirty && !savedOnce.current) setLeaveOpen(true); else router.push(backHref); };

  async function save() {
    if (!canSave || saving) return;
    setTried(true);
    const named = lines.filter((l) => l.name.trim());
    if (!requireFields([
      ["Expense category", !category],
      ["Expense number", !number.trim()],
      ["Payment mode", !paymentMode],
      ["Date", !dateIso],
      ["At least one expense item", named.length === 0],
      ["Item name on every line", lines.length > 0 && named.length !== lines.length],
      ["Amount greater than 0", named.length > 0 && !(totals.total > 0)],
    ])) return;
    if (numberTaken) { toast.error("That expense number is already used", { description: "Choose a different number." }); return; }

    const actor = currentUser?.name ?? "";
    const fields = {
      category,
      amount: totals.total,
      paymentMode: paymentMode as PaymentMode,
      description: summariseLines(lines, note.trim() || category),
      vendor: party.trim(),
      attachment,
      date,
      time,
      internalNotes: note.trim(),
      items: lines,
      gstEnabled: gst,
      taxAmount: totals.tax,
      originalInvoiceNo: invoiceNo.trim(),
    };
    setSaving(true);
    try {
      if (isEdit && existing) {
        const previous = { ...existing };
        const updated = await updateExpense(existing.id, { ...fields, employee: existing.employee, createdBy: existing.createdBy });
        if (!updated) throw new Error("The expense could not be found");
        setNextPaymentAccount(accountId);
        emitExpenseUpdated(updated, previous, accounting, actor);
        savedOnce.current = true;
        toast.success(`${updated.expenseId} updated`);
        router.push(`/expenses/${updated.id}`);
      } else {
        const created = await addExpense({ ...fields, employee: "", createdBy: actor, expenseId: number.trim() });
        setNextPaymentAccount(accountId);
        emitExpenseCreated(created, accounting, actor);
        savedOnce.current = true;
        toast.success(`${created.expenseId} saved`, { description: `${formatINR(created.amount)} recorded under ${created.category}` });
        router.push("/expenses");
      }
    } catch (e) {
      toast.error("Could not save the expense", { description: e instanceof Error ? e.message : undefined });
      setSaving(false);
    }
  }

  if (!canSave) return <NoPermission title={isEdit ? "Edit expense" : "Create expense"} subtitle={`Ask an administrator for the ${isEdit ? "Edit" : "Create"} Expense permission.`} />;
  if (isEdit && !existing) return <div className="grid h-64 place-items-center text-[14px] text-muted-foreground">Loading expense…</div>;
  if (isEdit && existing?.status === "cancelled") return <NoPermission title="Cancelled expense" subtitle="A cancelled expense can no longer be edited." />;

  return (
    <div className="mx-auto w-full max-w-[1180px] space-y-5 pb-8">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white shadow-[0_8px_22px_-14px_rgba(43,63,168,0.7)]">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={leave} aria-label="Go back" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/30 bg-white/10 transition hover:bg-white/25">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><Receipt className="h-5 w-5" /></span>
          <div className="min-w-0">
            <h1 className="font-display truncate text-[1.15rem] font-bold leading-tight">{isEdit ? "Edit Expense" : "Create Expense"}</h1>
            <p className="truncate text-[12px] font-medium text-white/80">{isEdit ? existing?.expenseId : "Record money your business spent"}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => setSettingsOpen(true)} aria-label="Quick expense settings" title="Quick expense settings" className="grid h-10 w-10 place-items-center rounded-xl border border-white/30 bg-white/10 transition hover:bg-white/25">
            <Settings2 className="h-5 w-5" />
          </button>
          <button type="button" onClick={leave} className="h-10 rounded-xl border border-white/30 bg-white/10 px-5 text-[13.5px] font-semibold transition hover:bg-white/25">Cancel</button>
          <button type="button" onClick={save} disabled={saving} className="h-10 rounded-xl bg-white px-6 text-[13.5px] font-bold text-[#2B3FA8] shadow-sm transition hover:bg-[#EEF1FD] disabled:opacity-60">{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <FormSectionCard title="Expense details" icon={FileText} tone="blue" bodyClassName="flex flex-col gap-4 p-5">
          <SettingsSwitchRow title="Expense with GST" description="Turn on when the bill has GST. Each item then gets a GST rate." checked={gst} onChange={touch(setGst)} />
          <div className="space-y-1.5">
            <Label>Expense category <span className="rox-req">*</span></Label>
            <RSelect
              value={category}
              onChange={touch(setCategory)}
              options={categoryOptions}
              placeholder="Select category"
              searchable
              searchPlaceholder="Search categories…"
              required={tried && !category}
              onAddNew={canCreateCategory ? async (name) => { const c = await addCategory(name); setCategory(c.label); setDirty(true); } : undefined}
              addLabel='Add category "{name}"'
            />
          </div>
          <div className="space-y-1.5">
            <Label>
              Expense number <span className="rox-req">*</span>
              <InfoHint className="ml-1.5">{isEdit ? "The number stays the same after saving, because the ledger and Cash & Bank refer to it." : "Filled in for you. Change the prefix and sequence from the gear icon at the top."}</InfoHint>
            </Label>
            <Input
              value={number}
              disabled={isEdit}
              invalid={(tried && !number.trim()) || numberTaken}
              placeholder="e.g. EXP-0001"
              className="max-w-[260px]"
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setNumber(e.target.value); setNumberTouched(true); setDirty(true); }}
            />
            {numberTaken && <p className="text-[12px] font-medium text-rose-600">This number is already used by another expense.</p>}
          </div>
        </FormSectionCard>

        <FormSectionCard title="Payment & reference" icon={Wallet} tone="violet" bodyClassName="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Original invoice number <InfoHint className="ml-1.5">The number printed on the bill you received from the supplier.</InfoHint></Label>
            <Input value={invoiceNo} placeholder="e.g. INV/24-25/118" onChange={(e: React.ChangeEvent<HTMLInputElement>) => touch(setInvoiceNo)(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Date <span className="rox-req">*</span></Label>
            <DateTimeField value={dateIso} onChange={touch(setDateIso)} title="Expense date & time" placeholder="Pick date" invalid={tried && !dateIso} />
          </div>
          <div className="space-y-1.5">
            <Label>Payment mode <span className="rox-req">*</span></Label>
            <RSelect value={paymentMode} onChange={touch(setPaymentMode)} options={PAYMENT_MODE_OPTIONS} placeholder="Select" required={tried && !paymentMode} />
          </div>
          <div className="space-y-1.5">
            <Label>Paid from account <InfoHint className="ml-1.5">Pick the account the money left so its balance in Cash &amp; Bank stays true. On Automatic, cash comes out of Cash in hand and anything else shows as Unlinked until you move it.</InfoHint></Label>
            <RSelect value={accountId} onChange={touch(setAccountId)} options={accountOptions} placeholder="Automatic" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Party name <InfoHint className="ml-1.5">Who you paid, for example a shop or supplier. Shown in the Expenses list and in Cash &amp; Bank.</InfoHint></Label>
            <Input value={party} list="expense-parties" placeholder="Search a supplier or type a name" onChange={(e: React.ChangeEvent<HTMLInputElement>) => touch(setParty)(e.target.value)} />
            <datalist id="expense-parties">{vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-amber-700">Notes</Label>
            <Textarea className={cn("min-h-[84px]", NOTE_INPUT)} value={note} placeholder="Enter notes" onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => touch(setNote)(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <input ref={fileRef} type="file" accept="image/*,.pdf" className="hidden" onChange={onFile} />
            {attachment ? (
              <div className="flex items-center gap-3 rounded-xl border border-input bg-card px-3.5 py-2.5">
                <Paperclip className="h-4 w-4 text-emerald-600" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{attachmentName || "Bill / receipt"}</span>
                <button type="button" aria-label="Remove bill" onClick={() => { setAttachment(null); setAttachmentName(""); setDirty(true); if (fileRef.current) fileRef.current.value = ""; }} className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
              </div>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50/50 px-4 py-3 text-left transition hover:border-[#4361EE]/50 hover:bg-[#EEF1FD]/40">
                <Upload className="h-5 w-5 text-zinc-400" />
                <span><span className="block text-[13px] font-semibold text-zinc-700">Attach the bill (optional)</span><span className="block text-[11.5px] text-muted-foreground">Photo or PDF, up to 5 MB</span></span>
              </button>
            )}
          </div>
        </FormSectionCard>
      </div>

      {/* Items */}
      <FormSectionCard title="Expense items" icon={ListPlus} tone="emerald" bodyClassName="p-0">
        {lines.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed text-[13.5px]">
              <colgroup>
                <col style={{ width: 44 }} />
                <col />
                <col style={{ width: 96 }} />
                <col style={{ width: 150 }} />
                {gst && <col style={{ width: 130 }} />}
                {gst && <col style={{ width: 110 }} />}
                <col style={{ width: 130 }} />
                <col style={{ width: 52 }} />
              </colgroup>
              <thead>
                <tr className="bg-[#EEF1FD] text-left text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">
                  <th className="px-3 py-2.5">#</th>
                  <th className="px-2 py-2.5">Item</th>
                  <th className="px-2 py-2.5">Qty</th>
                  <th className="px-2 py-2.5">Rate (₹)</th>
                  {gst && <th className="px-2 py-2.5">GST</th>}
                  {gst && <th className="px-2 py-2.5 text-right">GST (₹)</th>}
                  <th className="px-2 py-2.5 text-right">Amount</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const tax = lineTotal(l, gst) - (l.qty || 0) * (l.rate || 0);
                  return (
                    <tr key={l.id} className="border-t border-zinc-300 align-middle">
                      <td className="px-3 py-3 text-muted-foreground">{i + 1}</td>
                      <td className="px-2 py-3">
                        <Input value={l.name} placeholder="Item name" invalid={tried && !l.name.trim()} onChange={(e: React.ChangeEvent<HTMLInputElement>) => patchLine(l.id, { name: e.target.value })} className="h-10" />
                      </td>
                      <td className="px-2 py-3"><NumericInput value={l.qty} min={0} placeholder="1" onChange={(n) => patchLine(l.id, { qty: n })} className="h-10" /></td>
                      <td className="px-2 py-3"><NumericInput value={l.rate} min={0} placeholder="0" onChange={(n) => patchLine(l.id, { rate: n })} className="h-10" /></td>
                      {gst && <td className="px-2 py-3"><GstRateSelect value={l.gstRate} onChange={(r) => patchLine(l.id, { gstRate: r })} className="h-10" /></td>}
                      {gst && <td className="px-2 py-3 text-right tabular-nums text-muted-foreground">{formatINR(Math.round(tax * 100) / 100)}</td>}
                      <td className="px-2 py-3 text-right font-semibold tabular-nums">{formatINR(lineTotal(l, gst))}</td>
                      <td className="px-2 py-3 text-center">
                        <button type="button" aria-label={`Remove ${l.name || "line"}`} onClick={() => removeLine(l.id)} className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className={cn("flex flex-col gap-2 p-4", lines.length > 0 && "border-t border-zinc-300")}>
          <button type="button" onClick={() => setItemsOpen(true)} className={cn("flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#4361EE]/60 bg-[#EEF1FD]/40 text-[14px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]", tried && lines.length === 0 && "border-rose-400 text-rose-600")}>
            <Plus className="h-4 w-4" /> Add Item
          </button>
          <button type="button" onClick={addCustomLine} className="self-start text-[12.5px] font-semibold text-muted-foreground transition hover:text-[#4361EE]">+ Add a one-off line without saving it as an item</button>
        </div>
        <div className="flex flex-col items-end gap-1.5 border-t border-zinc-300 bg-muted/30 px-5 py-4">
          {gst && (
            <>
              <div className="flex w-full max-w-[360px] justify-between text-[13px] text-muted-foreground"><span>Amount before GST</span><span className="tabular-nums">{formatINR(totals.subtotal)}</span></div>
              <div className="flex w-full max-w-[360px] justify-between text-[13px] text-muted-foreground"><span>GST</span><span className="tabular-nums">{formatINR(totals.tax)}</span></div>
            </>
          )}
          <div className="flex w-full max-w-[360px] items-center justify-between gap-6">
            <span className="font-display text-[1.05rem] font-semibold">Total Expense Amount</span>
            <span className="flex h-10 min-w-[150px] items-center justify-between overflow-hidden rounded-lg bg-[#EEF1FD] text-[1.05rem] font-extrabold tabular-nums">
              <span className="grid h-full w-9 place-items-center bg-[#DCE3FC] text-[#3347B8]">₹</span>
              <span className="px-3">{totals.total.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
            </span>
          </div>
        </div>
      </FormSectionCard>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={leave}>Cancel</Button>
        <Button onClick={save} disabled={saving}>{saving ? "Saving…" : isEdit ? "Save changes" : "Save expense"}</Button>
      </div>

      <ExpenseItemsModal open={itemsOpen} onClose={() => setItemsOpen(false)} onPick={addItemLine} pickedCount={pickedCount} showGst={gst} />
      <ExpenseSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <ConfirmDialog
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        onConfirm={() => { savedOnce.current = true; router.push(backHref); }}
        title="Leave without saving?"
        description="What you entered on this expense will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep editing"
      />
    </div>
  );
}
