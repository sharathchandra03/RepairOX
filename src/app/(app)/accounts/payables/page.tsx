"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts & Finance → Payables (what we owe suppliers).
   Suppliers · Invoices · Proformas · Payments · Awaiting invoice. Connected to Inventory:
   purchase orders, goods received (GRN / direct purchase) and purchase-return credit notes.
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, BookOpen, ClipboardList, FileText, HandCoins, Plus, Receipt, Wallet } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { BillForm, type BillPrefill } from "@/components/accounts/payables/bill-form";
import { AccountsPanel } from "@/components/accounts/payables/accounts-panel";
import { PaymentForm, type PayPrefill } from "@/components/accounts/payables/payment-form";
import { VendorBox } from "@/components/inventory/party-cells";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ActiveFilterChip } from "@/components/ui/rox-filter";
import { BackPill } from "@/components/common/back-pill";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePayables } from "@/lib/payables-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { docValue } from "@/lib/inventory-ops";
import {
  KIND_LABEL, PAY_STATE_CHIP, billOutstanding, billState, netOwed, payModeLabel, proformaPaid, unbilledReceipts, unbilledValue, vendorSummaries,
  type SupplierBill, type SupplierPayment, type VendorSummary,
} from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

type Tab = "suppliers" | "invoices" | "proformas" | "payments" | "awaiting" | "accounts";

