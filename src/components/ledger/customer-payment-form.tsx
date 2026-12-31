"use client";
/* Receive money from a customer. Pick which of their open invoices it pays (oldest first by default, part payments
   allowed). Each invoice is updated exactly as the invoice page's "Update Payment" does, so the receipt lands in Cash & Bank,
   the Daily Ledger and the customer's ledger with the right store. */
import { useEffect, useMemo, useState } from "react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label, Select } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { useAccountOptions } from "@/components/cash-bank/forms";
import { fmtDate } from "@/components/inventory/doc-ui";
import { useCashBank } from "@/lib/cash-bank-context";
import { setNextPaymentAccount } from "@/lib/cash-bank-store";
import { useStore } from "@/lib/store";
import { isCashAccount } from "@/lib/cash-bank";
import type { Invoice, InvoiceStatus } from "@/lib/mock-data";
import { cn, formatINR } from "@/lib/utils";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const owedOn = (i: Pick<Invoice, "total" | "paidAmount">) => Math.max(0, r2(i.total - (i.paidAmount || 0)));
const MODES = [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "bank_transfer", label: "Bank transfer" }, { value: "cheque", label: "Cheque" }];

export function CustomerPaymentForm({ open, onClose, customerName, invoices, invoiceId, onSaved }: {
  open: boolean; onClose: () => void; customerName: string; /** The customer's issued invoices; only those with a balance are listed. */ invoices: Invoice[]; invoiceId?: string; onSaved?: () => void;
}) {
  const { updateInvoice } = useStore();
  const { cashAccounts, accounts } = useCashBank();
  const accountOptions = useAccountOptions();
  const list = useMemo(() => invoices.filter((i) => owedOn(i) > 0).sort((a, b) => (a.dueDate || a.createdAt).localeCompare(b.dueDate || b.createdAt) || a.createdAt.localeCompare(b.createdAt)), [invoices]);
  const [amount, setAmount] = useState(""); const [mode, setMode] = useState("cash"); const [acc, setAcc] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>({}); const [saving, setSaving] = useState(false); const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setMode("cash"); setAcc(cashAccounts[0]?.id ?? ""); setError("");
    const one = invoiceId ? list.find((i) => i.id === invoiceId) : undefined;
    if (one) { setAlloc({ [one.id]: String(owedOn(one)) }); setAmount(String(owedOn(one))); } else { setAlloc({}); setAmount(""); }
  }, [open, invoiceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const amt = Number(amount) || 0;
  const applied = r2(Object.values(alloc).reduce((n, v) => n + (Number(v) || 0), 0));
  const rest = r2(amt - applied);
  const owedTotal = r2(list.reduce((n, i) => n + owedOn(i), 0));
  function spread(total = amt) {
    const m: Record<string, string> = {}; let left = total;
    for (const i of list) { if (left <= 0) break; const a = Math.min(owedOn(i), left); m[i.id] = String(r2(a)); left = r2(left - a); }
    setAlloc(m); return m;
  }
  const setOne = (id: string, v: string) => setAlloc((p) => ({ ...p, [id]: v.replace(/[^0-9.]/g, "") }));
  const account = accounts.find((a) => a.id === acc);

  async function save() {
    let use = alloc;
    if (amt > 0 && applied === 0) use = spread(); // nothing ticked: pay oldest first
    const rows = Object.entries(use).map(([id, v]) => ({ inv: list.find((i) => i.id === id)!, pay: r2(Number(v) || 0) })).filter((r) => r.inv && r.pay > 0);
    const total = r2(rows.reduce((n, r) => n + r.pay, 0));
    if (!(amt > 0)) return setError("Enter the amount received.");
    if (rows.length === 0) return setError("There is no open invoice to apply it to.");
    if (rows.some((r) => r.pay > owedOn(r.inv) + 0.005)) return setError("An invoice is getting more than it still owes.");
    if (Math.abs(total - amt) > 0.005) return setError(total > amt ? `Applied ${formatINR(total)} is more than the ${formatINR(amt)} received.` : `${formatINR(amt - total)} is not applied to any invoice. Customer advances are not kept here: apply it all or lower the amount.`);
    if (!acc) return setError("Choose the account the money went into.");
    setError(""); setSaving(true);
    try {
      for (const r of rows) {
        const paid = r2((r.inv.paidAmount || 0) + r.pay);
        const status: InvoiceStatus = paid >= r.inv.total - 0.005 ? "paid" : "partial";
        setNextPaymentAccount(acc);
        await updateInvoice(r.inv.id, { paidAmount: paid, status, paymentMode: mode });
      }
      toast.success(`${formatINR(total)} received`, { description: `${customerName} · ${rows.length} invoice${rows.length === 1 ? "" : "s"}` });
      onSaved?.(); onClose();
    } finally { setSaving(false); }
  }

  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={Wallet} width="max-w-3xl" title="Receive customer payment" subtitle="Money the customer paid. Choose the invoices it settles; each one is updated and posted to Cash & Bank."
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving || list.length === 0}>Receive payment</Button></div>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label>Customer</Label><div className="mt-1.5 flex h-[38px] items-center justify-between rounded-xl border border-border bg-muted/40 px-3 text-[14px] font-semibold"><span className="truncate">{customerName}</span><span className="text-[12.5px] font-bold text-rose-600">Owes {formatINR(owedTotal)}</span></div></div>
        <div><Label>Amount received (₹) *</Label><Input className="mt-1.5 font-semibold" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" /></div>
        <div><Label>Payment mode</Label><Select className="mt-1.5 h-[38px]" value={mode} onChange={(e) => { setMode(e.target.value); if (e.target.value === "cash" && account && !isCashAccount(account)) setAcc(cashAccounts[0]?.id ?? ""); }} options={MODES} /></div>
        <div className="sm:col-span-2"><Label>Received in account *</Label><Select className="mt-1.5 h-[38px]" value={acc} onChange={(e) => setAcc(e.target.value)} options={accountOptions} placeholder="Select account" /></div>
      </div>
      <div className="space-y-2 pt-3">
        <div className="flex items-center justify-between"><Label>Apply to open invoices</Label><Button size="sm" variant="outline" disabled={amt <= 0 || list.length === 0} onClick={() => spread()}>Pay oldest first</Button></div>
        {list.length === 0 ? <p className="rounded-xl border border-dashed border-input px-3 py-3 text-[12.5px] text-muted-foreground">{customerName} has no open invoices.</p> : (
          <ul className="max-h-[280px] divide-y divide-border overflow-y-auto rounded-xl border border-border rox-grid-scroll">
            {list.map((i) => {
              const out = owedOn(i); const on = alloc[i.id] !== undefined;
              return (
                <li key={i.id} className={cn("flex flex-wrap items-center gap-3 px-3 py-2.5 text-[13px]", on && "bg-[#F7F9FF]")}>
                  <Checkbox checked={on} onChange={(v) => setAlloc((p) => { const n = { ...p }; if (v) n[i.id] = String(Math.min(out, Math.max(rest, 0) || out)); else delete n[i.id]; return n; })} aria-label={`Pay ${i.id}`} />
                  <div className="min-w-0 flex-1"><p className="font-semibold">{i.id} <span className="font-normal text-muted-foreground">· {fmtDate(i.createdAt)}</span></p><p className="text-[11.5px] text-muted-foreground">Total {formatINR(i.total)} · received {formatINR(i.paidAmount || 0)} · owes <b className="text-foreground">{formatINR(out)}</b>{i.dueDate ? ` · due ${fmtDate(i.dueDate)}` : ""}</p></div>
                  {on && <Input className="h-[32px] w-32 text-right tabular-nums" inputMode="decimal" value={alloc[i.id]} onChange={(e) => setOne(i.id, e.target.value)} aria-label={`Amount for ${i.id}`} />}
                </li>
              );
            })}
          </ul>
        )}
        <p className={cn("text-[12.5px]", rest < -0.005 ? "font-semibold text-rose-600" : "text-muted-foreground")}>Applied {formatINR(applied)} of {formatINR(amt)}{rest > 0.005 ? ` · ${formatINR(rest)} not applied yet` : rest < -0.005 ? " · more than the amount received" : ""}</p>
      </div>
      {error && <p role="alert" className="text-[12.5px] font-semibold text-rose-600">{error}</p>}
    </RoxCenteredForm>
  );
}
