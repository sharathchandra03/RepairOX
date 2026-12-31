"use client";
/* Cash & Bank dialogs: Add / edit account, Add or reduce money, Transfer money, Transfer all transactions, Void.
   All are RoxCenteredForm (brand header). Every number they show comes from useCashBank(), the same figures as the page. */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Landmark, PlusCircle, Scale, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { SwitchRow } from "@/components/inventory/choice-chips";
import { requireFields } from "@/lib/form-validation";
import { toast } from "@/components/ui/toaster";
import { useCashBank } from "@/lib/cash-bank-context";
import { useStoreContext } from "@/lib/store-context";
import { UNLINKED_ID, categoriesFor, dayToIso, isoToDay, parseAmount, todayIso, validateBankDraft, type BankDraft } from "@/lib/cash-bank";
import type { FinanceAccount } from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

/** Opens the Add account dialog from a dropdown; the callback receives the new account's id so the caller can select it. */
export type AddAccountOpener = (onCreated: (id: string) => void) => void;

export function MoneyInput({ value, onChange, placeholder = "0", autoFocus, invalid, signed }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; invalid?: boolean; signed?: "+" | "−" }) {
  return (
    <div className="relative mt-1.5">
      <span className={cn("pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-[13px] font-semibold", signed === "+" ? "text-emerald-600" : signed === "−" ? "text-rose-600" : "text-muted-foreground")}>{signed ? `${signed} ₹` : "₹"}</span>
      <Input className={cn("h-[38px]", signed ? "pl-14" : "pl-8", "tabular-nums")} inputMode="decimal" autoFocus={autoFocus} aria-invalid={invalid || undefined} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))} />
    </div>
  );
}

/** "+ Add remarks" link that opens an amber notes box (notes colour standard). */
export function Remarks({ value, onChange, open, setOpen }: { value: string; onChange: (v: string) => void; open: boolean; setOpen: (v: boolean) => void }) {
  if (!open && !value) return <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#4361EE] hover:underline"><StickyNote className="h-3.5 w-3.5" />Add remarks</button>;
  return (
    <div>
      <Label className="text-amber-700">Remarks</Label>
      <Textarea className="mt-1.5 min-h-[64px] border-amber-300 bg-amber-50/60 focus:border-amber-500" value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. Deposited the day's cash" />
    </div>
  );
}

export function useAccountOptions(excludeId = "", onlyIds?: string[]) {
  const { accounts, balanceOf } = useCashBank();
  return useMemo(() => accounts.filter((a) => (a.active || onlyIds?.includes(a.id)) && a.id !== excludeId).map((a) => ({ label: `${a.name}  ·  ${formatINR(balanceOf(a.id))}`, value: a.id })), [accounts, balanceOf, excludeId, onlyIds]);
}

/** A read-only figure laid out exactly like a field (label + 38px box), so it lines up with the inputs beside it. */
export const BalanceLine = ({ label, value, tone }: { label: string; value: number; tone?: "up" | "down" }) => (
  <div>
    <Label>{label}</Label>
    <div className={cn("mt-1.5 flex h-[38px] items-center rounded-xl border border-border bg-muted/40 px-3 text-[14px] font-bold tabular-nums", value < 0 && "text-rose-600", tone === "up" && value >= 0 && "text-emerald-700")}>{formatINR(value)}</div>
  </div>
);

