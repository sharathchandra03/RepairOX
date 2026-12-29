"use client";
/* View Expense: full page (never a drawer). Items, GST split, payment, and where the money was posted. */
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { BookOpen, CalendarDays, CreditCard, FileText, ListChecks, Paperclip, Pencil, Receipt, StickyNote, Tag, Trash2, Wallet } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { NoPermission } from "@/components/common/no-permission";
import { Button } from "@/components/ui/button";
import { ExpenseDeleteDialog } from "@/components/expenses/expense-delete-dialog";
import { PAYMENT_MODE_LABELS, useExpenses } from "@/lib/expense-store";
import { lineTax, lineTaxable, lineTotal } from "@/lib/expense-calc";
import { useLedger } from "@/lib/accounting-service";
import { postedEntryFor } from "@/lib/cash-bank-store";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { cn, formatINR } from "@/lib/utils";

const fmtDate = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const fmtStamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function ExpenseViewPage() {
  const { id: raw } = useParams<{ id: string }>();
  const id = decodeURIComponent(raw);
  const router = useRouter();
  const { can } = usePermissions();
  const expenses = useExpenses();
  const { getEntriesByReference } = useLedger();
  const [cancelOpen, setCancelOpen] = useState(false);
  const e = expenses.find((x) => x.id === id);

  if (!allow(can, CAP.expense.view)) return <NoPermission title="Expenses" subtitle="Ask an administrator for the View Expenses permission." />;
  if (!e) return <div className="space-y-4"><BackPill href="/expenses" label="Back to Expenses" /><div className="grid h-52 place-items-center text-[14px] text-muted-foreground">Expense not found, or still loading.</div></div>;

  const cancelled = e.status === "cancelled";
  const canEdit = allow(can, CAP.expense.edit) && !cancelled;
  const canDelete = allow(can, CAP.expense.delete) && !cancelled;
  const legacy = e.items.length === 0;
  const lines = legacy ? [{ id: "legacy", name: e.description || e.category, qty: 1, rate: e.amount, gstRate: 0 }] : e.items;
  const ledger = getEntriesByReference(e.expenseId);
  const posted = ledger.find((l) => l.status === "posted");
  const cb = postedEntryFor("expense", e.id);

  return (
    <div className="space-y-5">
      <BackPill href="/expenses" label="Back to Expenses" />
      <DetailHero>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white shadow-sm"><Receipt className="h-6 w-6" /></span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-[1.5rem] font-extrabold leading-tight tracking-tight">{e.expenseId}</h1>
                <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", cancelled ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>{cancelled ? "Cancelled" : "Active"}</span>
                {e.gstEnabled && <span className="inline-flex h-6 items-center rounded-full bg-[#EEF1FD] px-2.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#B3BFF6]">With GST</span>}
              </div>
              <p className="truncate text-[13px] text-muted-foreground">{e.vendor ? `${e.vendor} · ` : ""}{e.description}</p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            {canEdit && <Button variant="outline" className="gap-1.5" onClick={() => router.push(`/expenses/${e.id}/edit`)}><Pencil className="h-4 w-4" />Edit</Button>}
            {canDelete && <Button variant="destructive" className="gap-1.5" onClick={() => setCancelOpen(true)}><Trash2 className="h-4 w-4" />Cancel expense</Button>}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <SummaryCard label="Total" value={formatINR(e.amount)} accent="blue" />
          <SummaryCard label={e.gstEnabled ? "GST" : "Before GST"} value={formatINR(e.gstEnabled ? e.taxAmount : e.amount)} />
          <SummaryCard label="Category" value={e.category || "—"} />
          <SummaryCard label="Date" value={fmtDate(e.date)} />
          <SummaryCard label="Payment" value={PAYMENT_MODE_LABELS[e.paymentMode]} />
        </div>
      </DetailHero>

      {cancelled && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">
          <p className="font-semibold">This expense was cancelled{e.cancelledBy ? ` by ${e.cancelledBy}` : ""}{e.cancelledAt ? ` on ${fmtStamp(e.cancelledAt)}` : ""}.</p>
          {e.cancellationReason && <p className="mt-0.5">Reason: {e.cancellationReason}</p>}
          <p className="mt-0.5 text-rose-600">The ledger entry and the Cash &amp; Bank entry were reversed.</p>
        </div>
      )}

      <DetailSection icon={ListChecks} title="Expense items" accent="emerald">
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[560px] text-[13.5px]">
            <thead>
              <tr className="bg-[#EEF1FD] text-left text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">
                <th className="px-4 py-2.5">Item</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Rate</th>
                {e.gstEnabled && <th className="px-3 py-2.5 text-right">GST</th>}
                <th className="px-4 py-2.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="px-4 py-3 font-medium">{l.name}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{l.qty}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatINR(l.rate)}</td>
                  {e.gstEnabled && <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{l.gstRate}% · {formatINR(lineTax(l, true))}</td>}
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatINR(legacy ? e.amount : lineTotal(l, e.gstEnabled))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {e.gstEnabled && (
                <>
                  <tr className="border-t border-border text-muted-foreground"><td colSpan={4} className="px-4 py-2 text-right">Amount before GST</td><td className="px-4 py-2 text-right tabular-nums">{formatINR(lines.reduce((n, l) => n + lineTaxable(l), 0))}</td></tr>
                  <tr className="text-muted-foreground"><td colSpan={4} className="px-4 py-2 text-right">GST</td><td className="px-4 py-2 text-right tabular-nums">{formatINR(e.taxAmount)}</td></tr>
                </>
              )}
              <tr className="border-t border-border bg-muted/30"><td colSpan={e.gstEnabled ? 4 : 3} className="px-4 py-3 text-right font-semibold">Total Expense Amount</td><td className="px-4 py-3 text-right text-[15px] font-extrabold tabular-nums">{formatINR(e.amount)}</td></tr>
            </tfoot>
          </table>
        </div>
      </DetailSection>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <DetailSection icon={FileText} title="Details" accent="blue">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetailField label="Expense number" value={e.expenseId} highlight />
            <DetailField label="Original invoice number" value={e.originalInvoiceNo} />
            <DetailField label="Category" value={<span className="inline-flex items-center gap-1.5"><Tag className="h-3.5 w-3.5 text-zinc-400" />{e.category}</span>} />
            <DetailField label="Date" value={<span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 text-zinc-400" />{fmtDate(e.date)}{e.time ? ` · ${e.time}` : ""}</span>} />
            <DetailField label="Payment mode" value={<span className="inline-flex items-center gap-1.5"><CreditCard className="h-3.5 w-3.5 text-zinc-400" />{PAYMENT_MODE_LABELS[e.paymentMode]}</span>} />
            <DetailField label="Party name" value={e.vendor} />
            {e.employee && <DetailField label="Employee" value={e.employee} />}
          </div>
        </DetailSection>

        <DetailSection icon={BookOpen} title="Posted to the books" accent="violet">
          <div className="space-y-3 text-[13.5px]">
            <Row label="Ledger entry" value={posted ? <span className="font-semibold text-emerald-700">{posted.id} · Posted</span> : cancelled ? <span className="text-rose-600">Reversed</span> : <span className="text-muted-foreground">Not linked yet</span>} />
            <Row label="Cash & Bank" value={cb ? <Link href="/accounts/cash-bank" className="font-semibold text-[#4361EE] hover:underline">{cb.id} · {formatINR(cb.amount)} out</Link> : <span className="text-muted-foreground">{cancelled ? "Reversed" : "Not posted"}</span>} />
            <Row label="Daily ledger" value={<Link href={`/accounts/ledger/${e.date}`} className="font-semibold text-[#4361EE] hover:underline">Open {fmtDate(e.date)}</Link>} />
            <Row label="Reports" value={<Link href="/reports" className="font-semibold text-[#4361EE] hover:underline">Counts in Total Expenses</Link>} />
          </div>
        </DetailSection>
      </div>

      {(e.internalNotes || e.attachment) && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {e.internalNotes && (
            <DetailSection icon={StickyNote} title="Notes" accent="amber">
              <p className="whitespace-pre-wrap rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13.5px] text-amber-800">{e.internalNotes}</p>
            </DetailSection>
          )}
          {e.attachment && (
            <DetailSection icon={Paperclip} title="Bill / receipt" accent="sky">
              {e.attachment.startsWith("data:image") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={e.attachment} alt="Bill" className="max-h-72 w-full rounded-xl border border-border bg-zinc-50 object-contain" />
              ) : (
                <a href={e.attachment} download={`${e.expenseId}-bill`} className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-[#4361EE] hover:underline"><Paperclip className="h-4 w-4" />Download the attached bill</a>
              )}
            </DetailSection>
          )}
        </div>
      )}

      <DetailSection icon={Wallet} title="Record info" accent="neutral">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <DetailField flat label="Created by" value={e.createdBy} />
          <DetailField flat label="Created" value={fmtStamp(e.createdAt)} />
          <DetailField flat label="Last updated" value={fmtStamp(e.updatedAt)} />
        </div>
      </DetailSection>

      <ExpenseDeleteDialog expense={e} open={cancelOpen} onClose={() => setCancelOpen(false)} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-4 border-b border-border/60 pb-2.5 last:border-0 last:pb-0"><span className="text-muted-foreground">{label}</span><span className="text-right">{value}</span></div>;
}
