"use client";
/* Pay-from accounts (bank, cash, UPI, card): balances, add / edit / deactivate, and a statement per account.
   Balance = opening balance − supplier payments made from it + supplier refunds received into it. */
import { requireFields } from "@/lib/form-validation";
import { useMemo, useState } from "react";
import { Landmark, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Label, Select } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { usePayables } from "@/lib/payables-context";
import { ACCOUNT_KINDS, accountBalance, payModeLabel, type FinanceAccount } from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

type Draft = { id?: string; name: string; kind: FinanceAccount["kind"]; detail: string; openingBalance: string; active: boolean };
const blank = (): Draft => ({ name: "", kind: "bank", detail: "", openingBalance: "", active: true });

export function AccountsPanel({ canManage }: { canManage: boolean }) {
  const { accounts, payments, refunds, saveAccount } = usePayables();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [view, setView] = useState<FinanceAccount | null>(null);
  const [saving, setSaving] = useState(false);

  const cols: InvColumn<FinanceAccount>[] = [
    { key: "n", pct: 28, header: "Account", render: (a) => <div className="min-w-0"><p className="line-clamp-2 break-words font-semibold">{a.name}</p><p className="truncate text-[11.5px] text-muted-foreground">{a.detail}</p></div> },
    { key: "k", pct: 16, header: "Type", align: "center", render: (a) => <span className="text-muted-foreground">{ACCOUNT_KINDS.find((k) => k.value === a.kind)?.label}</span> },
    { key: "o", pct: 16, header: "Opening", align: "center", render: (a) => <span className="tabular-nums text-muted-foreground">{formatINR(a.openingBalance)}</span> },
    { key: "b", pct: 18, header: "Balance now", align: "center", render: (a) => { const b = accountBalance(a, payments, refunds); return <span className={cn("font-bold tabular-nums", b < 0 && "text-rose-600")}>{formatINR(b)}</span>; } },
    { key: "s", pct: 11, header: "Status", align: "center", render: (a) => <ToneChip tone={a.active ? "success" : "neutral"} label={a.active ? "Active" : "Inactive"} /> },
    { key: "act", pct: 11, header: "Action", align: "center", render: (a) => canManage ? <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setEdit({ id: a.id, name: a.name, kind: a.kind, detail: a.detail, openingBalance: String(a.openingBalance || ""), active: a.active }); }}>Edit</Button> : null },
  ];

  const statement = useMemo(() => {
    if (!view) return [];
    const rows = [
      ...payments.filter((p) => p.accountId === view.id && p.status === "posted").map((p) => ({ at: p.paidAt, ref: p.id, text: `Paid ${p.vendorName} · ${payModeLabel(p.mode)}${p.reference ? ` · ${p.reference}` : ""}`, delta: -p.amount })),
      ...refunds.filter((r) => r.accountId === view.id && r.status === "posted").map((r) => ({ at: r.receivedAt, ref: r.id, text: `Refund from ${r.vendorName}${r.reference ? ` · ${r.reference}` : ""}`, delta: r.amount })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    let bal = view.openingBalance;
    return rows.map((r) => ({ ...r, bal: (bal = Math.round((bal + r.delta) * 100) / 100) })).reverse();
  }, [view, payments, refunds]);

  async function save() {
    if (!edit) return;
    if (!requireFields([["Account name", !edit.name.trim()]])) return;
    setSaving(true);
    try {
      const a = await saveAccount({ id: edit.id, name: edit.name, kind: edit.kind, detail: edit.detail.trim(), openingBalance: Number(edit.openingBalance) || 0, active: edit.active });
      if (a) setEdit(null);
    } finally { setSaving(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-muted-foreground">Where supplier money comes from and goes back to. Pick one when you record a payment so each balance stays true.</p>
        {canManage && <Button className="gap-2" onClick={() => setEdit(blank())}><Plus className="h-4 w-4" />Add account</Button>}
      </div>
      <InvTable fill columns={cols} rows={accounts} rowKey={(a) => a.id} onRowClick={(a) => setView(a)} itemLabel="account" emptyTitle="No accounts yet" emptyHint="Add your bank account or cash box so payments say where the money came from." />

      <RoxCenteredForm open={!!edit} onClose={() => setEdit(null)} icon={Landmark} width="max-w-lg" title={edit?.id ? "Edit account" : "Add account"} subtitle="A bank account, cash box, UPI wallet or card used to pay suppliers."
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>Save account</Button></div>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label>Account name *</Label><Input className="mt-1.5" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. HDFC current account" /></div>
            <div><Label>Type</Label><Select className="mt-1.5 h-[36px]" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as FinanceAccount["kind"] })} options={ACCOUNT_KINDS.map((k) => ({ label: k.label, value: k.value }))} /></div>
            <div><Label>Opening balance (₹)</Label><Input className="mt-1.5" inputMode="decimal" value={edit.openingBalance} onChange={(e) => setEdit({ ...edit, openingBalance: e.target.value.replace(/[^0-9.-]/g, "") })} placeholder="0" /></div>
            <div className="sm:col-span-2"><Label>Details <span className="font-normal">(optional)</span></Label><Input className="mt-1.5" value={edit.detail} onChange={(e) => setEdit({ ...edit, detail: e.target.value })} placeholder="Bank name, last 4 digits…" /></div>
            {edit.id && <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><Checkbox checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} aria-label="Active" />Active. Untick to stop using it for new payments; its history stays.</label>}
          </div>
        )}
      </RoxCenteredForm>

      <RoxCenteredForm open={!!view} onClose={() => setView(null)} icon={Landmark} width="max-w-2xl" title={view?.name ?? ""} subtitle={view ? `Balance ${formatINR(accountBalance(view, payments, refunds))} · opening ${formatINR(view.openingBalance)}` : ""}
        footer={<div className="flex justify-end"><Button variant="outline" onClick={() => setView(null)}>Close</Button></div>}>
        {statement.length === 0 ? <p className="py-6 text-center text-[13px] text-muted-foreground">No supplier payments or refunds through this account yet.</p> : (
          <ul className="divide-y divide-border text-[13px]">
            {statement.map((r) => (
              <li key={r.ref} className="flex items-center gap-3 py-2.5">
                <span className="w-24 shrink-0 text-[12px] text-muted-foreground">{fmtDate(r.at)}</span>
                <div className="min-w-0 flex-1"><p className="truncate font-medium">{r.text}</p><p className="text-[11.5px] text-muted-foreground">{r.ref}</p></div>
                <b className={cn("w-28 shrink-0 text-right tabular-nums", r.delta < 0 ? "text-rose-600" : "text-emerald-700")}>{r.delta < 0 ? "−" : "+"}{formatINR(Math.abs(r.delta))}</b>
                <span className="w-28 shrink-0 text-right tabular-nums text-muted-foreground">{formatINR(r.bal)}</span>
              </li>
            ))}
          </ul>
        )}
      </RoxCenteredForm>
    </div>
  );
}
