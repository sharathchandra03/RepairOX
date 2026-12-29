"use client";
/* Create / edit an Automated Bill (recurring invoice).
   Customer + items + schedule, then how it is delivered: Email, WhatsApp, SMS and
   payment reminders. Saved through /api/automated-bills; the daily cron does the rest. */
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, CalendarClock, Mail, MessageCircle, Plus, Repeat, Smartphone, Trash2, UserRound, BellRing, ReceiptText, StickyNote } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { FormSectionCard } from "@/components/common/form-section-card";
import { CustomerPicker } from "@/components/common/customer-picker";
import { SettingsSwitch } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStore } from "@/lib/store";
import { useStoreContext } from "@/lib/store-context";
import { usePermissions } from "@/lib/permissions-context";
import type { Customer } from "@/lib/customer-data";
import {
  computeBillTotals, countOccurrences, formatDueDate, inrText, nextRunFor, firstSlotOnOrAfter, MAX_SCHEDULE_INVOICES,
  normalizePhone, type AutomatedBill, type BillReminders, type ChannelKey, type RepeatUnit,
} from "@/lib/automated-bills";
import { cn } from "@/lib/utils";

const FIELD = "!h-11";
const LBL = "flex h-5 items-center gap-1";
type Row = { key: number; name: string; qty: string; price: string };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const isoToYmd = (iso: string) => (iso ? ymd(new Date(iso)) : "");
const ymdToIso = (s: string) => (s ? new Date(`${s}T09:00:00`).toISOString() : "");

const CHANNEL_UI: { key: ChannelKey; label: string; hint: string; icon: typeof Mail; tone: string }[] = [
  { key: "email", label: "Email", hint: "Invoice link in the customer's inbox", icon: Mail, tone: "text-sky-600 bg-sky-50" },
  { key: "whatsapp", label: "WhatsApp", hint: "Message from your WhatsApp Business number", icon: MessageCircle, tone: "text-green-600 bg-green-50" },
  { key: "sms", label: "SMS", hint: "Text message with the pay link", icon: Smartphone, tone: "text-violet-600 bg-violet-50" },
];

