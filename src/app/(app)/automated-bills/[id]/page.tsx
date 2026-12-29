"use client";
/* Automated Bill — full page: schedule summary, invoices it created, and every message sent. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Pencil } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { formatDueDate, inrText, type AutomatedBill } from "@/lib/automated-bills";
import { cn } from "@/lib/utils";

type Inv = { invoiceId: string; dueDate: string; createdAt: string; status: string; total: number };
type Msg = { invoiceId: string | null; kind: string; channel: string; to: string | null; status: "sent" | "failed" | "skipped"; error: string | null; at: string };
const KIND: Record<string, string> = { invoice: "Invoice", reminder_before: "Reminder (before due)", reminder_due: "Reminder (due today)" };
const kindLabel = (k: string) => KIND[k] ?? (k.startsWith("reminder_after_") ? `Reminder (${k.slice(15)} days late)` : k);

export default function AutomatedBillDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { apiFetch } = usePermissions();
  const [bill, setBill] = useState<AutomatedBill | null>(null);
  const [invoices, setInvoices] = useState<Inv[]>([]);
  const [messages, setMessages] = useState<Msg[]>([]);
  const load = useCallback(async () => {
    const r = await apiFetch(`/api/automated-bills/${id}`);
    if (r.ok && r.json?.ok) { setBill(r.json.bill); setInvoices(r.json.invoices); setMessages(r.json.messages); }
    else toast.error(r.json?.error ?? "Could not load this automated bill.");
  }, [apiFetch, id]);
  useEffect(() => { void load(); }, [load]);
  if (!bill) return <div className="h-48 animate-pulse rounded-2xl bg-muted" />;
  const channels = Object.entries(bill.channels).filter(([, v]) => v).map(([k]) => k);
  return (
    <div className="mx-auto max-w-[1000px] space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><BackPill href="/automated-bills" fallback="/automated-bills" />
          <div><h1 className="font-display text-xl font-bold">{bill.customerName}</h1><p className="text-[12.5px] text-muted-foreground">{inrText(bill.amount)} every {bill.repeatEvery} {bill.repeatUnit}{bill.repeatEvery > 1 ? "s" : ""}</p></div></div>
        <Link href={`/automated-bills/new?edit=${bill.id}`}><Button variant="outline" className="rounded-full"><Pencil className="h-4 w-4" /> Edit</Button></Link>
      </div>
      {bill.lastError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800">Last run failed: {bill.lastError}</div>}
      <div className="grid gap-3 sm:grid-cols-4">
        {[["Status", bill.status], ["Next invoice", bill.nextRunDate ? formatDueDate(bill.nextRunDate) : "—"], ["Invoices created", String(bill.invoicesGenerated)], ["Sends via", channels.length ? channels.join(", ") : "Invoice only"]].map(([k, v]) => (
          <div key={k} className="rounded-xl border-2 border-zinc-200 bg-card p-4 shadow-card"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{k}</p><p className="mt-1 text-[15px] font-semibold capitalize">{v}</p></div>
        ))}
      </div>
      <section className="overflow-hidden rounded-2xl border-2 border-zinc-300 bg-card">
        <h2 className="border-b border-zinc-300 bg-[#EEF1FD] px-4 py-2.5 text-[12px] font-bold uppercase tracking-wider text-[#4361EE]">Invoices created</h2>
        {invoices.length === 0 ? <p className="p-4 text-[13px] text-muted-foreground">None yet. The first one is created on {bill.nextRunDate ? formatDueDate(bill.nextRunDate) : "—"}.</p> : (
          <table className="w-full text-[13px]"><tbody>{invoices.map((i) => (
            <tr key={i.invoiceId} className="border-t border-zinc-300 first:border-t-0"><td className="px-4 py-2.5 font-semibold">{i.invoiceId}</td><td className="px-4 py-2.5">{inrText(i.total)}</td>
              <td className="px-4 py-2.5 text-muted-foreground">Due {formatDueDate(i.dueDate)}</td><td className="px-4 py-2.5 capitalize">{i.status}</td></tr>))}</tbody></table>)}
      </section>
      <section className="overflow-hidden rounded-2xl border-2 border-zinc-300 bg-card">
        <h2 className="border-b border-zinc-300 bg-[#EEF1FD] px-4 py-2.5 text-[12px] font-bold uppercase tracking-wider text-[#4361EE]">Message activity</h2>
        {messages.length === 0 ? <p className="p-4 text-[13px] text-muted-foreground">No messages sent yet.</p> : (
          <table className="w-full text-[13px]"><tbody>{messages.map((m, i) => (
            <tr key={i} className="border-t border-zinc-300 first:border-t-0 align-top">
              <td className="px-4 py-2.5 text-muted-foreground">{new Date(m.at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}</td>
              <td className="px-4 py-2.5">{kindLabel(m.kind)} {m.invoiceId && <span className="text-muted-foreground">· {m.invoiceId}</span>}</td>
              <td className="px-4 py-2.5 capitalize">{m.channel}</td>
              <td className="px-4 py-2.5"><span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", m.status === "sent" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200")}>{m.status}</span>
                {m.error && <p className="mt-1 max-w-md text-[12px] text-rose-700">{m.error}</p>}</td></tr>))}</tbody></table>)}
      </section>
    </div>
  );
}
