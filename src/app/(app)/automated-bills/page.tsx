"use client";
/* Automated Bills (recurring invoices) — list + first-time explainer.
   Each schedule creates an invoice on its dates and sends it by Email / WhatsApp / SMS,
   then reminds the customer until it is paid. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing, Bot, PlayCircle, CalendarClock, Mail, MessageCircle, MoreHorizontal, Pause, Pencil, Play, Plus, Repeat, Send, Smartphone, Trash2, Eye, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Pagination } from "@/components/ui/pagination";
import { RoxTableCard, RoxTableHead, RoxHeadRow, RoxTableRow, RoxTableCell, useRoxStickyHeader } from "@/components/ui/rox-table";
import { Can } from "@/components/common/can";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { formatDueDate, inrText, type AutomatedBill, type ChannelKey } from "@/lib/automated-bills";
import { cn } from "@/lib/utils";

const CH_ICON: Record<ChannelKey, typeof Mail> = { email: Mail, whatsapp: MessageCircle, sms: Smartphone };
const CH_LABEL: Record<ChannelKey, string> = { email: "Email", whatsapp: "WhatsApp", sms: "SMS" };
const STATUS = {
  active: { label: "Active", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
  paused: { label: "Paused", cls: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
  completed: { label: "Completed", cls: "bg-zinc-100 text-zinc-700 ring-zinc-200", dot: "bg-zinc-400" },
} as const;

function repeatText(b: AutomatedBill) {
  const unit = b.repeatUnit === "day" ? "day" : b.repeatUnit === "week" ? "week" : "month";
  return b.repeatEvery === 1 ? `Every ${unit}` : `Every ${b.repeatEvery} ${unit}s`;
}

function Explainer() {
  const cards = [
    { icon: Repeat, title: "Creating repeated bills?", body: "Automate sending of repeat bills based on a schedule of your choice.", tint: "from-[#EEF1FD] to-white", chip: "bg-[#4361EE]" },
    { icon: Bot, title: "Automated Billing", body: "Invoices are generated and sent by Email, WhatsApp and SMS daily, weekly or monthly.", tint: "from-emerald-50 to-white", chip: "bg-emerald-500" },
    { icon: BellRing, title: "Easy Reminders & Payment", body: "Customers get a pay link and automatic reminders until the invoice is paid.", tint: "from-amber-50 to-white", chip: "bg-amber-500" },
  ];
  return (
    <div className="space-y-6">
      <div className="grid gap-5 md:grid-cols-3">
        {cards.map((c) => (
          <div key={c.title} className="overflow-hidden rounded-2xl border-2 border-zinc-200 bg-card shadow-card">
            <div className={cn("grid h-40 place-items-center bg-gradient-to-b", c.tint)}>
              <span className={cn("grid h-16 w-16 place-items-center rounded-2xl text-white shadow-lg", c.chip)}><c.icon className="h-8 w-8" /></span>
            </div>
            <div className="border-t border-zinc-200 p-5 text-center">
              <h3 className="font-display text-[16px] font-bold">{c.title}</h3>
              <p className="mt-1 text-[13px] text-muted-foreground">{c.body}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-col items-center gap-3 pb-4 text-center">
        <p className="text-[13px] text-muted-foreground">Schedule your repeated bills hassle-free</p>
        <Can permission="manage_invoices"><Link href="/automated-bills/new"><Button className="rounded-full"><Plus className="h-4 w-4" /> Create Automated Bill</Button></Link></Can>
      </div>
    </div>
  );
}

export default function AutomatedBillsPage() {
  const router = useRouter();
  const { apiFetch } = usePermissions();
  const { wrapRef, theadTop } = useRoxStickyHeader();
  const [bills, setBills] = useState<AutomatedBill[] | null>(null);
  const [configured, setConfigured] = useState<Record<ChannelKey, boolean> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [del, setDel] = useState<AutomatedBill | null>(null);
  const [intro, setIntro] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const load = useCallback(async () => {
    const r = await apiFetch("/api/automated-bills");
    if (r.ok && r.json?.ok) setBills(r.json.bills);
    else { setBills([]); toast.error(r.json?.error ?? "Could not load automated bills."); }
  }, [apiFetch]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    void (async () => { const r = await apiFetch("/api/messaging"); if (r.ok && r.json?.ok) setConfigured(r.json.configured); })();
  }, [apiFetch]);

  const act = async (b: AutomatedBill, what: "pause" | "resume" | "run") => {
    setBusy(b.id);
    const r = what === "run"
      ? await apiFetch(`/api/automated-bills/${b.id}/run`, { method: "POST" })
      : await apiFetch(`/api/automated-bills/${b.id}`, { method: "PATCH", body: JSON.stringify({ action: what }) });
    setBusy(null);
    if (!(r.ok && r.json?.ok)) { toast.error(r.json?.error ?? "That didn't work."); return; }
    if (what === "run") {
      const s = r.json.summary;
      if (s.errors?.length) toast.error("Invoice created, but something failed", { description: s.errors[0] });
      else toast.success(s.invoices ? "Invoice created" : "Nothing to create", { description: s.invoices ? `${s.messagesSent} message${s.messagesSent === 1 ? "" : "s"} sent${s.messagesFailed ? `, ${s.messagesFailed} failed (see the bill's activity)` : ""}.` : undefined });
    } else toast.success(what === "pause" ? "Paused" : "Resumed");
    void load();
  };
  const remove = async () => {
    if (!del) return;
    const r = await apiFetch(`/api/automated-bills/${del.id}`, { method: "DELETE" });
    setDel(null);
    if (r.ok && r.json?.ok) { toast.success("Automated bill deleted", { description: "Invoices already created are kept." }); void load(); }
    else toast.error(r.json?.error ?? "Could not delete.");
  };

  const paged = useMemo(() => (bills ?? []).slice((page - 1) * pageSize, page * pageSize), [bills, page, pageSize]);
  const totalPages = Math.max(1, Math.ceil((bills?.length ?? 0) / pageSize));
  const usesUnconfigured = (b: AutomatedBill) => configured && (Object.keys(b.channels) as ChannelKey[]).some((k) => b.channels[k] && !configured[k]);

  return (
    <div className="space-y-6">
      <div ref={wrapRef}>
        <PageHeader eyebrow="Billing" title="Automated Bills" subtitle="Repeat invoices created and sent for you by Email, WhatsApp and SMS."
          actions={<>
            <Button variant="outline" size="md" className="rounded-full" onClick={() => setIntro((v) => !v)}><PlayCircle className="h-4 w-4" /> What is Automated Bills</Button>
            <Link href="/automated-bills/channels"><Button variant="outline" size="md" className="rounded-full"><Send className="h-4 w-4" /> Channels</Button></Link>
            {bills && bills.length > 0 && <Can permission="manage_invoices"><Link href="/automated-bills/new"><Button size="md" className="rounded-full"><Plus className="h-4 w-4" /> Create Automated Bill</Button></Link></Can>}
          </>} />
      </div>

      {bills === null ? <div className="h-48 animate-pulse rounded-2xl bg-muted" />
        : (
          <>
            {(bills.length === 0 || intro) && <Explainer />}
            {bills.length > 0 && <>
            <RoxTableCard>
              <colgroup><col className="w-[22%]" /><col className="w-[11%]" /><col className="w-[14%]" /><col className="w-[13%]" /><col className="w-[15%]" /><col className="w-[11%]" /><col className="w-[8%]" /><col className="w-[6%]" /></colgroup>
              <RoxTableHead top={theadTop}>
                <RoxHeadRow>
                  {["Customer", "Amount", "Repeats", "Next invoice", "Sends via", "Status", "Created", ""].map((h, i) => <th key={i} className="px-3 py-4">{h}</th>)}
                </RoxHeadRow>
              </RoxTableHead>
              <tbody>
                {paged.map((b) => {
                  const st = STATUS[b.status];
                  return (
                    <RoxTableRow key={b.id} className="cursor-pointer border-t border-zinc-500" onClick={() => router.push(`/automated-bills/${b.id}`)}>
                      <RoxTableCell>
                        <p className="truncate font-semibold">{b.customerName}</p>
                        <p className="truncate text-[12px] text-muted-foreground">{b.items.length} item{b.items.length === 1 ? "" : "s"}{b.reminders.enabled ? " · reminders on" : ""}</p>
                      </RoxTableCell>
                      <RoxTableCell className="font-semibold">{inrText(b.amount)}</RoxTableCell>
                      <RoxTableCell><span className="text-[13px]">{repeatText(b)}</span><p className="text-[12px] text-muted-foreground">{b.invoicesGenerated} sent</p></RoxTableCell>
                      <RoxTableCell className="text-[13px]">{b.nextRunDate ? formatDueDate(b.nextRunDate) : "—"}</RoxTableCell>
                      <RoxTableCell>
                        <div className="flex items-center gap-1.5">
                          {(Object.keys(b.channels) as ChannelKey[]).filter((k) => b.channels[k]).map((k) => { const I = CH_ICON[k]; return <span key={k} title={CH_LABEL[k]} className="grid h-7 w-7 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><I className="h-3.5 w-3.5" /></span>; })}
                          {!Object.values(b.channels).some(Boolean) && <span className="text-[12px] text-muted-foreground">Invoice only</span>}
                          {usesUnconfigured(b) && <span title="A selected channel is not set up" className="text-amber-600"><AlertTriangle className="h-4 w-4" /></span>}
                        </div>
                      </RoxTableCell>
                      <RoxTableCell>
                        <span className={cn("flex h-7 w-full min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", st.cls)} title={b.lastError ?? undefined}>
                          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", st.dot)} /><span className="truncate">{b.lastError ? "Needs attention" : st.label}</span>
                        </span>
                      </RoxTableCell>
                      <RoxTableCell className="text-[12px] text-muted-foreground">{new Date(b.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</RoxTableCell>
                      <RoxTableCell onClick={(e) => e.stopPropagation()}>
                        <Dropdown width="w-52" trigger={({ toggle }) => (
                          <button type="button" onClick={toggle} disabled={busy === b.id} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-muted" aria-label="Actions"><MoreHorizontal className="h-4 w-4" /></button>
                        )}>
                          {(close) => (<>
                            <MenuItem icon={Eye} onClick={() => { close(); router.push(`/automated-bills/${b.id}`); }}>View activity</MenuItem>
                            <Can permission="manage_invoices">
                              {b.status === "active" && <MenuItem icon={Send} onClick={() => { close(); void act(b, "run"); }}>Generate next invoice now</MenuItem>}
                              {b.status === "active" ? <MenuItem icon={Pause} onClick={() => { close(); void act(b, "pause"); }}>Pause</MenuItem>
                                : <MenuItem icon={Play} onClick={() => { close(); void act(b, "resume"); }}>Resume</MenuItem>}
                              <MenuItem icon={Pencil} onClick={() => { close(); router.push(`/automated-bills/new?edit=${b.id}`); }}>Edit</MenuItem>
                              <MenuItem icon={Trash2} danger onClick={() => { close(); setDel(b); }}>Delete</MenuItem>
                            </Can>
                          </>)}
                        </Dropdown>
                      </RoxTableCell>
                    </RoxTableRow>
                  );
                })}
              </tbody>
            </RoxTableCard>
            <Pagination page={page} totalPages={totalPages} onPageChange={setPage} totalItems={bills.length} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} itemLabel="automated bill" />
            </>}
          </>
        )}

      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={remove} title="Delete this automated bill?"
        description={del ? `${del.customerName} will no longer be billed automatically. Invoices already created are kept.` : undefined} />
    </div>
  );
}