function Inner() {
  const router = useRouter();
  const editId = useSearchParams().get("edit");
  const { customers } = useStore();
  const { activeStoreId } = useStoreContext();
  const { apiFetch } = usePermissions();

  const today = ymd(new Date());
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [rows, setRows] = useState<Row[]>([{ key: 1, name: "", qty: "1", price: "" }]);
  const [taxRate, setTaxRate] = useState("");
  const [discount, setDiscount] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState("");
  const [repeatEvery, setRepeatEvery] = useState("1");
  const [repeatUnit, setRepeatUnit] = useState<RepeatUnit>("month");
  const [terms, setTerms] = useState("7");
  const [channels, setChannels] = useState<Record<ChannelKey, boolean>>({ email: false, whatsapp: false, sms: false });
  const [rem, setRem] = useState<BillReminders>({ enabled: false, beforeDays: 2, onDue: true, afterDays: [3] });
  const [afterText, setAfterText] = useState("3");
  const [notes, setNotes] = useState("");
  const [tc, setTc] = useState("");
  const [configured, setConfigured] = useState<Record<ChannelKey, boolean> | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(!!editId);

  useEffect(() => {
    void (async () => {
      const r = await apiFetch("/api/messaging");
      if (r.ok && r.json?.ok) setConfigured(r.json.configured);
    })();
  }, [apiFetch]);

  useEffect(() => {
    if (!editId) return;
    void (async () => {
      const r = await apiFetch(`/api/automated-bills/${editId}`);
      if (!(r.ok && r.json?.ok)) { toast.error(r.json?.error ?? "Could not load this automated bill."); router.replace("/automated-bills"); return; }
      const b = r.json.bill as AutomatedBill;
      setCustomerId(b.customerId ?? ""); setCustomerName(b.customerName); setPhone(b.phone); setEmail(b.email);
      setRows(b.items.map((it, i) => ({ key: i + 1, name: it.name, qty: String(it.qty), price: String(it.price) })));
      setTaxRate(b.taxRate ? String(b.taxRate) : ""); setDiscount(b.discount ? String(b.discount) : "");
      setStartDate(b.startDate); setEndDate(b.endDate ?? ""); setRepeatEvery(String(b.repeatEvery)); setRepeatUnit(b.repeatUnit);
      setTerms(String(b.paymentTermsDays)); setChannels(b.channels); setRem(b.reminders); setAfterText(b.reminders.afterDays.join(", "));
      setNotes(b.notes); setTc(b.terms); setLoading(false);
    })();
  }, [editId, apiFetch, router]);

  const items = useMemo(() => rows.map((r) => ({ name: r.name.trim(), qty: Number(r.qty), price: Number(r.price) })), [rows]);
  const filledItems = items.filter((i) => i.name || i.price);
  const totals = computeBillTotals(filledItems.filter((i) => i.qty > 0 && i.price >= 0), Number(taxRate) || 0, Number(discount) || 0);
  const every = Math.max(1, Math.trunc(Number(repeatEvery) || 1));
  const count = startDate ? countOccurrences(startDate, endDate || null, every, repeatUnit) : null;
  const firstIdx = startDate ? firstSlotOnOrAfter(startDate, every, repeatUnit, today) : 0;
  const firstRun = startDate ? nextRunFor(startDate, endDate || null, every, repeatUnit, firstIdx) : null;
  const remaining = count === null ? null : Math.max(0, count - firstIdx);

  const pickCustomer = (c: Customer) => {
    setCustomerId(c.id); setCustomerName(c.fullName || `${c.firstName} ${c.lastName}`.trim()); setPhone(c.mobile || ""); setEmail(c.email || "");
  };
  const setRow = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const parsedAfter = afterText.split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 90);

  const problem = (() => {
    if (!customerName) return "Choose the customer to bill.";
    if (filledItems.length === 0) return "Add at least one item.";
    if (filledItems.some((i) => !i.name || !(i.qty > 0) || !(i.price >= 0) || Number.isNaN(i.price))) return "Each item needs a name, quantity and price.";
    if (!(totals.total > 0)) return "The bill total must be more than zero.";
    if (!startDate) return "Choose a start date.";
    if (endDate && endDate < startDate) return "The end date can't be before the start date.";
    if (count !== null && count > MAX_SCHEDULE_INVOICES) return `That makes more than ${MAX_SCHEDULE_INVOICES} invoices. Shorten the period.`;
    if (!firstRun) return "The end date has already passed.";
    if (channels.email && !EMAIL_RE.test(email.trim())) return "Email is selected. Enter the customer's email address.";
    if ((channels.whatsapp || channels.sms) && normalizePhone(phone).length < 11) return "WhatsApp or SMS is selected. Enter the customer's mobile number.";
    return "";
  })();

  const save = async () => {
    setSubmitted(true);
    if (problem) { toast.error(problem); return; }
    setSaving(true);
    const payload = {
      branchId: activeStoreId, customerId: customerId || null, customerName, phone: phone.trim(), email: email.trim(),
      items: filledItems, taxRate: Number(taxRate) || 0, discount: Number(discount) || 0, notes, terms: tc,
      startDate, endDate: endDate || null, repeatEvery: every, repeatUnit, paymentTermsDays: Math.max(0, Math.trunc(Number(terms) || 0)),
      channels, reminders: { ...rem, afterDays: parsedAfter },
    };
    const r = await apiFetch(editId ? `/api/automated-bills/${editId}` : "/api/automated-bills", { method: editId ? "PATCH" : "POST", body: JSON.stringify(payload) });
    setSaving(false);
    if (r.ok && r.json?.ok) {
      toast.success(editId ? "Automated bill updated" : "Automated bill created", { description: firstRun ? `First invoice: ${formatDueDate(firstRun)}.` : undefined });
      router.push("/automated-bills");
    } else toast.error(r.json?.error ?? "Could not save.");
  };

  if (loading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  const bad = (cond: boolean) => submitted && cond;
  return (
    <div className="mx-auto max-w-[1200px] space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <BackPill href="/automated-bills" fallback="/automated-bills" label="Exit" />
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight">{editId ? "Edit Automated Sales Invoice" : "Create Automated Sales Invoice"}</h1>
            <p className="text-[12.5px] text-muted-foreground">Invoices are created and sent automatically on the schedule you set.</p>
          </div>
        </div>
        <Button onClick={save} disabled={saving} className="rounded-full">{saving ? "Saving…" : editId ? "Save changes" : "Save automated bill"}</Button>
      </div>

      <div className="grid items-stretch gap-5 lg:grid-cols-2">
      <FormSectionCard title="Bill to" icon={UserRound} tone="blue" className="z-20 !overflow-visible" bodyClassName="p-5">
        <div className="space-y-4">
          <CustomerPicker value={customerId} customers={customers} onChange={(id) => { if (!id) { setCustomerId(""); setCustomerName(""); setPhone(""); setEmail(""); } }} onCustomerSelected={pickCustomer} placeholder="Search customer by name, phone, or email…" />
          <div className={cn("space-y-4 transition", !customerName && "opacity-60")}>
            <div className="space-y-2"><Label>Customer name</Label>
              <Input disabled={!customerName} className="disabled:cursor-not-allowed disabled:bg-muted/50" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Select a customer above" /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label>Mobile {customerName && (channels.whatsapp || channels.sms) && <span className="text-rose-600">*</span>}</Label>
                <Input disabled={!customerName} className="disabled:cursor-not-allowed disabled:bg-muted/50" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" /></div>
              <div className="space-y-2"><Label>Email {customerName && channels.email && <span className="text-rose-600">*</span>}</Label>
                <Input disabled={!customerName} className="disabled:cursor-not-allowed disabled:bg-muted/50" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="customer@example.com" /></div>
            </div>
          </div>
          {bad(!customerName) && <p className="text-[12px] font-medium text-rose-600">Choose the customer to bill.</p>}
        </div>
      </FormSectionCard>

      <FormSectionCard title="Schedule" icon={CalendarClock} tone="violet" bodyClassName="p-5">
        <div className="flex h-full flex-col gap-4">
          <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2"><Label className={LBL}>Start date</Label>
              <DateTimeField title="Start date" className={FIELD} value={ymdToIso(startDate)} onChange={(iso) => setStartDate(isoToYmd(iso))} placeholder="Pick start date" /></div>
            <div className="min-w-0 space-y-2"><Label className={LBL}>End date <InfoHint>Leave empty to keep billing until you pause or delete it.</InfoHint></Label>
              <div className="relative">
                <DateTimeField title="End date" className={FIELD} value={ymdToIso(endDate)} onChange={(iso) => setEndDate(isoToYmd(iso))} placeholder="Never ends" />
                {endDate && <button type="button" onClick={() => setEndDate("")} className="absolute right-9 top-1/2 -translate-y-1/2 rounded-md px-1.5 text-[11.5px] font-semibold text-[#4361EE] hover:bg-[#EEF1FD]">Clear</button>}
              </div></div>
            <div className="min-w-0 space-y-2"><Label className={LBL}>Repeat every</Label>
              <div className="grid grid-cols-2 gap-3">
                <Input className={FIELD} inputMode="numeric" value={repeatEvery} onChange={(e) => setRepeatEvery(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="1" />
                <Select className={FIELD} value={repeatUnit} onChange={(e) => setRepeatUnit(e.target.value as RepeatUnit)}
                  options={[{ label: every === 1 ? "Day" : "Days", value: "day" }, { label: every === 1 ? "Week" : "Weeks", value: "week" }, { label: every === 1 ? "Month" : "Months", value: "month" }]} />
              </div></div>
            <div className="min-w-0 space-y-2"><Label className={LBL}>Payment terms <InfoHint>Days after the invoice date that payment is due.</InfoHint></Label>
              <div className="relative"><Input className={FIELD} inputMode="numeric" value={terms} onChange={(e) => setTerms(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="7" />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[12px] text-muted-foreground">days</span></div></div>
          </div>
          <div className="mt-auto flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] text-amber-900">
            <Repeat className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              {firstRun ? <>Next invoice will be generated on <b>{formatDueDate(firstRun)}</b>. </> : <>No invoice will be generated. </>}
              {remaining === null ? "It keeps repeating until you stop it." : <><b>{remaining}</b> invoice{remaining === 1 ? "" : "s"} will be created in this period.</>} Invoice numbers are assigned automatically as each one is generated.
            </div>
          </div>
        </div>
      </FormSectionCard>

      </div>

      <FormSectionCard title="Items & amount" icon={ReceiptText} tone="teal" bodyClassName="p-5">
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          {/* Line items */}
          <div className="overflow-hidden rounded-xl border-2 border-[#B3BFF6]/70">
            <div className="hidden grid-cols-[44px_minmax(0,1fr)_96px_140px_132px_44px] items-center gap-3 bg-[#EEF1FD] px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-[#4361EE] md:grid">
              <span className="text-center">No</span><span>Item / service</span><span>Qty</span><span>Price (₹)</span><span className="text-right">Amount</span><span />
            </div>
            <div className="divide-y divide-[#DCE3FC]">
              {rows.map((r, i) => {
                const amt = (Number(r.qty) || 0) * (Number(r.price) || 0);
                return (
                  <div key={r.key} className="grid items-center gap-3 px-3 py-3 md:grid-cols-[44px_minmax(0,1fr)_96px_140px_132px_44px]">
                    <span className="hidden text-center text-[13px] font-semibold text-muted-foreground md:block">{i + 1}</span>
                    <Input className={FIELD} value={r.name} onChange={(e) => setRow(r.key, { name: e.target.value })} placeholder="e.g. Monthly AMC, Hosting, Rent" />
                    <Input className={cn(FIELD, "text-center")} inputMode="decimal" value={r.qty} onChange={(e) => setRow(r.key, { qty: e.target.value.replace(/[^\d.]/g, "") })} placeholder="1" />
                    <Input className={FIELD} inputMode="decimal" value={r.price} onChange={(e) => setRow(r.key, { price: e.target.value.replace(/[^\d.]/g, "") })} placeholder="0" />
                    <div className={cn("flex h-11 items-center justify-end rounded-xl border border-input bg-muted/40 px-3.5 text-[13.5px] font-semibold", amt === 0 && "text-muted-foreground")}>{inrText(amt)}</div>
                    <button type="button" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      className="grid h-11 w-11 place-items-center rounded-xl text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30" aria-label="Remove item"><Trash2 className="h-4 w-4" /></button>
                  </div>
                );
              })}
            </div>
            <button type="button" onClick={() => setRows((r) => [...r, { key: Date.now(), name: "", qty: "1", price: "" }])}
              className="flex h-12 w-full items-center justify-center gap-1.5 border-t-2 border-dashed border-[#B3BFF6] bg-[#F7F9FF] text-[13px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]">
              <Plus className="h-4 w-4" /> Add item
            </button>
          </div>

          {/* Bill summary */}
          <div className="overflow-hidden rounded-xl border-2 border-[#B3BFF6]/70 bg-[#F7F9FF]">
            <p className="border-b border-[#DCE3FC] bg-[#EEF1FD] px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">Bill summary</p>
            <div className="space-y-3 p-4 text-[13px]">
              <div className="flex h-9 items-center justify-between"><span className="text-muted-foreground">Subtotal</span><b className="text-[14px]">{inrText(totals.subtotal)}</b></div>
              <div className="flex h-11 items-center justify-between gap-3"><span className="text-muted-foreground">Discount (₹)</span>
                <Input className="!h-11 w-32 text-right" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0" /></div>
              <div className="flex h-11 items-center justify-between gap-3"><span className="text-muted-foreground">GST (%)</span>
                <Input className="!h-11 w-32 text-right" inputMode="decimal" value={taxRate} onChange={(e) => setTaxRate(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0" /></div>
              <div className="flex h-9 items-center justify-between"><span className="text-muted-foreground">Tax amount</span><b className="text-[14px]">{inrText(totals.tax)}</b></div>
            </div>
            <div className="flex items-center justify-between bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-4 py-3.5 text-white">
              <span className="text-[12px] font-semibold uppercase tracking-wider text-white/85">Total per invoice</span>
              <b className="font-display text-[20px]">{inrText(totals.total)}</b>
            </div>
          </div>
        </div>
      </FormSectionCard>

      <FormSectionCard title="Send automatically" icon={BellRing} tone="emerald">
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            {CHANNEL_UI.map((c) => {
              const on = channels[c.key];
              const off = configured !== null && !configured[c.key];
              return (
                <div key={c.key} className={cn("rounded-xl border-[1.5px] p-3 transition", on ? "border-[#4361EE] bg-[#EEF1FD]/60" : "border-input bg-card")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2"><span className={cn("grid h-8 w-8 place-items-center rounded-lg", c.tone)}><c.icon className="h-4 w-4" /></span>
                      <div><p className="text-[13.5px] font-semibold">{c.label}</p><p className="text-[11.5px] text-muted-foreground">{c.hint}</p></div></div>
                    <SettingsSwitch checked={on} onChange={(v) => setChannels((s) => ({ ...s, [c.key]: v }))} label={`Send by ${c.label}`} />
                  </div>
                  {off && (
                    <Link href="/automated-bills/channels" className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold text-amber-700 hover:underline">
                      <AlertTriangle className="h-3.5 w-3.5" /> Not set up yet. Set up {c.label}
                    </Link>
                  )}
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border-[1.5px] border-input p-3">
            <div className="flex items-center justify-between gap-3">
              <div><p className="text-[13.5px] font-semibold">Payment reminders</p><p className="text-[11.5px] text-muted-foreground">Sent on the same channels while an invoice is unpaid. They stop once it is paid.</p></div>
              <SettingsSwitch checked={rem.enabled} onChange={(v) => setRem((r) => ({ ...r, enabled: v }))} label="Payment reminders" />
            </div>
            {rem.enabled && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5"><Label>Before due date <InfoHint>Days before the due date. 0 turns it off.</InfoHint></Label>
                  <div className="relative"><Input inputMode="numeric" value={String(rem.beforeDays)} onChange={(e) => setRem((r) => ({ ...r, beforeDays: Math.min(30, Number(e.target.value.replace(/\D/g, "")) || 0) }))} /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-muted-foreground">days</span></div></div>
                <div className="space-y-1.5"><Label>On the due date</Label>
                  <div className="flex h-10 items-center"><SettingsSwitch checked={rem.onDue} onChange={(v) => setRem((r) => ({ ...r, onDue: v }))} label="Remind on due date" /></div></div>
                <div className="space-y-1.5"><Label>After due date <InfoHint>Days late, separated by commas. For example 3, 7 sends a reminder 3 and 7 days after the due date.</InfoHint></Label>
                  <Input value={afterText} onChange={(e) => setAfterText(e.target.value.replace(/[^\d, ]/g, ""))} placeholder="3, 7" /></div>
              </div>
            )}
          </div>
        </div>
      </FormSectionCard>

      <FormSectionCard title="Notes & terms" icon={StickyNote} tone="amber">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label className="text-amber-700">Notes</Label><Textarea className="border-amber-300 bg-amber-50/60 focus:border-amber-500" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shown on every invoice" /></div>
          <div className="space-y-1.5"><Label>Terms & conditions</Label><Textarea rows={3} value={tc} onChange={(e) => setTc(e.target.value)} placeholder="Payment terms, late fee, jurisdiction…" /></div>
        </div>
      </FormSectionCard>

      <div className="flex items-center justify-end gap-2">
        {submitted && problem && <p className="mr-auto text-[12.5px] font-medium text-rose-600">{problem}</p>}
        <Button variant="outline" onClick={() => router.push("/automated-bills")} className="rounded-full">Cancel</Button>
        <Button onClick={save} disabled={saving} className="rounded-full">{saving ? "Saving…" : editId ? "Save changes" : "Save automated bill"}</Button>
      </div>
    </div>
  );
}

export default function NewAutomatedBillPage() {
  return <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-muted" />}><Inner /></Suspense>;
}
