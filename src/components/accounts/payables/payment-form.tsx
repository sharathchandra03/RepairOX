"use client";
/* Record money paid to a supplier. It settles one or more of their invoices (oldest first by default, partial
   payments allowed). Anything not applied stays as an ADVANCE held for the next invoice; link it to a PO or
   proforma so it is applied automatically when that invoice is recorded. */
import { useEffect, useMemo, useState } from "react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePayables } from "@/lib/payables-context";
import { purchaseGroups } from "@/lib/party-ledger";
import { PAY_MODES, accountBalance, autoAllocate, billOutstanding, creditUnallocated, paymentUnallocated, proformaPaid, validatePayment, type PayMode, type SupplierPayment } from "@/lib/supplier-payables";
import { fmtDate } from "@/components/inventory/doc-ui";
import { cn, formatINR } from "@/lib/utils";

export type PayPrefill = { vendorName?: string; billId?: string; amount?: number; poRef?: string; proformaId?: string };

export function PaymentForm({ open, onClose, prefill, onSaved }: { open: boolean; onClose: () => void; prefill?: PayPrefill; onSaved?: (p: SupplierPayment) => void }) {
  const { vendors, docs } = useInventoryOps();
  const { bills, payments, allocations, accounts, refunds, recordPayment } = usePayables();
  const [vendorName, setVendorName] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<PayMode>("bank_transfer");
  const [accountId, setAccountId] = useState("");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState(new Date().toISOString());
  const [note, setNote] = useState("");
  const [poRef, setPoRef] = useState("");
  const [proformaId, setProformaId] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const invoicesOf = (v: string) => bills.filter((b) => b.kind === "invoice" && b.vendorName === v && billOutstanding(b, allocations) > 0);
  useEffect(() => {
    if (!open) return;
    const v = prefill?.vendorName ?? "";
    setVendorName(v); setAmount(prefill?.amount ? String(prefill.amount) : ""); setMode("bank_transfer"); setAccountId(""); setReference(""); setPaidAt(new Date().toISOString()); setNote("");
    setPoRef(prefill?.poRef ?? ""); setProformaId(prefill?.proformaId ?? ""); setError("");
    if (prefill?.billId) { const b = bills.find((x) => x.id === prefill.billId); setAlloc(b ? { [b.id]: String(prefill.amount ?? billOutstanding(b, allocations)) } : {}); if (b && !prefill.amount) setAmount(String(billOutstanding(b, allocations))); }
    else setAlloc({});
  }, [open, prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  const open_ = useMemo(() => (vendorName ? invoicesOf(vendorName).sort((a, b) => (a.dueDate || a.billDate).localeCompare(b.dueDate || b.billDate)) : []), [vendorName, bills, allocations]); // eslint-disable-line react-hooks/exhaustive-deps
  const proformas = bills.filter((b) => b.kind === "proforma" && b.vendorName === vendorName && b.status === "open");
  // Not invoiced yet: purchase orders with something still owing, and open proformas, so the payment can say what it is for.
  const payablePOs = useMemo(() => (vendorName ? purchaseGroups({ vendor: vendorName, docs, bills, payments, allocations }).filter((g) => g.kind === "po" && g.outstanding > 0.005) : []), [vendorName, docs, bills, payments, allocations]);
  const heldAdvance = payments.filter((p) => p.vendorName === vendorName && p.status === "posted").reduce((n, p) => n + paymentUnallocated(p, allocations), 0);
  const heldCredit = bills.filter((b) => b.kind === "credit_note" && b.settleAs !== "refund" && b.vendorName === vendorName).reduce((n, b) => n + creditUnallocated(b, allocations, refunds), 0);
  const activeAccounts = accounts.filter((a) => a.active || a.id === accountId);
  const acct = accounts.find((a) => a.id === accountId);
  const amt = Number(amount) || 0;
  const acctBal = acct ? accountBalance(acct, payments, refunds) : 0;
  const applied = Object.values(alloc).reduce((n, v) => n + (Number(v) || 0), 0);
  const rest = Math.round((amt - applied) * 100) / 100;

  const allocList = Object.entries(alloc).map(([billId, v]) => ({ billId, amount: Number(v) || 0 })).filter((a) => a.amount > 0);
  function spread() { const m: Record<string, string> = {}; for (const a of autoAllocate(amt, open_, allocations)) m[a.billId] = String(a.amount); setAlloc(m); }
  const setOne = (id: string, v: string) => setAlloc((p) => ({ ...p, [id]: v.replace(/[^0-9.]/g, "") }));

  async function save() {
    const e = validatePayment(amt, allocList, bills, allocations);
    if (!vendorName) e.vendor = "Choose the supplier.";
    const first = Object.values(e)[0];
    if (first) { setError(first); return; }
    setError(""); setSaving(true);
    try {
      const v = vendors.find((x) => x.name === vendorName);
      const p = await recordPayment({ vendorId: v?.id, vendorName, amount: amt, mode, account: acct?.name ?? "", accountId, reference, paidAt, poRef: rest > 0 ? poRef : "", proformaId: rest > 0 ? proformaId : "", note, allocations: allocList });
      if (!p) return;
      toast.success(`${p.id} · ${formatINR(amt)} paid${rest > 0.005 ? ` · ${formatINR(rest)} held as advance` : ""}`);
      onSaved?.(p); onClose();
    } finally { setSaving(false); }
  }

  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={Wallet} width="max-w-3xl" title="Record supplier payment" subtitle="Money you paid out. Choose the invoices it settles, or keep it as an advance."
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} disabled={saving} loading={saving}>Record payment</Button></div>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label>Supplier *</Label>
          <Select className="mt-1.5 h-[36px]" value={vendorName} onChange={(e) => { setVendorName(e.target.value); setAlloc({}); setPoRef(""); setProformaId(""); }} placeholder="Select supplier" options={vendors.filter((v) => v.active || v.name === vendorName).map((v) => ({ label: v.name, value: v.name }))} />
          {vendorName && (heldAdvance > 0 || heldCredit > 0) && <p className="mt-1.5 text-[12px] font-medium text-emerald-700">{heldAdvance > 0 ? `${formatINR(heldAdvance)} advance held` : ""}{heldAdvance > 0 && heldCredit > 0 ? " · " : ""}{heldCredit > 0 ? `${formatINR(heldCredit)} credit notes unused` : ""}. Apply them from the invoice page to reduce what you pay.</p>}</div>
        <div><Label>Amount paid (₹) *</Label><Input className="mt-1.5 font-semibold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" /></div>
        <div><Label>Paid on</Label><div className="mt-1.5"><DateTimeField value={paidAt} onChange={setPaidAt} title="Payment date" /></div></div>
        <div><Label>Payment mode</Label><Select className="mt-1.5 h-[36px]" value={mode} onChange={(e) => setMode(e.target.value as PayMode)} options={PAY_MODES.map((m) => ({ label: m.label, value: m.value }))} /></div>
        <div><Label>{mode === "cheque" ? "Cheque no." : mode === "cash" ? "Receipt / voucher no." : "UTR / transaction ID"} <span className="font-normal">(optional)</span></Label><Input className="mt-1.5" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
        <div className="sm:col-span-2"><Label>Paid from</Label>
          {activeAccounts.length === 0
            ? <p className="mt-1.5 rounded-xl border border-dashed border-input px-3 py-2.5 text-[12.5px] text-muted-foreground">No accounts set up. Add your bank or cash account in <b>Payables → Accounts</b> so each payment says where the money came from. You can still record this payment without one.</p>
            : <Select className="mt-1.5 h-[36px]" value={accountId} onChange={(e) => { setAccountId(e.target.value); const a = accounts.find((x) => x.id === e.target.value); if (a?.kind === "cash") setMode("cash"); else if (a?.kind === "upi") setMode("upi"); }} placeholder="Select account" options={[{ label: "Not specified", value: "" }, ...activeAccounts.map((a) => ({ label: `${a.name} · ${formatINR(accountBalance(a, payments, refunds))}`, value: a.id }))]} />}
          {acct && amt > acctBal && <p className="mt-1.5 text-[12px] font-medium text-amber-700">This is more than the {formatINR(acctBal)} shown for {acct.name}. Check the account or its opening balance.</p>}</div>
      </div>

      {vendorName && (
        <div className="space-y-2 pt-3">
          <div className="flex items-center justify-between"><Label>Apply to invoices</Label>
            <Button size="sm" variant="outline" disabled={amt <= 0 || open_.length === 0} onClick={spread}>Pay oldest first</Button></div>
          {open_.length === 0 ? <p className="rounded-xl border border-dashed border-input px-3 py-3 text-[12.5px] text-muted-foreground">No unpaid invoices from {vendorName}. This will be held as an advance.</p> : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {open_.map((b) => {
                const out = billOutstanding(b, allocations);
                const on = alloc[b.id] !== undefined;
                return (
                  <li key={b.id} className={cn("flex flex-wrap items-center gap-3 px-3 py-2.5 text-[13px]", on && "bg-[#F7F9FF]")}>
                    <Checkbox checked={on} onChange={(v) => setAlloc((p) => { const n = { ...p }; if (v) n[b.id] = String(Math.min(out, Math.max(rest, 0) || out)); else delete n[b.id]; return n; })} aria-label={`Pay ${b.supplierRef || b.id}`} />
                    <div className="min-w-0 flex-1"><p className="font-semibold">{b.supplierRef || b.id} <span className="font-normal text-muted-foreground">· {b.id}</span></p><p className="text-[11.5px] text-muted-foreground">Due {b.dueDate || "—"} · owed <b className="text-foreground">{formatINR(out)}</b></p></div>
                    {on && <Input className="h-[32px] w-32 text-right tabular-nums" inputMode="decimal" value={alloc[b.id]} onChange={(e) => setOne(b.id, e.target.value)} aria-label={`Amount for ${b.id}`} />}
                  </li>
                );
              })}
            </ul>
          )}
          <p className={cn("text-[12.5px]", rest < -0.005 ? "font-semibold text-rose-600" : "text-muted-foreground")}>
            Applied {formatINR(applied)} of {formatINR(amt)}{rest > 0.005 ? ` · ${formatINR(rest)} will be held as an advance for this supplier` : rest < -0.005 ? " · more than the amount paid" : ""}
          </p>
          {(open_.length === 0 || rest > 0.005) && (payablePOs.length > 0 || proformas.length > 0) && (
            <div className="space-y-2 pt-1">
              <Label>Which purchase order or proforma is this for? <span className="font-normal">(optional)</span></Label>
              <p className="text-[12px] text-muted-foreground">Not invoiced yet? Pick what you are paying. It is held as an advance for it and applied automatically when the supplier&apos;s invoice is recorded.</p>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                {payablePOs.map((g) => {
                  const on = poRef === g.id && !proformaId;
                  return (
                    <li key={g.id} className={cn("flex flex-wrap items-center gap-3 px-3 py-2.5 text-[13px]", on && "bg-[#F7F9FF]")}>
                      <Checkbox checked={on} onChange={(v) => { setProformaId(""); setPoRef(v ? g.id : ""); if (v && !amount) setAmount(String(g.outstanding)); }} aria-label={`Pay for ${g.id}`} />
                      <div className="min-w-0 flex-1"><p className="font-semibold">{g.id} <span className="font-normal text-muted-foreground">· Purchase order · {fmtDate(g.date)}</span></p><p className="text-[11.5px] text-muted-foreground">Value {formatINR(g.value)} · paid {formatINR(g.paid)} · owing <b className="text-foreground">{formatINR(g.outstanding)}</b></p></div>
                    </li>
                  );
                })}
                {proformas.map((p) => {
                  const out = Math.max(p.total - proformaPaid(p, payments), 0);
                  const on = proformaId === p.id;
                  return (
                    <li key={p.id} className={cn("flex flex-wrap items-center gap-3 px-3 py-2.5 text-[13px]", on && "bg-[#F7F9FF]")}>
                      <Checkbox checked={on} onChange={(v) => { setProformaId(v ? p.id : ""); setPoRef(v ? p.poRef : ""); if (v && !amount && out) setAmount(String(out)); }} aria-label={`Pay proforma ${p.supplierRef || p.id}`} />
                      <div className="min-w-0 flex-1"><p className="font-semibold">{p.supplierRef || p.id} <span className="font-normal text-muted-foreground">· Proforma · {fmtDate(p.billDate)}</span></p><p className="text-[11.5px] text-muted-foreground">Amount {formatINR(p.total)} · paid {formatINR(proformaPaid(p, payments))} · owing <b className="text-foreground">{formatINR(out)}</b></p></div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
      <div className="pt-3"><Label>Note <span className="font-normal">(optional)</span></Label><Textarea className="mt-1.5 min-h-[44px]" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <p role="alert" className="text-[12.5px] font-semibold text-rose-600">{error}</p>}
    </RoxCenteredForm>
  );
}
