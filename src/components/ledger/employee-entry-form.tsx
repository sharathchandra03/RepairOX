"use client";
/* One dialog for everything that happens on an employee's ledger: pay salary, give an advance or a loan, take a
   repayment, book a salary without paying, or journal an adjustment. Money movements pick the Cash & Bank account
   and the store; the entry and its Cash & Bank row are written together (lib/employee-ledger.tsx). */
import { useEffect, useMemo, useState } from "react";
import { BadgeIndianRupee } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label, Select, Textarea } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { BalanceLine, MoneyInput, useAccountOptions } from "@/components/cash-bank/forms";
import { toast } from "@/components/ui/toaster";
import { requireFields } from "@/lib/form-validation";
import { useCashBank } from "@/lib/cash-bank-context";
import { useEmployeeLedger } from "@/lib/employee-ledger";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { isCashAccount, isoToDay, parseAmount } from "@/lib/cash-bank";
import { monthLabel, type EmployeeEntryKind } from "@/lib/party-ledger";
import { PAY_MODES } from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

export type EmployeeAction = "pay_salary" | "advance" | "loan" | "repayment" | "book_salary" | "adjustment";
export const ACTION_LABEL: Record<EmployeeAction, string> = {
  pay_salary: "Pay salary", advance: "Salary advance", loan: "Staff loan", repayment: "Repayment received", book_salary: "Book salary", adjustment: "Adjustment",
};
const ACTION_HINT: Record<EmployeeAction, string> = {
  pay_salary: "Books the month's salary (if not booked yet) and pays it from an account.",
  advance: "Money given to the employee before payday. It stays on their ledger until it is recovered.",
  loan: "A bigger amount the employee pays back over time. Record each repayment as it comes in.",
  repayment: "Money the employee pays back towards an advance or a loan. It goes into an account.",
  book_salary: "Records that the month's salary is due, without paying it yet.",
  adjustment: "A correction or write-off that moves no cash. Needs a note.",
};
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthOptions = () => {
  const now = new Date();
  return Array.from({ length: 15 }, (_, i) => { const d = new Date(now.getFullYear(), now.getMonth() + 2 - i, 1); return { value: monthKey(d), label: monthLabel(monthKey(d)) }; });
};

