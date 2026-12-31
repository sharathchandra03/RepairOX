"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts & Finance → Payables → Supplier ledger (one supplier's account book).
   What we bought (purchase orders and direct purchases, item by item: ordered, received, rate, amount), what the supplier
   billed, what we paid, and the Tally-style running ledger: purchases and refunds received are CREDITS (we owe them),
   payments and credit notes are DEBITS; the balance is what we owe (Cr). View-detail-pages standard.
   Route key = the supplier's name (URL-encoded), the same key Payables uses.
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { BookOpen, ChevronDown, ClipboardList, Eye, FileText, Receipt, Truck, Wallet } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { NoPermission } from "@/components/common/no-permission";
import { PinnedRail } from "@/components/common/pinned-rail";
import { PartyLedgerCard } from "@/components/ledger/party-ledger-card";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePayables } from "@/lib/payables-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { DOC_META } from "@/lib/inventory-ops";
import { purchaseGroups, runLedger, sideBalance, supplierLines } from "@/lib/party-ledger";
import { AGE_LABEL, ageing, netOwed, vendorSummaries } from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export default function SupplierLedgerPage() {
  const params = useParams<{ key: string }>();
  const name = decodeURIComponent(params.key);
  const from = useSearchParams().get("from");
  const { can } = usePermissions();
  const { docs, vendors, ready } = useInventoryOps();
  const { bills, payments, allocations, refunds } = usePayables();
  const canView = allow(can, CAP.payables.view);
  const canRecord = allow(can, CAP.payables.record), canPay = allow(can, CAP.payables.pay);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const vendor = vendors.find((v) => same(v.name, name));
  const display = vendor?.name ?? name;
  const raw = useMemo(() => supplierLines({ vendor: name, bills, payments, refunds, docs }), [name, bills, payments, refunds, docs]);
  const groups = useMemo(() => purchaseGroups({ vendor: name, docs, bills, payments, allocations }), [name, docs, bills, payments, allocations]);
  const summary = useMemo(() => vendorSummaries(bills, payments, allocations, docs, Date.now(), refunds).find((s) => same(s.vendor, name)), [bills, payments, allocations, docs, refunds, name]);
  const myBills = useMemo(() => bills.filter((b) => same(b.vendorName, name)), [bills, name]);
  const age = useMemo(() => ageing(myBills.filter((b) => b.kind === "invoice"), allocations), [myBills, allocations]);
  const books = useMemo(() => runLedger(raw, "cr"), [raw]);

  const purchased = books.lines.reduce((n, l) => n + (l.voucher === "Purchase" ? l.credit : 0), 0);
  const paid = books.lines.reduce((n, l) => n + (l.voucher === "Payment" ? l.debit : 0), 0);
  const owed = books.closing;
  const held = (summary?.advances ?? 0) + (summary?.credits ?? 0);
  const back = from || (vendor ? `/inventory/vendors/${encodeURIComponent(vendor.id)}` : "/accounts/payables");

  if (!canView) return <NoPermission title="Supplier ledger" subtitle="Ask an administrator for the View Payables permission." />;
  if (ready && !vendor && raw.length === 0) return <div className="space-y-4"><BackPill href="/accounts/payables" label="Back to Payables" /><p className="py-16 text-center text-muted-foreground">No purchases, bills or payments found for this supplier.</p></div>;

  const toggle = (id: string, def: boolean) => setOpen((o) => ({ ...o, [id]: !(o[id] ?? def) }));
  const agedBuckets = (Object.keys(AGE_LABEL) as (keyof typeof AGE_LABEL)[]).filter((b) => age[b] > 0);
  return (
    <div className="space-y-6">
      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <BackPill href={back} label="Back" />
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"><Truck className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="font-display text-xl font-extrabold leading-tight text-foreground sm:text-2xl">{display}</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{[vendor?.id, vendor?.gstNumber ? `GST ${vendor.gstNumber}` : "", vendor?.phone, vendor?.paymentTerms].filter(Boolean).join(" · ") || "Supplier"}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20">Supplier ledger</span>
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", owed > 0.005 ? "bg-amber-50 text-amber-700 ring-amber-200" : owed < -0.005 ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>
                  {owed > 0.005 ? `We owe ${formatINR(owed)}` : owed < -0.005 ? `Supplier owes ${formatINR(-owed)}` : "Settled"}
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            {vendor && <Link href={`/inventory/vendors/${encodeURIComponent(vendor.id)}`} className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-card px-4 text-[13px] font-semibold shadow-card transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"><Eye className="h-3.5 w-3.5" />Supplier profile</Link>}
            {canRecord && <Link href={`/accounts/payables?new=invoice&vendor=${encodeURIComponent(display)}`} className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-card px-4 text-[13px] font-semibold shadow-card transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"><Receipt className="h-3.5 w-3.5" />Record bill</Link>}
            {canPay && <Link href={`/accounts/payables?pay=1&vendor=${encodeURIComponent(display)}`} className="inline-flex h-9 items-center gap-2 rounded-full bg-[#4361EE] px-4 text-[13px] font-semibold text-white shadow-card transition hover:bg-[#3651DE]"><Wallet className="h-3.5 w-3.5" />Record payment</Link>}
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Orders & receipts" value={groups.length} />
          <SummaryCard label="Total purchased" value={formatINR(purchased)} />
          <SummaryCard label="Total paid" value={formatINR(paid)} tone="text-emerald-700" />
          <SummaryCard label="Advances & credits" value={formatINR(held)} />
          <SummaryCard label="Balance owed" value={formatINR(Math.max(owed, 0))} tone={owed > 0.005 ? "text-rose-600" : undefined} />
          <SummaryCard label="Overdue" value={formatINR(summary?.overdue ?? 0)} tone={(summary?.overdue ?? 0) > 0 ? "text-rose-600" : undefined} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <DetailSection id="purchases" icon={ClipboardList} title="What we bought" accent="teal" delay={0.04}
            action={<span className="text-[11px] font-medium text-muted-foreground">{groups.length} order{groups.length === 1 ? "" : "s"} / receipt{groups.length === 1 ? "" : "s"}</span>}>
            {groups.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">No purchase orders or direct purchases for this supplier yet.</p>}
            <div className="space-y-3">
              {groups.map((g, idx) => {
                const isOpen = open[g.id] ?? idx === 0;
                const meta = g.kind === "po" ? DOC_META.purchase_order : DOC_META.grn;
                const st = meta.statuses[g.status];
                const orderedQty = g.lines.reduce((n, l) => n + l.qty, 0), gotQty = g.lines.reduce((n, l) => n + l.received, 0);
                return (
                  <div key={g.id} className="rounded-xl border border-border bg-muted/20">
                    <button type="button" onClick={() => toggle(g.id, idx === 0)} aria-expanded={isOpen} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-indigo-100 text-[11px] font-bold text-indigo-700">{idx + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <Link href={`/inventory/docs/${g.id}`} onClick={(e) => e.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{g.id}</Link>
                          <span className="text-[11.5px] text-muted-foreground">{g.kind === "po" ? "Purchase order" : "Direct purchase"} · {fmtDate(g.date)}</span>
                          {st && <span className="w-28"><ToneChip tone={st.tone} label={st.label} /></span>}
                        </span>
                        <span className="mt-0.5 block text-[12px] text-muted-foreground">{g.lines.length} item{g.lines.length === 1 ? "" : "s"} · {gotQty}/{orderedQty} received{g.grns.length > 0 && g.kind === "po" ? ` in ${g.grns.length} receipt${g.grns.length === 1 ? "" : "s"}` : ""}</span>
                      </span>
                      <span className="grid grid-cols-3 gap-5 text-right text-[12px]">
                        <span><span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Value</span><b className="tabular-nums">{formatINR(g.value)}</b></span>
                        <span><span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Paid</span><b className="tabular-nums text-emerald-700">{formatINR(g.paid)}</b></span>
                        <span><span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Owing</span><b className={cn("tabular-nums", g.outstanding > 0 && "text-rose-600")}>{formatINR(g.outstanding)}</b></span>
                      </span>
                      <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")} />
                    </button>
                    {isOpen && (
                      <div className="border-t border-border px-4 pb-4 pt-3">
                        <div className="overflow-x-auto rounded-xl border border-border bg-card rox-grid-scroll">
                          <table className="w-full min-w-[620px] text-[13px]">
                            <thead className="bg-[#EEF1FD] text-[#4361EE]"><tr className="text-[10px] font-semibold uppercase tracking-wider">
                              <th className="px-3 py-2 text-left">Item</th><th className="px-3 py-2 text-right">Ordered</th><th className="px-3 py-2 text-right">Received</th>
                              <th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">GST</th><th className="px-3 py-2 text-right">Amount</th>
                            </tr></thead>
                            <tbody>
                              {g.lines.map((l, i) => (
                                <tr key={i} className="border-t border-border">
                                  <td className="px-3 py-2 font-medium">{l.name}</td>
                                  <td className="px-3 py-2 text-right tabular-nums">{l.qty}</td>
                                  <td className={cn("px-3 py-2 text-right tabular-nums", l.received < l.qty ? "font-semibold text-amber-700" : "text-emerald-700")}>{l.received}</td>
                                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(l.unitCost)}</td>
                                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{l.taxPct ? `${l.taxPct}%` : "—"}</td>
                                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatINR(l.amount)}</td>
                                </tr>
                              ))}
                              {Math.abs(g.extras) >= 0.5 && (
                                <tr className="border-t border-border"><td colSpan={5} className="px-3 py-2 text-right text-muted-foreground">Discount, charges and rounding</td><td className="px-3 py-2 text-right font-semibold tabular-nums">{g.extras > 0 ? "" : "−"}{formatINR(Math.abs(g.extras))}</td></tr>
                              )}
                              <tr className="border-t-2 border-border bg-muted/40 font-bold"><td colSpan={5} className="px-3 py-2 text-right">Total</td><td className="px-3 py-2 text-right tabular-nums">{formatINR(g.value)}</td></tr>
                            </tbody>
                          </table>
                        </div>
                        <div className="mt-3 grid gap-3 text-[12.5px] sm:grid-cols-3">
                          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Goods received</p>
                            {g.grns.length === 0 ? <p className="mt-1 text-muted-foreground">Nothing received yet</p> : g.grns.map((r) => <p key={r.id} className="mt-1"><Link href={`/inventory/docs/${r.id}`} className="font-semibold text-[#4361EE] hover:underline">{r.id}</Link> <span className="text-muted-foreground">· {fmtDate(r.date)} · {formatINR(r.value)}</span></p>)}</div>
                          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Supplier invoices</p>
                            {g.bills.length === 0 ? <p className="mt-1 text-muted-foreground">Not invoiced yet</p> : g.bills.map((b) => <p key={b.id} className="mt-1"><Link href={`/accounts/payables/${b.id}`} className="font-semibold text-[#4361EE] hover:underline">{b.supplierRef || b.id}</Link> <span className="text-muted-foreground">· {formatINR(b.total)} · paid {formatINR(b.paid)}</span></p>)}</div>
                          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Payment</p>
                            <p className="mt-1">Billed <b className="tabular-nums">{formatINR(g.billed)}</b></p>
                            <p>Paid <b className="tabular-nums text-emerald-700">{formatINR(g.paid)}</b></p>
                            <p>Still owing <b className={cn("tabular-nums", g.outstanding > 0 && "text-rose-600")}>{formatINR(g.outstanding)}</b></p></div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </DetailSection>

          <PartyLedgerCard raw={raw} side="cr" title="Supplier ledger" partyName={display} partyLines={[vendor?.gstNumber ? `GST ${vendor.gstNumber}` : "", vendor?.phone ?? ""].filter(Boolean)} accent="blue"
            emptyHint="Supplier invoices, goods received and payments appear here." />
        </div>

        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Balance</h3>
            <p className={cn("mt-2 font-display text-2xl font-extrabold tabular-nums", owed > 0.005 && "text-rose-600")}>{sideBalance(owed, "cr")}</p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{owed > 0.005 ? "Credit balance: we owe this to the supplier." : owed < -0.005 ? "Debit balance: the supplier owes us (advance, credit note or refund due)." : "Nothing is owed either way."}</p>
            {summary && <p className="mt-2 text-[12px] text-muted-foreground">Payables net owed: <b className="tabular-nums text-foreground">{formatINR(netOwed(summary))}</b></p>}
            {agedBuckets.length > 0 && (
              <div className="mt-4 space-y-1.5 border-t border-border pt-3 text-[12.5px]">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Invoices owed by age</p>
                {agedBuckets.map((b) => <div key={b} className="flex justify-between"><span className="text-muted-foreground">{AGE_LABEL[b]}</span><b className="tabular-nums">{formatINR(age[b])}</b></div>)}
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick actions</h3>
            <div className="mt-3 space-y-2.5">
              {[
                ...(canPay ? [{ icon: Wallet, t: "Record payment", s: "Pay this supplier", href: `/accounts/payables?pay=1&vendor=${encodeURIComponent(display)}` }] : []),
                ...(canRecord ? [{ icon: Receipt, t: "Record supplier bill", s: "When an invoice arrives", href: `/accounts/payables?new=invoice&vendor=${encodeURIComponent(display)}` }] : []),
                { icon: FileText, t: "Bills & payments", s: "Open this supplier in Payables", href: `/accounts/payables?supplier=${encodeURIComponent(display)}${vendor ? `&from=${encodeURIComponent(vendor.id)}` : ""}` },
                { icon: BookOpen, t: "Daily Ledger", s: "Every rupee in and out, by day", href: "/accounts/ledger" },
              ].map((a) => (
                <Link key={a.t} href={a.href} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><a.icon className="h-4 w-4" /></span>
                  <span><span className="block text-[13px] font-semibold">{a.t}</span><span className="block text-[11.5px] text-muted-foreground">{a.s}</span></span>
                </Link>
              ))}
            </div>
          </div>
        </PinnedRail>
      </div>
    </div>
  );
}
