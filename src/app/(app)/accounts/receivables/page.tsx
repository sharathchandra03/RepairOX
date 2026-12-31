"use client";
/* Accounts & Finance → Receivables (what customers owe you). Read from the real invoices: issued, non-proforma,
   with a balance. Payments are collected on the invoice itself, so this page stays in step with it. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, BookOpen, CalendarClock, Receipt, Users } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { useStore } from "@/lib/store";
import { isProforma, type Invoice } from "@/lib/mock-data";
import { customerKeyOf, isLedgerInvoice } from "@/lib/party-ledger";
import { CustomerPaymentForm } from "@/components/ledger/customer-payment-form";
import { AGE_LABEL, ageBucket, type AgeBucket } from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

const balance = (i: Invoice) => Math.max(0, Math.round((i.total - (i.paidAmount || 0)) * 100) / 100);
type Tab = "invoices" | "customers";
const ledgerHref = (key: string) => `/accounts/receivables/customer/${encodeURIComponent(key)}`;

export default function ReceivablesPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const { invoices } = useStore();
  const [tab, setTab] = useState<Tab>("invoices");
  const [query, setQuery] = useState("");
  const dateF = useInvDateFilter();
  const now = Date.now();
  const allowed = allow(can, ["view_financial_reports", "manage_payments", "manage_invoices"]);
  const canReceive = allow(can, CAP.invoice.updatePayment);
  const [payFor, setPayFor] = useState<{ key: string; name: string } | null>(null);

  const open = useMemo(() => invoices.filter((i) => i.status !== "draft" && i.status !== "cancelled" && !isProforma(i) && balance(i) > 0 && dateF.matches(i.createdAt)), [invoices, dateF.matches]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = query.trim().toLowerCase();
  const rows = open.filter((i) => !q || `${i.id} ${i.customer} ${i.phone} ${i.company ?? ""}`.toLowerCase().includes(q)).sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
  const owed = open.reduce((n, i) => n + balance(i), 0);
  const overdue = open.filter((i) => i.dueDate && ageBucket(i.dueDate, now) !== "current").reduce((n, i) => n + balance(i), 0);
  const week = open.filter((i) => i.dueDate && new Date(i.dueDate).getTime() >= now - 86_400_000 && new Date(i.dueDate).getTime() <= now + 7 * 86_400_000).reduce((n, i) => n + balance(i), 0);
  const customers = useMemo(() => {
    const m = new Map<string, { name: string; phone: string; owed: number; overdue: number; count: number }>();
    for (const i of open) {
      const k = customerKeyOf(i);
      const r = m.get(k) ?? { name: i.customer, phone: i.phone, owed: 0, overdue: 0, count: 0 };
      r.owed += balance(i); r.count++; if (i.dueDate && ageBucket(i.dueDate, now) !== "current") r.overdue += balance(i);
      m.set(k, r);
    }
    return [...m.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => b.owed - a.owed);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const buckets = (Object.keys(AGE_LABEL) as AgeBucket[]).map((b) => ({ b, amt: open.filter((i) => ageBucket(i.dueDate, now) === b).reduce((n, i) => n + balance(i), 0) }));

  const invCols: InvColumn<Invoice>[] = [
    { key: "id", pct: 12, header: "Invoice", align: "center", render: (i) => <Link href={`/invoice/${i.id}?from=/accounts/receivables`} onClick={(e) => e.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{i.id}</Link> },
    { key: "c", pct: 22, header: "Customer", align: "center", render: (i) => <div className="min-w-0"><p className="line-clamp-2 break-words font-semibold">{i.customer}</p><p className="truncate text-[11.5px] text-muted-foreground">{i.phone}</p></div> },
    { key: "d", pct: 12, header: "Issued", align: "center", render: (i) => <span className="text-muted-foreground">{fmtDate(i.createdAt)}</span> },
    { key: "due", pct: 12, header: "Due", align: "center", render: (i) => <span className="text-muted-foreground">{i.dueDate ? fmtDate(i.dueDate) : "—"}</span> },
    { key: "t", pct: 12, header: "Total", align: "center", render: (i) => <span className="tabular-nums">{formatINR(i.total)}</span> },
    { key: "p", pct: 12, header: "Received", align: "center", render: (i) => <span className="tabular-nums text-emerald-700">{formatINR(i.paidAmount || 0)}</span> },
    { key: "b", pct: 12, header: "Balance", align: "center", render: (i) => <span className="font-bold tabular-nums">{formatINR(balance(i))}</span> },
    { key: "s", pct: 12, header: "Age", align: "center", render: (i) => { const a = ageBucket(i.dueDate, now); return <ToneChip tone={a === "current" ? "info" : a === "d1_30" ? "warning" : "danger"} label={AGE_LABEL[a]} />; } },
  ];
  const custCols: InvColumn<(typeof customers)[number]>[] = [
    { key: "n", pct: 30, header: "Customer", align: "center", render: (c) => <div className="min-w-0"><p className="line-clamp-2 break-words font-semibold">{c.name}</p><p className="truncate text-[11.5px] text-muted-foreground">{c.phone}</p></div> },
    { key: "k", pct: 12, header: "Open invoices", align: "center", render: (c) => <span className="tabular-nums">{c.count}</span> },
    { key: "o", pct: 20, header: "Owes you", align: "center", render: (c) => <span className="font-bold tabular-nums">{formatINR(c.owed)}</span> },
    { key: "od", pct: 20, header: "Overdue", align: "center", render: (c) => <span className={cn("tabular-nums", c.overdue > 0 ? "font-bold text-rose-600" : "text-muted-foreground")}>{c.overdue > 0 ? formatINR(c.overdue) : "—"}</span> },
    { key: "l", pct: 18, header: "Action", align: "center", render: (c) => <div className="flex justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <Link href={ledgerHref(c.id)} className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-3 text-[12px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]"><BookOpen className="h-3.5 w-3.5" />Ledger</Link>
      {canReceive && <Button size="sm" variant="outline" className="h-7 rounded-full px-3 text-[12px]" onClick={() => setPayFor({ key: c.id, name: c.name })}>Receive</Button>}
    </div> },
  ];

  if (!allowed) return <NoPermission title="Receivables" subtitle="Ask an administrator for access to financial reports or invoices." />;
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={Users} title="Receivables" subtitle="What customers owe you, from issued invoices. Collect payments on the invoice; this page updates automatically." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InvKpi label="Owed by customers" value={formatINR(owed)} icon={Receipt} tone="brand" hint={`${open.length} open invoices`} />
        <InvKpi label="Overdue" value={formatINR(overdue)} icon={AlertTriangle} tone={overdue ? "rose" : "emerald"} hint={overdue ? "Follow up" : "Nothing late"} hintTone={overdue ? "danger" : "success"} />
        <InvKpi label="Due in 7 days" value={formatINR(week)} icon={CalendarClock} tone="amber" hint="Expected soon" />
        <InvKpi label="Customers owing" value={customers.length} icon={Users} tone="violet" hint="With a balance" />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">{buckets.map(({ b, amt }) => <span key={b} className="rounded-full border border-border bg-card px-3 py-1"><span className="text-muted-foreground">{AGE_LABEL[b]}</span> <b className="tabular-nums">{formatINR(amt)}</b></span>)}</div>
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
        {dateF.strip}
        <StatusTabs<Tab> value={tab} onChange={setTab} options={[{ value: "invoices", label: `Invoices (${open.length})` }, { value: "customers", label: `Customers (${customers.length})` }]} />
        </div>
        <TableSearch value={query} onChange={setQuery} className="w-full sm:w-80" placeholder="Search invoices by number, customer or phone…" animatedPrefix="Search by " animatedWords={["invoice no.", "customer", "phone"]} />
      </div>
      {tab === "invoices"
        ? <InvTable fill columns={invCols} rows={rows} rowKey={(i) => i.id} onRowClick={(i) => router.push(`/invoice/${i.id}?from=/accounts/receivables`)} itemLabel="invoice" resetKey={`${tab}${query}${dateF.key}`} emptyTitle="No customer balances" emptyHint="Issued invoices with an unpaid balance appear here." />
        : <InvTable fill columns={custCols} rows={customers.filter((c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q))} rowKey={(c) => c.id} onRowClick={(c) => router.push(ledgerHref(c.id))} itemLabel="customer" resetKey={`${tab}${query}${dateF.key}`} emptyTitle="No customer balances" />}
      {dateF.picker}
      <CustomerPaymentForm open={!!payFor} onClose={() => setPayFor(null)} customerName={payFor?.name ?? ""} invoices={payFor ? invoices.filter((i) => isLedgerInvoice(i) && customerKeyOf(i) === payFor.key) : []} />
    </div>
  );
}