export function EmployeeEntryForm({ open, onClose, staffId, action = "pay_salary", month: presetMonth, suggestion, onSaved }: { open: boolean; onClose: () => void; staffId?: string; action?: EmployeeAction; month?: string; /** What the month's attendance says the pay should be (Payroll passes it). */ suggestion?: { amount: number; basis: string } | null; onSaved?: () => void }) {
  const { team } = usePermissions();
  const { post, entriesOf, summaryOf, canManage } = useEmployeeLedger();
  const { accounts, cashAccounts, balanceOf } = useCashBank();
  const { stores, activeStoreId } = useStoreContext();
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const storeOptions = useMemo(() => liveStores.map((s) => ({ label: s.name, value: s.id })), [liveStores]);
  const accountOptions = useAccountOptions();
  const people = useMemo(() => team.filter((m) => m.status !== "suspended" || staffId === m.id), [team, staffId]);
  const staffOptions = useMemo(() => people.map((m) => ({ label: `${m.name}${m.designation ? ` · ${m.designation}` : ""}`, value: m.id })), [people]);

  const [kind, setKind] = useState<EmployeeAction>(action);
  const [who, setWho] = useState(""); const [store, setStore] = useState(""); const [acc, setAcc] = useState(""); const [mode, setMode] = useState("bank_transfer");
  const [month, setMonth] = useState(monthKey(new Date()));
  const [salary, setSalary] = useState(""); const [recover, setRecover] = useState(""); const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString()); const [remarks, setRemarks] = useState(""); const [dir, setDir] = useState<"dr" | "cr">("dr");
  const [saving, setSaving] = useState(false);

  const person = team.find((m) => m.id === who);
  const sum = who ? summaryOf(who) : null;
  const booked = who ? entriesOf(who).find((e) => e.kind === "salary_due" && e.period === month && e.status === "posted") : undefined;
  const monthlyPay = person?.salaryAmount ?? 0;
  // reset when opened
  useEffect(() => {
    if (!open) return;
    setKind(action); setWho(staffId ?? ""); setAmount(""); setRecover(""); setRemarks(""); setDir("dr"); setDate(new Date().toISOString()); setMonth(presetMonth || monthKey(new Date()));
    setAcc(cashAccounts[0]?.id ?? ""); setMode("bank_transfer");
  }, [open, action, staffId, presetMonth]); // eslint-disable-line react-hooks/exhaustive-deps
  // follow the chosen employee: their store and their monthly salary
  useEffect(() => {
    if (!open) return;
    const home = person?.branchId && liveStores.some((s) => s.id === person.branchId) ? person.branchId : activeStoreId && liveStores.some((s) => s.id === activeStoreId) ? activeStoreId : liveStores.length === 1 ? liveStores[0].id : "";
    setStore(home);
  }, [open, who]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSalary(booked ? String(booked.amount) : monthlyPay ? String(monthlyPay) : ""); }, [who, month, booked?.id, monthlyPay]); // eslint-disable-line react-hooks/exhaustive-deps

  const account = accounts.find((a) => a.id === acc);
  const cashAcc = account ? isCashAccount(account) : true;
  const gross = parseAmount(salary), rec = Math.min(parseAmount(recover), gross);
  const net = Math.max(0, gross - rec);
  // A booked month pays what the ledger says is still owed to the employee; a fresh month pays salary less any recovery.
  const defaultPay = booked ? Math.max(0, -(sum?.balance ?? 0)) : net;
  const payNow = kind === "pay_salary" ? (amount ? parseAmount(amount) : defaultPay) : parseAmount(amount);
  const money = kind === "pay_salary" || kind === "advance" || kind === "loan" || kind === "repayment";
  const out = kind !== "repayment";
  const acctBal = acc ? balanceOf(acc) : 0;
  const owedByEmp = Math.max(sum?.balance ?? 0, 0);
  // ledger balance after this entry (Dr positive)
  const effect = kind === "pay_salary" ? (booked ? 0 : -gross) + payNow : kind === "advance" || kind === "loan" ? payNow : kind === "repayment" ? -payNow : kind === "book_salary" ? -parseAmount(amount || salary) : dir === "dr" ? payNow : -payNow;
  const after = (sum?.balance ?? 0) + effect;

  async function save() {
    if (!requireFields([
      ["Employee", !who], ["Store", liveStores.length > 0 && !store], ["Account", money && !acc], ["Salary", kind === "pay_salary" && !booked && !gross],
      ["Amount", kind !== "pay_salary" && !parseAmount(kind === "book_salary" ? amount || salary : amount)], ["Note", kind === "adjustment" && !remarks.trim()],
    ])) return;
    if (kind === "pay_salary" && payNow <= 0 && defaultPay > 0) { toast.error("Enter the amount to pay"); return; }
    if (money && out && payNow > acctBal + 0.005) { toast.error("That is more than the account holds", { description: `Balance is ${formatINR(acctBal)}.` }); return; }
    const d = isoToDay(date);
    const base = { staffId: who, staffName: person?.name ?? "", date: d, storeId: store };
    setSaving(true);
    try {
      let ok = true;
      if (kind === "pay_salary") {
        const note = [rec > 0 ? `Recovered ${formatINR(rec)} against advance / loan` : "", remarks.trim()].filter(Boolean).join(" · ");
        if (!booked) ok = await post({ ...base, kind: "salary_due", amount: gross, period: month, remarks: rec > 0 ? `Recovered ${formatINR(rec)} against advance / loan` : "" });
        if (ok && payNow > 0) ok = await post({ ...base, kind: "salary_paid", amount: payNow, period: month, accountId: acc, mode: cashAcc ? "cash" : mode, remarks: note });
      } else {
        const k: EmployeeEntryKind = kind === "book_salary" ? "salary_due" : kind;
        ok = await post({ ...base, kind: k, amount: parseAmount(kind === "book_salary" ? amount || salary : amount), period: kind === "book_salary" ? month : undefined, accountId: money ? acc : undefined, mode: money ? (cashAcc ? "cash" : mode) : undefined, remarks: remarks.trim(), direction: kind === "adjustment" ? dir : undefined });
      }
      if (ok) { toast.success(`${ACTION_LABEL[kind]} recorded`, { description: person?.name }); onSaved?.(); onClose(); }
    } finally { setSaving(false); }
  }
  const kinds: EmployeeAction[] = ["pay_salary", "advance", "loan", "repayment", "book_salary", "adjustment"];
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={BadgeIndianRupee} width="max-w-lg" title={ACTION_LABEL[kind]} subtitle={ACTION_HINT[kind]} canEdit={canManage}
      readOnlyFooter={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>Save</Button></div>}>
      <div className="space-y-4">
        <div>
          <Label>Entry type</Label>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {kinds.map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
                className={cn("h-[38px] truncate rounded-xl border px-2 text-[12.5px] font-semibold transition", kind === k ? "border-[#4361EE] bg-[#EEF1FD] text-[#3347B8] ring-2 ring-[#4361EE]/15" : "border-input bg-card text-muted-foreground hover:border-[#4361EE]/40")}>{ACTION_LABEL[k]}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div><Label>Employee *</Label><Select className="mt-1.5 h-[38px]" value={who} onChange={(e) => setWho(e.target.value)} options={staffOptions} placeholder="Select employee" disabled={!!staffId} /></div>
          {liveStores.length > 0 && <div><Label>Store *</Label><Select className="mt-1.5 h-[38px]" value={store} onChange={(e) => setStore(e.target.value)} options={storeOptions} placeholder="Select store" /></div>}
        </div>
        {sum && who && (
          <div className="grid grid-cols-2 gap-4">
            <BalanceLine label="Ledger balance now" value={sum.balance} />
            <div><Label>{sum.balance > 0 ? "To recover from the employee" : sum.balance < 0 ? "Salary owed to the employee" : "Settled"}</Label><div className="mt-1.5 flex h-[38px] items-center rounded-xl border border-border bg-muted/40 px-3 text-[13px] font-semibold text-muted-foreground">{sum.balance === 0 ? "Nothing pending" : `${formatINR(Math.abs(sum.balance))} ${sum.balance > 0 ? "Dr" : "Cr"}`}</div></div>
          </div>
        )}
        {(kind === "pay_salary" || kind === "book_salary") && (
          <div className="grid grid-cols-2 gap-4">
            <div><Label>Salary month *</Label><Select className="mt-1.5 h-[38px]" value={month} onChange={(e) => setMonth(e.target.value)} options={monthOptions()} /></div>
            <div>
              <Label>Salary for the month *</Label>
              {booked ? <div className="mt-1.5 flex h-[38px] items-center rounded-xl border border-border bg-muted/40 px-3 text-[14px] font-bold tabular-nums">{formatINR(booked.amount)} <span className="ml-2 text-[11px] font-normal text-muted-foreground">already booked</span></div> : <MoneyInput value={salary} onChange={setSalary} />}
            </div>
          </div>
        )}
        {kind === "pay_salary" && !booked && suggestion && suggestion.amount > 0 && Math.abs(suggestion.amount - gross) >= 1 && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#4361EE]/25 bg-[#EEF1FD] px-3.5 py-2.5 text-[12.5px]">
            <p className="min-w-0"><b className="text-[#3347B8]">Attendance says {formatINR(suggestion.amount)}</b><span className="block text-muted-foreground">{suggestion.basis}</span></p>
            <Button type="button" size="sm" variant="outline" className="shrink-0 rounded-full" onClick={() => setSalary(String(suggestion.amount))}>Use this</Button>
          </div>
        )}
        {kind === "pay_salary" && (
          <>
            {owedByEmp > 0 && !booked && (
              <div><Label>Recover advance / loan from this salary</Label><MoneyInput value={recover} onChange={setRecover} placeholder={`up to ${owedByEmp}`} />
                <p className="mt-1 text-[12px] text-muted-foreground">The employee owes {formatINR(owedByEmp)}. Whatever you recover is simply not paid out.</p></div>
            )}
            <div><Label>Pay now</Label><MoneyInput value={amount} onChange={setAmount} placeholder={String(defaultPay || 0)} /></div>
          </>
        )}
        {(kind === "advance" || kind === "loan" || kind === "repayment" || kind === "adjustment" || kind === "book_salary") && (
          <div>
            <Label>{kind === "book_salary" ? "Amount (leave blank to use the salary)" : "Amount *"}</Label>
            <MoneyInput value={amount} onChange={setAmount} signed={kind === "adjustment" ? (dir === "dr" ? "+" : "−") : undefined} autoFocus />
          </div>
        )}
        {kind === "adjustment" && (
          <div className="grid grid-cols-2 gap-3">
            {(["dr", "cr"] as const).map((d) => (
              <button key={d} type="button" aria-pressed={dir === d} onClick={() => setDir(d)}
                className={cn("h-[38px] rounded-xl border text-[13px] font-semibold transition", dir === d ? "border-[#4361EE] bg-[#EEF1FD] text-[#3347B8] ring-2 ring-[#4361EE]/15" : "border-input bg-card text-muted-foreground")}>{d === "dr" ? "Debit: employee owes more" : "Credit: employee owes less"}</button>
            ))}
          </div>
        )}
        {money && (
          <div className="grid grid-cols-2 gap-4">
            <div><Label>{out ? "Pay from account *" : "Received in account *"}</Label><Select className="mt-1.5 h-[38px]" value={acc} onChange={(e) => setAcc(e.target.value)} options={accountOptions} placeholder="Select account" /></div>
            {cashAcc ? <div><Label>Mode</Label><div className="mt-1.5 flex h-[38px] items-center rounded-xl border border-border bg-muted/40 px-3 text-[13px] font-semibold text-muted-foreground">Cash</div></div>
              : <div><Label>Mode</Label><Select className="mt-1.5 h-[38px]" value={mode} onChange={(e) => setMode(e.target.value)} options={PAY_MODES.filter((m) => m.value !== "cash").map((m) => ({ label: m.label.replace(/ \(.*\)/, ""), value: m.value }))} /></div>}
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div><Label>Date</Label><div className="mt-1.5"><DateTimeField value={date} onChange={setDate} title="Date" /></div></div>
          <BalanceLine label="Ledger balance after" value={after} />
        </div>
        <div>
          <Label className="text-amber-700">Notes{kind === "adjustment" ? " *" : ""}</Label>
          <Textarea className="mt-1.5 min-h-[56px] border-amber-300 bg-amber-50/60 focus:border-amber-500" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder={kind === "advance" ? "e.g. Festival advance" : kind === "loan" ? "e.g. Repay ₹2,000 a month" : "Optional"} />
        </div>
      </div>
    </RoxCenteredForm>
  );
}