export default function PayablesPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const { docs, vendors } = useInventoryOps();
  const { bills, payments, allocations, refunds, accounts, ready, voidPayment } = usePayables();
  const canView = allow(can, CAP.payables.view);
  const canRecord = allow(can, CAP.payables.record);
  const canPay = allow(can, CAP.payables.pay);
  const canVoid = allow(can, CAP.payables.void);
  const [tab, setTab] = useState<Tab>("suppliers");
  const [query, setQuery] = useState("");
  // ?supplier=NAME (from a supplier page → View Ledger) narrows every list to that one supplier.
  const [supplier, setSupplier] = useState("");
  const [fromVendorId, setFromVendorId] = useState("");
  const dateF = useInvDateFilter();
  const [billOpen, setBillOpen] = useState(false);
  const [billPre, setBillPre] = useState<BillPrefill | undefined>();
  const [payOpen, setPayOpen] = useState(false);
  const [payPre, setPayPre] = useState<PayPrefill | undefined>();
  const [voidFor, setVoidFor] = useState<SupplierPayment | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const now = Date.now();

  // Deep links from Inventory: ?new=invoice|proforma&vendor=&po=&grn=a,b  ·  ?pay=1&vendor=&po=&proforma=
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const kind = q.get("new");
    if (kind && canRecord) { setBillPre({ kind: kind === "credit" ? "credit_note" : (kind as BillPrefill["kind"]), vendorName: q.get("vendor") ?? "", poRef: q.get("po") ?? "", grnRefs: (q.get("grn") ?? "").split(",").filter(Boolean), proformaId: q.get("proforma") ?? "", returnRef: q.get("return") ?? "", settleAs: q.get("settle") === "refund" ? "refund" : "offset", total: Number(q.get("total")) || undefined }); setBillOpen(true); }
    else if (q.get("pay") && canPay) { setPayPre({ vendorName: q.get("vendor") ?? "", poRef: q.get("po") ?? "", proformaId: q.get("proforma") ?? "", billId: q.get("bill") ?? "" }); setPayOpen(true); }
    if (q.get("from")) setFromVendorId(q.get("from") ?? "");
    if (q.get("supplier")) { setSupplier(q.get("supplier") ?? ""); if (!q.get("tab")) setTab("invoices"); }
    if (q.get("tab")) setTab(q.get("tab") as Tab);
  }, [canRecord, canPay]);

  const inSup = (name: string) => !supplier || name.trim().toLowerCase() === supplier.trim().toLowerCase();
  const summaries = useMemo(() => vendorSummaries(bills, payments, allocations, docs, now, refunds).filter((s) => inSup(s.vendor)), [bills, payments, allocations, docs, now, refunds, supplier]); // eslint-disable-line react-hooks/exhaustive-deps
  const awaiting = useMemo(() => unbilledReceipts(docs, bills).filter((d) => inSup(d.party)), [docs, bills, supplier]); // eslint-disable-line react-hooks/exhaustive-deps
  // The date strip scopes the lists (by the document date, payment date or goods-received date). Balances at the top are always "as of today".
  const invoices = bills.filter((b) => (b.kind === "invoice" || b.kind === "credit_note") && inSup(b.vendorName) && dateF.matches(b.billDate));
  const proformas = bills.filter((b) => b.kind === "proforma" && inSup(b.vendorName) && dateF.matches(b.billDate));
  const paymentsF = payments.filter((p) => inSup(p.vendorName) && dateF.matches(p.paidAt));
  const awaitingF = awaiting.filter((d) => dateF.matches(d.createdAt));
  const sum = (f: (s: VendorSummary) => number) => summaries.reduce((n, s) => n + f(s), 0);
  const refundDue = sum((s) => s.refundDue); const owed = sum((s) => s.outstanding), overdue = sum((s) => s.overdue), unbilled = sum((s) => s.unbilled), held = sum((s) => s.advances + s.credits);
  const dueSoon = bills.filter((b) => b.kind === "invoice" && inSup(b.vendorName) && billOutstanding(b, allocations) > 0 && b.dueDate && new Date(b.dueDate).getTime() >= now - 86_400_000 && new Date(b.dueDate).getTime() <= now + 7 * 86_400_000).reduce((n, b) => n + billOutstanding(b, allocations), 0);

  const datedTab = tab === "invoices" || tab === "proformas" || tab === "payments" || tab === "awaiting";
  const q = query.trim().toLowerCase();
  const hit = (...s: string[]) => !q || s.join(" ").toLowerCase().includes(q);
  const openBill = (pre: BillPrefill) => { setBillPre(pre); setBillOpen(true); };
  const openPay = (pre: PayPrefill) => { setPayPre(pre); setPayOpen(true); };
  const link = (id: string, href: string) => <Link href={href} onClick={(e) => e.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{id}</Link>;

  const supplierCols: InvColumn<VendorSummary>[] = [
    { key: "v", pct: 20, header: "Supplier", align: "center", render: (s) => <VendorBox name={s.vendor} /> },
    { key: "o", pct: 11, header: "Invoices owed", align: "center", render: (s) => <span className="font-bold tabular-nums">{formatINR(s.outstanding)}</span> },
    { key: "od", pct: 12, header: "Overdue", align: "center", render: (s) => <span className={cn("tabular-nums", s.overdue > 0 ? "font-bold text-rose-600" : "text-muted-foreground")}>{s.overdue > 0 ? formatINR(s.overdue) : "—"}</span> },
    { key: "u", pct: 13, header: "Received, not invoiced", align: "center", render: (s) => <span className="tabular-nums text-muted-foreground">{s.unbilled > 0 ? formatINR(s.unbilled) : "—"}</span> },
    { key: "a", pct: 12, header: "Advances held", align: "center", render: (s) => <span className="tabular-nums text-emerald-700">{s.advances > 0 ? formatINR(s.advances) : "—"}</span> },
    { key: "c", pct: 11, header: "Credit notes", align: "center", render: (s) => <span className="tabular-nums text-emerald-700">{s.credits > 0 ? formatINR(s.credits) : "—"}</span> },
    { key: "n", pct: 12, header: "Net owed", align: "center", render: (s) => <span className="font-bold tabular-nums">{formatINR(netOwed(s))}</span> },
    { key: "act", pct: 16, header: "Action", align: "center", render: (s) => (
      <div className="flex justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <Link href={`/accounts/payables/supplier/${encodeURIComponent(s.vendor)}?from=${encodeURIComponent("/accounts/payables")}`} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[12px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]"><BookOpen className="h-3.5 w-3.5" />Ledger</Link>
        {canPay && <Button size="sm" variant="outline" onClick={() => openPay({ vendorName: s.vendor })}>Pay</Button>}
      </div>) },
  ];
  const billCols: InvColumn<SupplierBill>[] = [
    { key: "id", pct: 9, header: "No.", align: "center", render: (b) => link(b.id, `/accounts/payables/${b.id}`) },
    { key: "t", pct: 10, header: "Type", align: "center", render: (b) => <span className="text-muted-foreground">{KIND_LABEL[b.kind]}</span> },
    { key: "v", pct: 17, header: "Supplier", align: "center", render: (b) => <VendorBox name={b.vendorName} /> },
    { key: "r", pct: 12, header: "Supplier's no.", align: "center", render: (b) => <span className="block truncate">{b.supplierRef || "—"}</span> },
    { key: "po", pct: 9, header: "PO", align: "center", render: (b) => b.poRef ? link(b.poRef, `/inventory/docs/${b.poRef}`) : <span className="text-muted-foreground">—</span> },
    { key: "d", pct: 9, header: "Due", align: "center", render: (b) => <span className="text-muted-foreground">{b.dueDate ? fmtDate(b.dueDate) : "—"}</span> },
    { key: "tot", pct: 10, header: "Amount", align: "center", render: (b) => <span className="font-semibold tabular-nums">{b.kind === "credit_note" ? "−" : ""}{formatINR(b.total)}</span> },
    { key: "bal", pct: 10, header: "Balance", align: "center", render: (b) => <span className="font-bold tabular-nums">{b.kind === "invoice" ? formatINR(billOutstanding(b, allocations)) : "—"}</span> },
    { key: "s", pct: 12, header: "Status", align: "center", render: (b) => { if (b.kind === "credit_note") return <ToneChip tone={b.status === "void" ? "neutral" : "info"} label={b.status === "void" ? "Void" : "Credit"} />; const s = PAY_STATE_CHIP[billState(b, allocations, now)]; return <ToneChip tone={s.tone} label={s.label} />; } },
  ];
  const pfCols: InvColumn<SupplierBill>[] = [
    { key: "id", pct: 9, header: "No.", align: "center", render: (b) => link(b.id, `/accounts/payables/${b.id}`) },
    { key: "v", pct: 20, header: "Supplier", align: "center", render: (b) => <VendorBox name={b.vendorName} /> },
    { key: "r", pct: 13, header: "Supplier's no.", align: "center", render: (b) => <span className="block truncate">{b.supplierRef || "—"}</span> },
    { key: "po", pct: 10, header: "PO", align: "center", render: (b) => b.poRef ? link(b.poRef, `/inventory/docs/${b.poRef}`) : <span className="text-muted-foreground">—</span> },
    { key: "d", pct: 10, header: "Date", align: "center", render: (b) => <span className="text-muted-foreground">{fmtDate(b.billDate)}</span> },
    { key: "tot", pct: 11, header: "Amount", align: "center", render: (b) => <span className="font-semibold tabular-nums">{formatINR(b.total)}</span> },
    { key: "adv", pct: 11, header: "Paid (advance)", align: "center", render: (b) => { const p = proformaPaid(b, payments); return <span className={cn("tabular-nums", p > 0 ? "font-semibold text-emerald-700" : "text-muted-foreground")}>{p > 0 ? formatINR(p) : "—"}</span>; } },
    { key: "s", pct: 10, header: "Status", align: "center", render: (b) => <ToneChip tone={b.status === "open" ? "warning" : b.status === "invoiced" ? "success" : "neutral"} label={b.status === "open" ? "Awaiting invoice" : b.status === "invoiced" ? "Invoiced" : "Void"} /> },
    { key: "act", pct: 16, header: "Action", align: "center", render: (b) => b.status === "open" ? (
      <div className="flex justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        {canPay && <Button size="sm" variant="outline" onClick={() => openPay({ vendorName: b.vendorName, proformaId: b.id, poRef: b.poRef, amount: Math.max(b.total - proformaPaid(b, payments), 0) || undefined })}>Pay</Button>}
        {canRecord && <Button size="sm" onClick={() => openBill({ kind: "invoice", vendorName: b.vendorName, proformaId: b.id, poRef: b.poRef, total: b.total })}>Invoice</Button>}
      </div>) : null },
  ];
  const payCols: InvColumn<SupplierPayment>[] = [
    { key: "id", pct: 9, header: "Payment", align: "center", render: (p) => <span className="font-bold text-[#4361EE]">{p.id}</span> },
    { key: "d", pct: 11, header: "Paid on", align: "center", render: (p) => <span className="text-muted-foreground">{fmtDate(p.paidAt)}</span> },
    { key: "v", pct: 19, header: "Supplier", align: "center", render: (p) => <VendorBox name={p.vendorName} /> },
    { key: "m", pct: 13, header: "Mode · reference", align: "center", render: (p) => <div className="min-w-0"><p className="truncate">{payModeLabel(p.mode)}</p><p className="truncate text-[11.5px] text-muted-foreground">{p.reference || p.account || ""}</p></div> },
    { key: "a", pct: 11, header: "Amount", align: "center", render: (p) => <span className="font-bold tabular-nums">{formatINR(p.amount)}</span> },
    { key: "ap", pct: 11, header: "Applied", align: "center", render: (p) => { const a = allocations.filter((x) => x.sourceType === "payment" && x.sourceId === p.id).reduce((n, x) => n + x.amount, 0); return <span className="tabular-nums text-muted-foreground">{formatINR(a)}</span>; } },
    { key: "adv", pct: 11, header: "Advance held", align: "center", render: (p) => { const h = p.status === "void" ? 0 : p.amount - allocations.filter((x) => x.sourceType === "payment" && x.sourceId === p.id).reduce((n, x) => n + x.amount, 0); return <span className={cn("tabular-nums", h > 0.005 ? "font-semibold text-emerald-700" : "text-muted-foreground")}>{h > 0.005 ? formatINR(h) : "—"}</span>; } },
    { key: "s", pct: 8, header: "Status", align: "center", render: (p) => <ToneChip tone={p.status === "void" ? "neutral" : "success"} label={p.status === "void" ? "Void" : "Posted"} /> },
    { key: "act", pct: 7, header: "", align: "center", render: (p) => canVoid && p.status === "posted" ? <button className="text-[12px] font-semibold text-rose-600 hover:underline" onClick={() => { setVoidFor(p); setVoidReason(""); }}>Void</button> : null },
  ];
  const grnCols: InvColumn<(typeof awaiting)[number]>[] = [
    { key: "id", pct: 11, header: "Goods received", align: "center", render: (d) => link(d.id, `/inventory/docs/${d.id}`) },
    { key: "d", pct: 11, header: "Date", align: "center", render: (d) => <span className="text-muted-foreground">{fmtDate(d.createdAt)}</span> },
    { key: "v", pct: 24, header: "Supplier", align: "center", render: (d) => <VendorBox name={d.party} /> },
    { key: "po", pct: 11, header: "PO", align: "center", render: (d) => d.ref ? link(d.ref, `/inventory/docs/${d.ref}`) : <span className="text-muted-foreground">Direct purchase</span> },
    { key: "v2", pct: 13, header: "Value", align: "center", render: (d) => <span className="font-semibold tabular-nums">{formatINR(docValue(d))}</span> },
    { key: "pd", pct: 13, header: "Paid earlier", align: "center", render: (d) => { const p = docValue(d) - unbilledValue(d); return <span className="tabular-nums text-muted-foreground">{p > 0 ? formatINR(p) : "—"}</span>; } },
    { key: "act", pct: 17, header: "Action", align: "center", render: (d) => canRecord ? <Button size="sm" onClick={(e) => { e.stopPropagation(); openBill({ kind: "invoice", vendorName: d.party, poRef: d.ref, grnRefs: [d.id], total: docValue(d) }); }}>Record invoice</Button> : null },
  ];

  if (!canView) return <NoPermission title="Supplier payables" subtitle="Ask an administrator for the View Payables permission." />;
  return (
    <div className="rox-lock-root space-y-4">
      {supplier && <BackPill href={`/inventory/vendors/${encodeURIComponent(fromVendorId || vendors.find((v) => inSup(v.name))?.id || "")}`.replace(/\/$/, "") || "/inventory/vendors"} label="Back to Supplier" />}
      <InvPageHeader icon={HandCoins} title="Payables" subtitle="What you owe suppliers: proformas, invoices, advances and payments, linked to purchase orders and goods received"
        actions={<>
          {canRecord && <Button variant="outline" className="gap-2" onClick={() => openBill({ kind: "invoice" })}><Receipt className="h-4 w-4" />Record supplier bill</Button>}
          {canPay && <Button className="gap-2" onClick={() => openPay({})}><Wallet className="h-4 w-4" />Record payment</Button>}
        </>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <InvKpi label="Invoices owed" value={formatINR(owed)} icon={Receipt} tone="brand" hint={`${bills.filter((b) => b.kind === "invoice" && inSup(b.vendorName) && billOutstanding(b, allocations) > 0).length} unpaid`} />
        <InvKpi label="Overdue" value={formatINR(overdue)} icon={AlertTriangle} tone={overdue ? "rose" : "emerald"} hint={overdue ? "Pay these first" : "Nothing late"} hintTone={overdue ? "danger" : "success"} />
        <InvKpi label="Due in 7 days" value={formatINR(dueSoon)} icon={ClipboardList} tone="amber" hint="Plan this week's payments" />
        <InvKpi label="Advances & credits" value={formatINR(held)} icon={Wallet} tone="emerald" hint={refundDue > 0 ? `Held · ${formatINR(refundDue)} refund due from suppliers` : "Held, not yet applied"} />
        <InvKpi label="Received, not invoiced" value={formatINR(unbilled)} icon={FileText} tone="violet" hint={`${awaiting.length} goods-received`} />
      </div>
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
        {supplier && <ActiveFilterChip label="Supplier" value={supplier} onClear={() => { setSupplier(""); window.history.replaceState(null, "", "/accounts/payables"); }} />}
        {datedTab && dateF.strip}
        <StatusTabs<Tab> value={tab} onChange={setTab} options={[
          { value: "suppliers", label: `Suppliers (${summaries.length})` }, { value: "invoices", label: `Invoices (${invoices.length})` }, { value: "proformas", label: `Proformas (${proformas.length})` },
          { value: "payments", label: `Payments (${paymentsF.length})` }, { value: "awaiting", label: `Awaiting invoice (${awaitingF.length})` }, { value: "accounts", label: `Accounts (${accounts.length})` },
        ]} />
        </div>
        {tab !== "accounts" && <TableSearch value={query} onChange={setQuery} className="w-full sm:w-80" placeholder="Search suppliers, numbers, POs or references…" animatedPrefix="Search by " animatedWords={["supplier", "invoice no.", "PO", "payment reference"]} />}
      </div>
      {tab === "suppliers" && <InvTable fill columns={supplierCols} rows={summaries.filter((s) => hit(s.vendor))} rowKey={(s) => s.vendor} onRowClick={(s) => router.push(`/accounts/payables/supplier/${encodeURIComponent(s.vendor)}?from=${encodeURIComponent("/accounts/payables")}`)} itemLabel="supplier" resetKey={`${tab}${query}${dateF.key}`} emptyTitle={ready ? "No supplier balances" : "Loading…"} emptyHint="Record a supplier invoice or payment to start." />}
      {tab === "invoices" && <InvTable fill columns={billCols} rows={invoices.filter((b) => hit(b.id, b.vendorName, b.supplierRef, b.poRef))} rowKey={(b) => b.id} onRowClick={(b) => router.push(`/accounts/payables/${b.id}`)} itemLabel="bill" resetKey={`${tab}${query}${dateF.key}`} emptyTitle={ready ? "No supplier invoices yet" : "Loading…"} emptyHint="Use “Record supplier bill” when an invoice arrives." />}
      {tab === "proformas" && <InvTable fill columns={pfCols} rows={proformas.filter((b) => hit(b.id, b.vendorName, b.supplierRef, b.poRef))} rowKey={(b) => b.id} onRowClick={(b) => router.push(`/accounts/payables/${b.id}`)} itemLabel="proforma" resetKey={`${tab}${query}${dateF.key}`} emptyTitle={ready ? "No proformas yet" : "Loading…"} emptyHint="Record the supplier's proforma when they ask for payment before dispatch." />}
      {tab === "payments" && <InvTable fill columns={payCols} rows={paymentsF.filter((p) => hit(p.id, p.vendorName, p.reference, p.account))} rowKey={(p) => p.id} itemLabel="payment" resetKey={`${tab}${query}${dateF.key}`} emptyTitle={ready ? "No payments yet" : "Loading…"} />}
      {tab === "awaiting" && <InvTable fill columns={grnCols} rows={awaitingF.filter((d) => hit(d.id, d.party, d.ref))} rowKey={(d) => d.id} onRowClick={(d) => router.push(`/inventory/docs/${d.id}`)} itemLabel="receipt" resetKey={`${tab}${query}${dateF.key}`} emptyTitle="Every receipt has an invoice" emptyHint="Goods you pushed to inventory appear here until the supplier's invoice is recorded." />}

      {tab === "accounts" && <AccountsPanel canManage={canPay} />}

      {dateF.picker}
      <BillForm open={billOpen} onClose={() => setBillOpen(false)} prefill={billPre} onSaved={(b) => b.kind !== "credit_note" && setTab(b.kind === "proforma" ? "proformas" : "invoices")} />
      <PaymentForm open={payOpen} onClose={() => setPayOpen(false)} prefill={payPre} onSaved={() => setTab("payments")} />
      <RoxCenteredForm open={!!voidFor} onClose={() => setVoidFor(null)} width="max-w-md" title={`Void ${voidFor?.id ?? ""}?`} subtitle="The payment stays on record as void. What it settled becomes owed again."
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setVoidFor(null)}>Cancel</Button><Button variant="destructive" disabled={!voidReason.trim()} onClick={async () => { if (voidFor && (await voidPayment(voidFor.id, voidReason))) setVoidFor(null); }}>Void payment</Button></div>}>
        <Label>Reason *</Label><Input className="mt-1.5" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="e.g. Entered against the wrong supplier" />
      </RoxCenteredForm>
    </div>
  );
}