/* ── Add / reduce money ─────────────────────────────────────────────────── */
export function AdjustForm({ open, onClose, accountId, onAddAccount }: { open: boolean; onClose: () => void; accountId?: string; onAddAccount?: AddAccountOpener }) {
  const { adjust, balanceOf, accounts, cashAccounts, canManage } = useCashBank();
  const { stores, activeStoreId } = useStoreContext();
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const [acc, setAcc] = useState(""); const [op, setOp] = useState<"add" | "reduce">("add");
  const [store, setStore] = useState(""); const [category, setCategory] = useState("");
  const [amount, setAmount] = useState(""); const [date, setDate] = useState(new Date().toISOString());
  const [remarks, setRemarks] = useState(""); const [remarksOpen, setRemarksOpen] = useState(false); const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    setAcc(accountId && accountId !== UNLINKED_ID ? accountId : cashAccounts[0]?.id ?? "");
    setOp("add"); setCategory(""); setAmount(""); setDate(new Date().toISOString()); setRemarks(""); setRemarksOpen(false);
    // Default to the store the user is working in; with All Shops (or several stores) they must choose.
    setStore(activeStoreId && liveStores.some((s) => s.id === activeStoreId) ? activeStoreId : liveStores.length === 1 ? liveStores[0].id : "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useAccountOptions();
  const categoryOptions = useMemo(() => categoriesFor(op).map((c) => ({ label: c, value: c })), [op]);
  const current = acc ? balanceOf(acc) : 0;
  const amt = parseAmount(amount);
  const next = op === "add" ? current + amt : current - amt;
  const needStore = liveStores.length > 0;
  const storeOptions = useMemo(() => liveStores.map((s) => ({ label: s.name, value: s.id })), [liveStores]);
  function pickOp(o: "add" | "reduce") { setOp(o); if (!categoriesFor(o).includes(category)) setCategory(""); }
  async function save() {
    if (!requireFields([["Store", needStore && !store], ["Account", !acc], ["Category", !category], ["Amount", !amt]])) return;
    if (op === "reduce" && amt > current + 0.005) { toast.error("That is more than the account holds", { description: `Balance is ${formatINR(current)}.` }); return; }
    setSaving(true);
    try { if (await adjust({ accountId: acc, op, amount: amt, date: isoToDay(date), remarks: remarks.trim(), storeId: store, category })) { toast.success(op === "add" ? "Money added" : "Money reduced", { description: `${accounts.find((a) => a.id === acc)?.name} is now ${formatINR(next)}.` }); onClose(); } } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={Scale} width="max-w-md" title="Add / reduce money" subtitle="Record money added to or taken out of an account, under a voucher category and a store." canEdit={canManage}
      readOnlyFooter={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>Save</Button></div>}>
      <div className="space-y-4">
        <div><Label>Adjust money in *</Label><Select className="mt-1.5 h-[38px]" value={acc} onChange={(e) => setAcc(e.target.value)} options={options} placeholder="Select account" onAddNew={onAddAccount ? () => onAddAccount(setAcc) : undefined} addLabel="Add account" /></div>
        <div>
          <Label>Add or reduce</Label>
          <div className="mt-1.5 grid grid-cols-2 gap-3">
            {(["add", "reduce"] as const).map((o) => (
              <button key={o} type="button" onClick={() => pickOp(o)} aria-pressed={op === o}
                className={cn("h-[38px] rounded-xl border text-[13px] font-semibold transition", op === o ? (o === "add" ? "border-emerald-500 bg-emerald-50 text-emerald-700 ring-2 ring-emerald-500/15" : "border-rose-500 bg-rose-50 text-rose-700 ring-2 ring-rose-500/15") : "border-input bg-card text-muted-foreground hover:border-[#4361EE]/40")}>
                {o === "add" ? "+ Add money" : "− Reduce money"}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label>Category *</Label>
            <Select className="mt-1.5 h-[38px]" value={category} onChange={(e) => setCategory(e.target.value)} options={categoryOptions} placeholder={op === "add" ? "Receipt voucher" : "Payment voucher"} />
          </div>
          {needStore && (
            <div>
              <Label>Store *</Label>
              <Select className="mt-1.5 h-[38px]" value={store} onChange={(e) => setStore(e.target.value)} options={storeOptions} placeholder="Select store" />
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <BalanceLine label="Current balance" value={current} />
          <div><Label>Date</Label><div className="mt-1.5"><DateTimeField value={date} onChange={setDate} title="Date" /></div></div>
        </div>
        <div><Label>Enter amount *</Label><MoneyInput value={amount} onChange={setAmount} signed={op === "add" ? "+" : "−"} autoFocus /></div>
        <div><BalanceLine label="New balance" value={amt ? next : current} tone={amt ? (op === "add" ? "up" : undefined) : undefined} /></div>
        <Remarks value={remarks} onChange={setRemarks} open={remarksOpen} setOpen={setRemarksOpen} />
      </div>
    </RoxCenteredForm>
  );
}

/* ── Transfer money ─────────────────────────────────────────────────────── */
export function TransferForm({ open, onClose, fromId, onAddAccount }: { open: boolean; onClose: () => void; fromId?: string; onAddAccount?: AddAccountOpener }) {
  const { transfer, balanceOf, accounts, cashAccounts, canManage } = useCashBank();
  const { stores, activeStoreId } = useStoreContext();
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const storeOptions = useMemo(() => liveStores.map((s) => ({ label: s.name, value: s.id })), [liveStores]);
  const [store, setStore] = useState("");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [amount, setAmount] = useState(""); const [date, setDate] = useState(new Date().toISOString());
  const [remarks, setRemarks] = useState(""); const [remarksOpen, setRemarksOpen] = useState(false); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setFrom(fromId && fromId !== UNLINKED_ID ? fromId : cashAccounts[0]?.id ?? ""); setTo(""); setAmount(""); setDate(new Date().toISOString()); setRemarks(""); setRemarksOpen(false);
    setStore(activeStoreId && liveStores.some((s) => s.id === activeStoreId) ? activeStoreId : liveStores.length === 1 ? liveStores[0].id : ""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromOptions = useAccountOptions();
  const toOptions = useAccountOptions(from);
  const current = from ? balanceOf(from) : 0;
  const amt = parseAmount(amount);
  const over = amt > current + 0.005;
  async function save() {
    if (!requireFields([["Store", liveStores.length > 0 && !store], ["Transfer from", !from], ["Transfer to", !to], ["Amount", !amt]])) return;
    if (from === to) { toast.error("Pick two different accounts"); return; }
    if (over) { toast.error("That is more than the account holds", { description: `Balance is ${formatINR(current)}.` }); return; }
    setSaving(true);
    try { if (await transfer({ fromId: from, toId: to, amount: amt, date: isoToDay(date), remarks: remarks.trim(), storeId: store })) { toast.success("Money transferred", { description: `${formatINR(amt)} from ${accounts.find((a) => a.id === from)?.name} to ${accounts.find((a) => a.id === to)?.name}.` }); onClose(); } } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={ArrowLeftRight} width="max-w-md" title="Transfer balance" subtitle="Move money between your cash and bank accounts. Both sides are recorded." canEdit={canManage}
      readOnlyFooter={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>Save</Button></div>}>
      <div className="space-y-4">
        {liveStores.length > 0 && <div><Label>Store *</Label><Select className="mt-1.5 h-[38px]" value={store} onChange={(e) => setStore(e.target.value)} options={storeOptions} placeholder="Select store" /></div>}
        <div><Label>Transfer money from *</Label><Select className="mt-1.5 h-[38px]" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value === to) setTo(""); }} options={fromOptions} placeholder="Select account" onAddNew={onAddAccount ? () => onAddAccount(setFrom) : undefined} addLabel="Add account" /></div>
        <div><Label>Transfer money to *</Label><Select className="mt-1.5 h-[38px]" value={to} onChange={(e) => setTo(e.target.value)} options={toOptions} placeholder="Select account" onAddNew={onAddAccount ? () => onAddAccount(setTo) : undefined} addLabel="Add account" /></div>
        <div className="grid grid-cols-2 gap-4">
          <BalanceLine label="Current balance" value={current} />
          <div><Label>Date</Label><div className="mt-1.5"><DateTimeField value={date} onChange={setDate} title="Date" /></div></div>
        </div>
        <div>
          <Label>Enter amount *</Label>
          <MoneyInput value={amount} onChange={setAmount} invalid={over} autoFocus />
          {over && <p className="mt-1 text-[12px] font-medium text-rose-600">More than the {formatINR(current)} this account holds.</p>}
        </div>
        {amt > 0 && to && !over && (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-[13px]">
            <div><p className="text-muted-foreground">{accounts.find((a) => a.id === from)?.name} after</p><p className="font-bold tabular-nums">{formatINR(current - amt)}</p></div>
            <div><p className="text-muted-foreground">{accounts.find((a) => a.id === to)?.name} after</p><p className="font-bold tabular-nums">{formatINR(balanceOf(to) + amt)}</p></div>
          </div>
        )}
        <Remarks value={remarks} onChange={setRemarks} open={remarksOpen} setOpen={setRemarksOpen} />
      </div>
    </RoxCenteredForm>
  );
}

/* ── Add / edit account ─────────────────────────────────────────────────── */
const blank = (): BankDraft => ({ name: "", openingBalance: "", openingDate: todayIso(), withBank: false, accountNumber: "", accountNumber2: "", holderName: "", ifsc: "", bankName: "", branchName: "", upiId: "" });
const fromAccount = (a: FinanceAccount): BankDraft => ({
  name: a.name, openingBalance: a.openingBalance ? String(a.openingBalance) : "", openingDate: a.openingDate || todayIso(), withBank: !!(a.accountNumber || a.bankName || a.ifsc),
  accountNumber: a.accountNumber ?? "", accountNumber2: a.accountNumber ?? "", holderName: a.holderName ?? "", ifsc: a.ifsc ?? "", bankName: a.bankName ?? "", branchName: a.branchName ?? "", upiId: a.upiId ?? "",
});
export function AccountForm({ open, onClose, account, onSaved }: { open: boolean; onClose: () => void; account?: FinanceAccount | null; onSaved?: (a: FinanceAccount) => void }) {
  const { saveBankAccount, canManage } = useCashBank();
  const [d, setD] = useState<BankDraft>(blank()); const [saving, setSaving] = useState(false); const [tried, setTried] = useState(false);
  useEffect(() => { if (open) { setD(account ? fromAccount(account) : blank()); setTried(false); } }, [open, account]);
  const set = (p: Partial<BankDraft>) => setD((x) => ({ ...x, ...p }));
  const mismatch = d.withBank && d.accountNumber2 !== "" && d.accountNumber !== d.accountNumber2;
  const miss = (v: string) => tried && !v.trim();
  async function save() {
    setTried(true);
    const problem = validateBankDraft(d);
    if (problem) { toast.error(problem); return; }
    setSaving(true);
    try { const a = await saveBankAccount(d, account ?? undefined); if (a) { toast.success(account ? "Account updated" : "Account added", { description: a.name }); onSaved?.(a); onClose(); } } finally { setSaving(false); }
  }
  const isCash = !!account?.isCashInHand;
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={Landmark} width="max-w-2xl" title={account ? "Edit account" : "Add bank account"} subtitle={isCash ? "The cash drawer. You can change its opening balance." : "A bank account, UPI wallet or card. Payments you receive can be sent to it."} canEdit={canManage}
      readOnlyFooter={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>{account ? "Save changes" : "Submit"}</Button></div>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {!isCash && <div className="sm:col-span-2"><Label>Account name *</Label><Input className="mt-1.5" aria-invalid={miss(d.name) || undefined} value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="ex: Personal Account" /></div>}
        <div>
          <Label>Opening balance</Label>
          <MoneyInput value={d.openingBalance} onChange={(v) => set({ openingBalance: v })} placeholder="ex: 10,000" />
        </div>
        <div><Label>As of date</Label><div className="mt-1.5"><DateTimeField value={dayToIso(d.openingDate)} onChange={(iso) => set({ openingDate: isoToDay(iso) })} title="Opening balance as of" /></div></div>
        {!isCash && (
          <div className="sm:col-span-2"><SwitchRow checked={d.withBank} onChange={(v) => set({ withBank: v })} title="Add bank details" description="Account number, IFSC and branch. Leave off for a wallet or a simple named account." /></div>
        )}
        {d.withBank && !isCash && (
          <>
            <div><Label>Bank account number *</Label><Input className="mt-1.5" inputMode="numeric" aria-invalid={miss(d.accountNumber) || undefined} value={d.accountNumber} onChange={(e) => set({ accountNumber: e.target.value.replace(/\D/g, "") })} placeholder="ex: 123456789157950" /></div>
            <div>
              <Label>Re-enter bank account number *</Label>
              <Input className="mt-1.5" inputMode="numeric" aria-invalid={miss(d.accountNumber2) || mismatch || undefined} value={d.accountNumber2} onChange={(e) => set({ accountNumber2: e.target.value.replace(/\D/g, "") })} placeholder="ex: 123456789157950" />
              {mismatch && <p className="mt-1 text-[12px] font-medium text-rose-600">The two numbers do not match.</p>}
            </div>
            <div><Label>Account holder&apos;s name *</Label><Input className="mt-1.5" aria-invalid={miss(d.holderName) || undefined} value={d.holderName} onChange={(e) => set({ holderName: e.target.value })} placeholder="ex: Elisa Wolf" /></div>
            <div><Label>IFSC code *</Label><Input className="mt-1.5 uppercase" aria-invalid={miss(d.ifsc) || undefined} value={d.ifsc} maxLength={11} onChange={(e) => set({ ifsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} placeholder="ex: HDFC0000075" /></div>
            <div><Label>Bank name *</Label><Input className="mt-1.5" aria-invalid={miss(d.bankName) || undefined} value={d.bankName} onChange={(e) => set({ bankName: e.target.value })} placeholder="ex: HDFC" /></div>
            <div><Label>Branch name *</Label><Input className="mt-1.5" aria-invalid={miss(d.branchName) || undefined} value={d.branchName} onChange={(e) => set({ branchName: e.target.value })} placeholder="ex: Old Madras" /></div>
          </>
        )}
        {!isCash && <div className={cn(!d.withBank && "sm:col-span-2")}><Label>UPI ID</Label><Input className="mt-1.5" value={d.upiId} onChange={(e) => set({ upiId: e.target.value.trim() })} placeholder="ex: elisa@okhdfc" /></div>}
      </div>
    </RoxCenteredForm>
  );
}

/* ── Transfer all transactions ──────────────────────────────────────────── */
export function MoveAllForm({ open, onClose, fromId, onDone }: { open: boolean; onClose: () => void; fromId: string; onDone?: (toId: string) => void }) {
  const { moveAll, accounts, balanceOf, transactionsOf, unlinked, canManage } = useCashBank();
  const [to, setTo] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setTo(""); }, [open]);
  const from = fromId === UNLINKED_ID ? null : accounts.find((a) => a.id === fromId);
  const rows = open ? transactionsOf(fromId).filter((t) => t.status === "posted") : [];
  const options = useAccountOptions(fromId === UNLINKED_ID ? "" : fromId);
  const fromName = from?.name ?? "Unlinked transactions";
  const fromBal = from ? balanceOf(from.id) - from.openingBalance : unlinked.balance;
  async function save() {
    if (!requireFields([["Destination account", !to]])) return;
    setSaving(true);
    try { if (await moveAll(fromId, to)) { toast.success("Transactions moved", { description: `${rows.length} from ${fromName} to ${accounts.find((a) => a.id === to)?.name}.` }); onDone?.(to); onClose(); } } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={ArrowLeftRight} width="max-w-md" title="Transfer all transactions" subtitle={`Re-assign every transaction of ${fromName} to another account.`} canEdit={canManage}
      readOnlyFooter={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving || rows.length === 0}>Move {rows.length} transaction{rows.length === 1 ? "" : "s"}</Button></div>}>
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-[13px]">
          <p><b>{rows.length}</b> transaction{rows.length === 1 ? "" : "s"} · net <b className="tabular-nums">{formatINR(fromBal)}</b> will move out of <b>{fromName}</b>.</p>
          {from && from.openingBalance !== 0 && <p className="mt-1 text-muted-foreground">Its opening balance of {formatINR(from.openingBalance)} stays with it.</p>}
        </div>
        <div><Label>Move them to *</Label><Select className="mt-1.5 h-[38px]" value={to} onChange={(e) => setTo(e.target.value)} options={options} placeholder="Select account" /></div>
        <p className="text-[12.5px] text-muted-foreground">This only changes which account each transaction belongs to. Amounts, dates and parties stay as they are.</p>
      </div>
    </RoxCenteredForm>
  );
}

/* ── Void a manual entry ────────────────────────────────────────────────── */
export function VoidForm({ open, onClose, entryId, label }: { open: boolean; onClose: () => void; entryId: string; label: string }) {
  const { voidManual } = useCashBank();
  const [reason, setReason] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setReason(""); }, [open]);
  async function save() {
    setSaving(true);
    try { if (await voidManual(entryId, reason)) { toast.success("Entry voided"); onClose(); } } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={PlusCircle} width="max-w-md" title={`Void ${label}?`} subtitle="It stays on record as void and no longer counts towards the balance. A transfer is voided on both accounts."
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button variant="destructive" onClick={save} loading={saving} disabled={saving || !reason.trim()}>Void entry</Button></div>}>
      <Label>Reason *</Label>
      <Input className="mt-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered in the wrong account" />
    </RoxCenteredForm>
  );
}
