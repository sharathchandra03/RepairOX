"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts & Finance → Receivables → Customer ledger (one customer's account book).
   Tally-style: invoices are DEBITS (they owe us), receipts are CREDITS, refunds paid out are DEBITS; the running
   balance is what the customer owes (Dr). Built from the real invoices, Cash & Bank receipts and succeeded refunds,
   so it can never disagree with the invoice or the Daily Ledger. View-detail-pages standard (DetailHero + sections).
   Route key = lib/party-ledger.customerKeyOf: "c:<customerId>" | "p:<phone>" | "i:<invoiceId>".
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeftRight, BookOpen, CheckCircle2, Receipt, RotateCcw, User, Users, Wallet } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { CustomerPaymentForm } from "@/components/ledger/customer-payment-form";
import { DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { NoPermission } from "@/components/common/no-permission";
import { PinnedRail } from "@/components/common/pinned-rail";
import { PartyLedgerCard } from "@/components/ledger/party-ledger-card";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { useStore } from "@/lib/store";
import { useCashBank } from "@/lib/cash-bank-context";
import { useStoreContext } from "@/lib/store-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { customerKeyOf, customerLines, isLedgerInvoice, sideBalance } from "@/lib/party-ledger";
import { priorRefunded } from "@/lib/invoice-refunds";
import { ageBucket, AGE_LABEL } from "@/lib/supplier-payables";
import { INVOICE_STATUS_LABEL } from "@/lib/mock-data";
import { cn, formatINR } from "@/lib/utils";

const owedOn = (total: number, paid: number) => Math.max(0, Math.round((total - (paid || 0)) * 100) / 100);

export default function CustomerLedgerPage() {
  const params = useParams<{ key: string }>();
  const key = decodeURIComponent(params.key);
  const from = useSearchParams().get("from");
  const { can } = usePermissions();
  const { invoices, invoiceRefunds, customers } = useStore();
  const { entries } = useCashBank();
  const { stores } = useStoreContext();
  const allowed = allow(can, ["view_financial_reports", "manage_payments", "manage_invoices"]);
  const canReceive = allow(can, CAP.invoice.updatePayment);
  const [payOpen, setPayOpen] = useState(false);

  const mine = useMemo(() => invoices.filter((i) => isLedgerInvoice(i) && customerKeyOf(i) === key).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [invoices, key]);
  const refunds = useMemo(() => { const ids = new Set(mine.map((i) => i.id)); return invoiceRefunds.filter((r) => ids.has(r.invoiceId)); }, [invoiceRefunds, mine]);
  // Invoices opened from here come back here (and this page keeps the "from" it was opened with).
  const self = `/accounts/receivables/customer/${encodeURIComponent(key)}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
  const raw = useMemo(() => customerLines({ invoices: mine, entries, refunds }).map((l) => (l.href?.startsWith("/invoice/") ? { ...l, href: `${l.href}?from=${encodeURIComponent(self)}` } : l)), [mine, entries, refunds, self]);
  const storeNames = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s.name])), [stores]);
  const customerId = key.startsWith("c:") ? key.slice(2) : "";
  const master = customerId ? customers.find((c) => c.id === customerId) : undefined;
  const last = mine[mine.length - 1];
  const name = master?.fullName || last?.customer || "Customer";
  const phone = master?.mobile || last?.phone || "";
  const company = master?.companyId ? "" : last?.company ?? "";

  const billed = mine.reduce((n, i) => n + i.total, 0);
  const received = mine.reduce((n, i) => n + (i.paidAmount || 0), 0);
  const refunded = priorRefunded(refunds);
  const owed = mine.reduce((n, i) => n + owedOn(i.total, i.paidAmount), 0);
  const now = Date.now();
  const overdue = mine.filter((i) => owedOn(i.total, i.paidAmount) > 0 && i.dueDate && ageBucket(i.dueDate, now) !== "current").reduce((n, i) => n + owedOn(i.total, i.paidAmount), 0);
  const buckets = (Object.keys(AGE_LABEL) as (keyof typeof AGE_LABEL)[]).map((b) => ({ b, amt: mine.filter((i) => owedOn(i.total, i.paidAmount) > 0 && ageBucket(i.dueDate, now) === b).reduce((n, i) => n + owedOn(i.total, i.paidAmount), 0) })).filter((x) => x.amt > 0);

  if (!allowed) return <NoPermission title="Customer ledger" subtitle="Ask an administrator for access to financial reports or invoices." />;
  const back = from || "/accounts/receivables";
  if (!mine.length) return <div className="space-y-4"><BackPill href={back} label="Back" /><p className="py-16 text-center text-muted-foreground">No issued invoices found for this customer, or you don&apos;t have access to them.</p></div>;

  const unlinked = key.startsWith("i:");
  return (
    <div className="space-y-6">
      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <BackPill href={back} label="Back" />
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"><User className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="font-display text-xl font-extrabold leading-tight text-foreground sm:text-2xl">{name}</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{[phone, company, master?.email].filter(Boolean).join(" · ") || "No phone on record"}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20">Customer ledger</span>
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", owed > 0 ? "bg-amber-50 text-amber-700 ring-amber-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>{owed > 0 ? `Owes ${formatINR(owed)}` : "Settled"}</span>
                {unlinked && <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground ring-1 ring-inset ring-border">This invoice only (no phone or customer record)</span>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            {customerId && master && (
              <Link href={`/customers/${master.id}`} className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-card px-4 text-[13px] font-semibold shadow-card transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"><Users className="h-3.5 w-3.5" />Customer profile</Link>
            )}
            {canReceive && owed > 0 && <button type="button" onClick={() => setPayOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-full bg-[#4361EE] px-4 text-[13px] font-semibold text-white shadow-card transition hover:bg-[#3651DE]"><Wallet className="h-3.5 w-3.5" />Receive payment</button>}
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Invoices" value={mine.length} />
          <SummaryCard label="Total billed" value={formatINR(billed)} />
          <SummaryCard label="Received" value={formatINR(received)} tone="text-emerald-700" />
          <SummaryCard label="Refunded" value={formatINR(refunded)} />
          <SummaryCard label="Balance owed" value={formatINR(owed)} tone={owed > 0 ? "text-rose-600" : undefined} />
          <SummaryCard label="Overdue" value={formatINR(overdue)} tone={overdue > 0 ? "text-rose-600" : undefined} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <PartyLedgerCard raw={raw} side="dr" title="Customer ledger" partyName={name} partyLines={[phone, company].filter(Boolean)} accent="blue" storeNames={storeNames}
            emptyHint="Invoices, receipts and refunds for this customer appear here." />
          <DetailSection id="invoices" icon={Receipt} title="Invoices" accent="emerald" delay={0.1}>
            <div className="overflow-x-auto rounded-xl border border-border rox-grid-scroll">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead className="bg-[#EEF1FD] text-[#4361EE]"><tr className="text-[10px] font-semibold uppercase tracking-wider">
                  <th className="px-3 py-2.5 text-left">Invoice</th><th className="px-3 py-2.5 text-center">Date</th><th className="px-3 py-2.5 text-center">Due</th>
                  <th className="px-3 py-2.5 text-right">Total</th><th className="px-3 py-2.5 text-right">Received</th><th className="px-3 py-2.5 text-right">Balance</th><th className="px-3 py-2.5 text-center">Status</th>
                </tr></thead>
                <tbody>
                  {[...mine].reverse().map((i) => {
                    const bal = owedOn(i.total, i.paidAmount);
                    return (
                      <tr key={i.id} className="border-t border-border hover:bg-muted/30">
                        <td className="px-3 py-2.5"><Link href={`/invoice/${i.id}?from=${encodeURIComponent(self)}`} className="font-bold text-[#4361EE] hover:underline">{i.id}</Link></td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center text-muted-foreground">{fmtDate(i.createdAt)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center text-muted-foreground">{i.dueDate ? fmtDate(i.dueDate) : "—"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{formatINR(i.total)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{formatINR(i.paidAmount || 0)}</td>
                        <td className={cn("px-3 py-2.5 text-right font-bold tabular-nums", bal > 0 && "text-rose-600")}>{formatINR(bal)}</td>
                        <td className="px-3 py-2.5"><ToneChip tone={bal === 0 ? "success" : i.status === "overdue" ? "danger" : "warning"} label={bal === 0 ? "Paid" : INVOICE_STATUS_LABEL[i.status]} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </DetailSection>
        </div>

        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Balance</h3>
            <p className={cn("mt-2 font-display text-2xl font-extrabold tabular-nums", owed > 0 && "text-rose-600")}>{sideBalance(owed, "dr")}</p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{owed > 0 ? "Debit balance: the customer owes this." : "Nothing is owed."}</p>
            {buckets.length > 0 && (
              <div className="mt-4 space-y-1.5 border-t border-border pt-3 text-[12.5px]">
                {buckets.map((b) => <div key={b.b} className="flex justify-between"><span className="text-muted-foreground">{AGE_LABEL[b.b]}</span><b className="tabular-nums">{formatINR(b.amt)}</b></div>)}
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick actions</h3>
            <div className="mt-3 space-y-2.5">
              {canReceive && owed > 0 && (
                <button type="button" onClick={() => setPayOpen(true)} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:bg-muted/40">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><Wallet className="h-4 w-4" /></span>
                  <span><span className="block text-[13px] font-semibold">Receive payment</span><span className="block text-[11.5px] text-muted-foreground">Choose which invoices it pays</span></span>
                </button>
              )}
              {[
                ...(master ? [{ icon: Users, t: "Customer profile", s: "Tickets, invoices, loyalty and history", href: `/customers/${master.id}` }] : []),
                { icon: BookOpen, t: "Daily Ledger", s: "Every rupee in and out, by day", href: "/accounts/ledger" },
                { icon: ArrowLeftRight, t: "Cash & Bank", s: "Where the money went", href: "/accounts/cash-bank" },
              ].map((a) => (
                <Link key={a.t} href={a.href} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><a.icon className="h-4 w-4" /></span>
                  <span><span className="block text-[13px] font-semibold">{a.t}</span><span className="block text-[11.5px] text-muted-foreground">{a.s}</span></span>
                </Link>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 text-[12.5px] leading-relaxed text-muted-foreground shadow-card">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"><AlertTriangle className="h-3.5 w-3.5" />How to read it</p>
            Invoices are debits, receipts credits. Refunds paid out are debits again. <RotateCcw className="inline h-3 w-3" /> A payment taken before it was posted to Cash &amp; Bank shows as one receipt on the invoice date. <CheckCircle2 className="inline h-3 w-3" /> Draft, cancelled and proforma documents are not part of the books.
          </div>
        </PinnedRail>
      </div>
      <CustomerPaymentForm open={payOpen} onClose={() => setPayOpen(false)} customerName={name} invoices={mine} />
    </div>
  );
}
