"use client";
/* Inventory ↔ Accounts bridge, shown on a Purchase Order and on a posted GRN / Direct Purchase.
   Money lives in Accounts & Finance; this card shows where the document stands and links straight there. */
import Link from "next/link";
import { ArrowUpRight, HandCoins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToneChip } from "@/components/inventory/doc-ui";
import { usePayables } from "@/lib/payables-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { docValue, type InvDoc } from "@/lib/inventory-ops";
import { PAY_STATE_CHIP, billOutstanding, billState, legacyGrnPaid, paymentUnallocated, proformaPaid } from "@/lib/supplier-payables";
import { formatINR } from "@/lib/utils";

const qs = (o: Record<string, string>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

export function DocPayablesCard({ doc }: { doc: InvDoc }) {
  const { bills, payments, allocations } = usePayables();
  const { can } = usePermissions();
  const canView = allow(can, CAP.payables.view), canRecord = allow(can, CAP.payables.record), canPay = allow(can, CAP.payables.pay);
  if (!canView) return null;
  const isPo = doc.type === "purchase_order";
  const mine = bills.filter((b) => b.status !== "void" && (isPo ? b.poRef === doc.id : b.grnRefs.includes(doc.id)));
  const invoices = mine.filter((b) => b.kind === "invoice"), proformas = mine.filter((b) => b.kind === "proforma");
  const advances = isPo ? payments.filter((p) => p.poRef === doc.id && p.status === "posted") : [];
  const held = advances.reduce((n, p) => n + paymentUnallocated(p, allocations), 0);
  const legacy = legacyGrnPaid(doc);
  const base = { vendor: doc.party };
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><HandCoins className="h-3.5 w-3.5" />Supplier invoice &amp; payment</h3>
      <div className="mt-3 space-y-2 text-[13px]">
        <div className="flex justify-between"><span className="text-muted-foreground">Document value</span><b className="tabular-nums">{formatINR(docValue(doc))}</b></div>
        {proformas.map((b) => <Link key={b.id} href={`/accounts/payables/${b.id}`} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 hover:border-[#4361EE]/40"><span>Proforma {b.supplierRef || b.id}</span><span className="tabular-nums">{formatINR(b.total)} · paid {formatINR(proformaPaid(b, payments))}</span></Link>)}
        {invoices.map((b) => { const s = PAY_STATE_CHIP[billState(b, allocations)]; return (
          <Link key={b.id} href={`/accounts/payables/${b.id}`} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 hover:border-[#4361EE]/40">
            <span className="min-w-0 truncate">Invoice {b.supplierRef || b.id}</span><span className="flex shrink-0 items-center gap-2"><span className="tabular-nums">{formatINR(billOutstanding(b, allocations))} owed</span><span className="w-20"><ToneChip tone={s.tone} label={s.label} /></span></span></Link>); })}
        {advances.length > 0 && <div className="flex justify-between text-emerald-700"><span>Advance paid</span><b className="tabular-nums">{formatINR(advances.reduce((n, p) => n + p.amount, 0))}{held > 0 ? ` (${formatINR(held)} unapplied)` : ""}</b></div>}
        {legacy > 0 && <div className="flex justify-between text-muted-foreground"><span>Paid earlier (before Accounts)</span><b className="tabular-nums">{formatINR(legacy)}</b></div>}
        {mine.length === 0 && advances.length === 0 && <p className="text-muted-foreground">{isPo ? "No supplier proforma, invoice or advance recorded for this order yet." : "No supplier invoice recorded for these goods yet."}</p>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {isPo && canRecord && doc.status !== "draft" && doc.status !== "cancelled" && <Button size="sm" variant="outline" asChild><Link href={`/accounts/payables?${qs({ new: "proforma", ...base, po: doc.id })}`}>Record proforma</Link></Button>}
        {isPo && canPay && doc.status !== "draft" && doc.status !== "cancelled" && <Button size="sm" variant="outline" asChild><Link href={`/accounts/payables?${qs({ pay: "1", ...base, po: doc.id })}`}>Pay advance</Link></Button>}
        {canRecord && (isPo ? doc.status !== "draft" && doc.status !== "cancelled" : invoices.length === 0) && <Button size="sm" asChild><Link href={`/accounts/payables?${qs({ new: "invoice", ...base, po: isPo ? doc.id : doc.ref, grn: isPo ? "" : doc.id, total: isPo ? "" : String(docValue(doc)) })}`}>Record invoice</Link></Button>}
        <Button size="sm" variant="ghost" asChild><Link href="/accounts/payables" className="gap-1">Open Payables<ArrowUpRight className="h-3.5 w-3.5" /></Link></Button>
      </div>
    </div>
  );
}
