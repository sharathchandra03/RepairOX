import "server-only";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Automated Bills engine (server only).
   Used by the daily cron route and by "Run now". For each active schedule that is
   due it: claims the slot, creates the invoice, then sends it on the channels the
   company chose (Email / WhatsApp / SMS), and finally sends payment reminders for
   unpaid invoices. Every send is logged and never repeated (dedupe_key).
   ────────────────────────────────────────────────────────────────────────── */
import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addDays, computeBillTotals, diffDays, formatDueDate, inrText, nextRunFor, normalizePhone, round2,
  type AutomatedBill, type BillChannels, type BillItem, type BillReminders, type ChannelKey,
} from "@/lib/automated-bills";
import { companyAccessState } from "@/lib/tenancy-server";
import { getOrCreateShareLink } from "@/lib/document-share-server";
import { escapeHtml } from "@/lib/mailer";
import {
  loadChannels, sendEmailWith, sendSmsWith, sendWhatsAppWith, CHANNEL_LABEL,
  type OrgChannels, type SendResult, type TemplateVars,
} from "@/lib/messaging/providers";

const MAX_BILLS_PER_RUN = 100;
const MAX_CATCH_UP = 5;

export function rowToBill(r: Record<string, any>): AutomatedBill {
  const items = (Array.isArray(r.items) ? r.items : []) as BillItem[];
  const totals = computeBillTotals(items, Number(r.tax_rate ?? 0), Number(r.discount ?? 0));
  return {
    id: r.id, branchId: r.branch_id ?? null, customerId: r.customer_id ?? null, customerName: r.customer_name ?? "",
    phone: r.phone ?? "", email: r.email ?? "", items, taxRate: Number(r.tax_rate ?? 0), discount: Number(r.discount ?? 0),
    notes: r.notes ?? "", terms: r.terms ?? "", startDate: r.start_date, endDate: r.end_date ?? null,
    repeatEvery: r.repeat_every, repeatUnit: r.repeat_unit, paymentTermsDays: r.payment_terms_days,
    nextRunDate: r.next_run_date ?? null, status: r.status, channels: r.channels as BillChannels, reminders: r.reminders as BillReminders,
    invoicesGenerated: r.invoices_generated ?? 0, lastRunAt: r.last_run_at ?? null, lastError: r.last_error ?? null,
    createdAt: r.created_at, amount: totals.total,
  };
}

/** Today's date (YYYY-MM-DD) in a time zone; falls back to India time. */
export function todayIn(tz?: string | null, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }
}

/* ─── Invoice numbering (same series rules as the app's invoice screen) ── */

async function nextInvoiceId(admin: SupabaseClient, orgId: string, branchId: string | null, taken: Set<string>): Promise<string> {
  const { data: s } = await admin.from("organization_settings").select("invoice_numbering").eq("organization_id", orgId).maybeSingle();
  let raw: any = s?.invoice_numbering;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = null; } }
  const series = raw?.retail ?? {};
  const prefix = (typeof series.prefix === "string" && series.prefix.trim()) || "INV";
  const digits = Number(series.digits) > 0 ? Number(series.digits) : 3;
  const start = Number(series.startNumber) > 0 ? Number(series.startNumber) : 1;
  let storeSep = "";
  if (branchId) {
    const { data: b } = await admin.from("branch_settings").select("invoice_prefix").eq("branch_id", branchId).maybeSingle();
    const p = String(b?.invoice_prefix ?? "").trim().toUpperCase().replace(/-+$/, "");
    if (p) storeSep = `${p}-`;
  }
  const head = `${storeSep}${prefix}`;
  if (taken.size === 0) {
    for (let from = 0; ; from += 1000) {
      let q = admin.from("invoices").select("id").eq("organization_id", orgId).eq("invoice_type", "retail").like("id", `${head}%`);
      if (branchId) q = q.eq("branch_id", branchId);
      const { data } = await q.range(from, from + 999);
      for (const r of data ?? []) taken.add(String(r.id));
      if (!data || data.length < 1000) break;
    }
  }
  let max = 0;
  for (const id of taken) {
    if (!id.startsWith(head)) continue;
    const rest = id.slice(head.length);
    if (/^\d+$/.test(rest)) max = Math.max(max, parseInt(rest, 10));
  }
  let n = max === 0 ? start : max + 1;
  for (let i = 0; i < 100000; i += 1, n += 1) {
    const id = `${head}${String(n).padStart(digits, "0")}`;
    if (!taken.has(id)) return id;
  }
  throw new Error("Could not find a free invoice number.");
}

/* ─── Messages ─────────────────────────────────────────────────────────── */

type OrgInfo = { id: string; storeName: string; phone: string; email: string; timezone: string; channels: OrgChannels };

function emailParts(kind: string, v: TemplateVars, org: OrgInfo) {
  const isReminder = kind !== "invoice";
  const subject = isReminder ? `Reminder: invoice ${v.number} from ${v.store}` : `Invoice ${v.number} from ${v.store}`;
  const lead = isReminder
    ? (kind === "reminder_before" ? `This is a friendly reminder that invoice ${v.number} (${v.amount}) is due on ${v.due}.`
      : kind === "reminder_due" ? `Invoice ${v.number} (${v.amount}) is due today.`
      : `Invoice ${v.number} (${v.amount}) was due on ${v.due} and is still unpaid.`)
    : `Your invoice ${v.number} for ${v.amount} is ready. It is due on ${v.due}.`;
  const text = `Hi ${v.name},\n\n${lead}\n\nView and pay online: ${v.link}\n\n${v.store}${org.phone ? ` · ${org.phone}` : ""}`;
  const html = `<!doctype html><html><body style="margin:0;background:#F3F5FB;font-family:Arial,Helvetica,sans-serif;color:#1F2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;overflow:hidden">
<tr><td style="background:#3450D8;padding:20px 24px;color:#fff"><div style="font-size:18px;font-weight:700">${escapeHtml(v.store)}</div>
<div style="font-size:13px;opacity:.85;margin-top:2px">Invoice ${escapeHtml(v.number)}</div></td></tr>
<tr><td style="padding:24px"><p style="margin:0 0 10px;font-size:15px">Hi ${escapeHtml(v.name)},</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(lead)}</p>
<p style="margin:0 0 4px;font-size:22px;font-weight:700">${escapeHtml(v.amount)}</p>
<p style="margin:0 0 20px;font-size:13px;color:#6B7280">Due ${escapeHtml(v.due)}</p>
<p style="margin:22px 0;text-align:center"><a href="${escapeHtml(v.link)}" style="display:inline-block;background:#4361EE;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 26px;border-radius:12px">View invoice</a></p>
<p style="margin:0;font-size:12px;color:#9CA3AF;text-align:center;word-break:break-all">${escapeHtml(v.link)}</p></td></tr>
<tr><td style="border-top:1px solid #E5E7EB;padding:14px 24px;font-size:12px;color:#6B7280">${escapeHtml(v.store)}${org.phone ? ` · ${escapeHtml(org.phone)}` : ""}${org.email ? ` · ${escapeHtml(org.email)}` : ""}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

async function logMessage(admin: SupabaseClient, row: Record<string, unknown>) {
  const { error } = await admin.from("automated_bill_messages").insert(row);
  if (error) console.error("[automated-bills] log failed:", error.message);
}

/** Send one invoice/reminder on every channel the bill uses. Never throws. */
async function dispatch(
  admin: SupabaseClient, org: OrgInfo, bill: AutomatedBill, invoiceId: string, kind: string, vars: TemplateVars,
): Promise<{ sent: number; failed: number }> {
  let sent = 0, failed = 0;
  const base = { organization_id: org.id, bill_id: bill.id, invoice_id: invoiceId, kind };
  for (const ch of ["email", "whatsapp", "sms"] as ChannelKey[]) {
    if (!bill.channels[ch]) continue;
    const dedupe = `${invoiceId}:${kind}:${ch}`;
    const done = await admin.from("automated_bill_messages").select("id").eq("organization_id", org.id).eq("dedupe_key", dedupe).eq("status", "sent").maybeSingle();
    if (done.data) continue;
    const to = ch === "email" ? bill.email : normalizePhone(bill.phone);
    let res: SendResult;
    if (!to) res = { ok: false, error: `The customer has no ${ch === "email" ? "email address" : "phone number"}.` };
    else if (ch === "email") {
      res = org.channels.email ? await sendEmailWith(org.channels.email, { to, fromName: org.storeName, replyTo: org.email || undefined, ...emailParts(kind, vars, org) })
        : { ok: false, error: "Email is not set up. Add it in Automated Bills → Channels." };
    } else if (ch === "whatsapp") {
      res = org.channels.whatsapp ? await sendWhatsAppWith(org.channels.whatsapp, to, vars) : { ok: false, error: "WhatsApp is not set up. Add it in Automated Bills → Channels." };
    } else {
      res = org.channels.sms ? await sendSmsWith(org.channels.sms, to, vars) : { ok: false, error: "SMS is not set up. Add it in Automated Bills → Channels." };
    }
    if (res.ok) { sent += 1; await logMessage(admin, { ...base, channel: ch, to_address: to, status: "sent", dedupe_key: dedupe }); }
    else { failed += 1; await logMessage(admin, { ...base, channel: ch, to_address: to || null, status: "failed", error: res.error }); }
  }
  return { sent, failed };
}

async function varsFor(admin: SupabaseClient, org: OrgInfo, bill: AutomatedBill, inv: Record<string, any>, due: string, origin: string): Promise<TemplateVars | { error: string }> {
  const link = await getOrCreateShareLink(admin, "invoice", inv, "a4", bill.id);
  if ("error" in link) return { error: link.error };
  return { name: bill.customerName, number: inv.id, amount: inrText(Number(inv.total)), store: org.storeName, due: formatDueDate(due), link: `${origin}/d/${link.token}` };
}

/* ─── Org context ──────────────────────────────────────────────────────── */

async function loadOrg(admin: SupabaseClient, orgId: string): Promise<OrgInfo> {
  const [{ data: s }, channels] = await Promise.all([
    admin.from("organization_settings").select("store_name, phone, mobile, email, timezone").eq("organization_id", orgId).maybeSingle(),
    loadChannels(admin, orgId),
  ]);
  return {
    id: orgId, storeName: (s?.store_name as string) || "Our store", phone: (s?.phone as string) || (s?.mobile as string) || "",
    email: (s?.email as string) || "", timezone: (s?.timezone as string) || "Asia/Kolkata", channels,
  };
}

/* ─── Generate one invoice for a schedule ─────────────────────────────── */

async function buildInvoice(admin: SupabaseClient, bill: AutomatedBill, orgId: string, runDate: string, taken: Set<string>, createdBy: string | null) {
  const t = computeBillTotals(bill.items, bill.taxRate, bill.discount);
  const lines = bill.items.map((it) => ({
    id: randomUUID(), name: it.name, qty: it.qty, price: it.price, discount: 0, total: round2(it.qty * it.price), kind: "service",
  }));
  const due = addDays(runDate, bill.paymentTermsDays);
  const half = round2(t.tax / 2);
  const base = {
    organization_id: orgId, branch_id: bill.branchId, reference: null, invoice_type: "retail", customer: bill.customerName,
    customer_id: bill.customerId, phone: bill.phone || null, email: bill.email || null, status: "sent",
    due_date: `${due}T00:00:00Z`, paid_amount: 0, subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total,
    notes: bill.notes || null, terms: bill.terms || null, items: lines, created_by: createdBy,
    devices: {
      records: [], repairStatus: null, paymentMode: null, serviceCategory: "service",
      gstRate: bill.taxRate || null, sgstRate: bill.taxRate ? bill.taxRate / 2 : null, cgstRate: bill.taxRate ? bill.taxRate / 2 : null,
      sgst: bill.taxRate ? half : null, cgst: bill.taxRate ? round2(t.tax - half) : null,
      documentType: null, automatedBillId: bill.id,
    },
  };
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const id = await nextInvoiceId(admin, orgId, bill.branchId, taken);
    let res = await admin.from("invoices").insert({ ...base, id }).select("*").single();
    if (res.error && bill.customerId && /foreign key|violates/i.test(res.error.message)) {
      res = await admin.from("invoices").insert({ ...base, id, customer_id: null }).select("*").single();
    }
    if (!res.error && res.data) { taken.add(id); return { inv: res.data as Record<string, any>, due }; }
    if (res.error?.code === "23505") { taken.add(id); continue; }
    throw new Error(res.error?.message ?? "Invoice could not be created.");
  }
  throw new Error("Could not find a free invoice number.");
}

/* ─── Run ──────────────────────────────────────────────────────────────── */

export type RunSummary = { invoices: number; messagesSent: number; messagesFailed: number; reminders: number; errors: string[] };

async function runOneBill(admin: SupabaseClient, org: OrgInfo, row: Record<string, any>, today: string, origin: string, sum: RunSummary, taken: Set<string>, maxSlots = MAX_CATCH_UP) {
  let bill = rowToBill(row);
  let idx: number = row.occurrence_index ?? 0;
  for (let n = 0; n < maxSlots; n += 1) {
    const runDate = nextRunFor(bill.startDate, bill.endDate, bill.repeatEvery, bill.repeatUnit, idx);
    if (!runDate) {
      await admin.from("automated_bills").update({ status: "completed", next_run_date: null, updated_at: new Date().toISOString() }).eq("id", bill.id).eq("organization_id", org.id);
      return;
    }
    if (runDate > today) return;
    // Claim this slot. If another run already took it, stop.
    const nextDate = nextRunFor(bill.startDate, bill.endDate, bill.repeatEvery, bill.repeatUnit, idx + 1);
    const claim = await admin.from("automated_bills").update({
      occurrence_index: idx + 1, invoices_generated: bill.invoicesGenerated + 1, next_run_date: nextDate,
      status: nextDate ? "active" : "completed", last_run_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString(),
    }).eq("id", bill.id).eq("organization_id", org.id).eq("occurrence_index", idx).eq("status", "active").select("id");
    if (claim.error || !claim.data?.length) return;
    const undo = () => admin.from("automated_bills").update({ occurrence_index: idx, invoices_generated: bill.invoicesGenerated, next_run_date: runDate, status: "active" }).eq("id", bill.id).eq("organization_id", org.id);
    try {
      const { inv, due } = await buildInvoice(admin, bill, org.id, today, taken, (row.created_by as string | null) ?? null);
      await admin.from("automated_bill_invoices").insert({ organization_id: org.id, bill_id: bill.id, invoice_id: inv.id, due_date: due });
      sum.invoices += 1;
      const v = await varsFor(admin, org, bill, inv, due, origin);
      if ("error" in v) sum.errors.push(`${bill.customerName}: ${v.error}`);
      else {
        const r = await dispatch(admin, org, bill, inv.id, "invoice", v);
        sum.messagesSent += r.sent; sum.messagesFailed += r.failed;
      }
    } catch (e: any) {
      await undo();
      const msg = String(e?.message ?? e).slice(0, 300);
      await admin.from("automated_bills").update({ last_error: msg }).eq("id", bill.id).eq("organization_id", org.id);
      sum.errors.push(`${bill.customerName}: ${msg}`);
      return;
    }
    idx += 1;
    bill = { ...bill, invoicesGenerated: bill.invoicesGenerated + 1 };
  }
}

async function runReminders(admin: SupabaseClient, org: OrgInfo, today: string, origin: string, sum: RunSummary, onlyBill?: string) {
  let q = admin.from("automated_bill_invoices").select("bill_id, invoice_id, due_date")
    .eq("organization_id", org.id).gte("due_date", addDays(today, -95)).lte("due_date", addDays(today, 31));
  if (onlyBill) q = q.eq("bill_id", onlyBill);
  const { data: links } = await q.limit(2000);
  if (!links?.length) return;
  const billIds = Array.from(new Set(links.map((l) => l.bill_id as string)));
  const { data: billRows } = await admin.from("automated_bills").select("*").eq("organization_id", org.id).in("id", billIds).is("deleted_at", null);
  const bills = new Map((billRows ?? []).map((b) => [b.id as string, rowToBill(b)]));
  for (const l of links) {
    const bill = bills.get(l.bill_id as string);
    if (!bill || !bill.reminders.enabled || !(bill.channels.email || bill.channels.whatsapp || bill.channels.sms)) continue;
    const due = l.due_date as string;
    const daysToDue = diffDays(today, due); // >0 before due, 0 due today, <0 overdue
    const rm = bill.reminders;
    let kind: string | null = null;
    if (daysToDue > 0 && rm.beforeDays > 0 && daysToDue <= rm.beforeDays) kind = "reminder_before";
    else if (daysToDue === 0 && rm.onDue) kind = "reminder_due";
    else if (daysToDue < 0) {
      const over = -daysToDue;
      const level = [...rm.afterDays].filter((d) => d <= over).pop();
      if (level && over <= level + 2) kind = `reminder_after_${level}`;
    }
    if (!kind) continue;
    const { data: inv } = await admin.from("invoices").select("*").eq("organization_id", org.id).eq("id", l.invoice_id).is("deleted_at", null).maybeSingle();
    if (!inv || inv.status === "paid" || inv.status === "cancelled" || Number(inv.paid_amount ?? 0) >= Number(inv.total ?? 0)) continue;
    const v = await varsFor(admin, org, bill, { ...inv, total: Math.max(0, Number(inv.total) - Number(inv.paid_amount ?? 0)) }, due, origin);
    if ("error" in v) { sum.errors.push(v.error); continue; }
    const r = await dispatch(admin, org, bill, inv.id, kind, v);
    if (r.sent) sum.reminders += 1;
    sum.messagesSent += r.sent; sum.messagesFailed += r.failed;
  }
}

/** Run everything that is due. `orgId`/`billId` narrow it (Run now). */
export async function runAutomatedBills(admin: SupabaseClient, opts: { origin: string; orgId?: string; billId?: string; force?: boolean }): Promise<RunSummary> {
  const sum: RunSummary = { invoices: 0, messagesSent: 0, messagesFailed: 0, reminders: 0, errors: [] };
  // Fetch generously (UTC today + 1 day); each company's own "today" is applied below.
  const horizon = addDays(todayIn("UTC"), 1);
  let q = admin.from("automated_bills").select("*").eq("status", "active").is("deleted_at", null).order("next_run_date").limit(MAX_BILLS_PER_RUN);
  if (!(opts.force && opts.billId)) q = q.lte("next_run_date", horizon);
  if (opts.orgId) q = q.eq("organization_id", opts.orgId);
  if (opts.billId) q = q.eq("id", opts.billId);
  const { data: due, error } = await q;
  if (error) { sum.errors.push(error.message); return sum; }

  const orgs = new Map<string, OrgInfo>();
  const takenByOrg = new Map<string, Set<string>>();
  const getOrg = async (id: string) => { let o = orgs.get(id); if (!o) { o = await loadOrg(admin, id); orgs.set(id, o); } return o; };
  // A company whose trial ended or that is suspended gets no automatic sends.
  const guardOrg = async (id: string) => (await companyAccessState(admin, id)) === "ok";

  for (const row of due ?? []) {
    const orgId = row.organization_id as string;
    try {
      if (!opts.orgId && !(await guardOrg(orgId))) continue;
      const org = await getOrg(orgId);
      let taken = takenByOrg.get(orgId);
      if (!taken) { taken = new Set(); takenByOrg.set(orgId, taken); }
      const today = todayIn(org.timezone);
      // "Generate now" bills the next slot today, even if its date is still ahead.
      if (opts.force) await runOneBill(admin, org, row, today > (row.next_run_date ?? today) ? today : (row.next_run_date ?? today), opts.origin, sum, taken, 1);
      else await runOneBill(admin, org, row, today, opts.origin, sum, taken);
    } catch (e: any) {
      sum.errors.push(String(e?.message ?? e).slice(0, 200));
    }
  }

  // Reminders for every company that has a reminder-enabled schedule.
  let rq = admin.from("automated_bills").select("organization_id").is("deleted_at", null).neq("status", "paused").filter("reminders->>enabled", "eq", "true");
  if (opts.orgId) rq = rq.eq("organization_id", opts.orgId);
  if (opts.billId) rq = rq.eq("id", opts.billId);
  const { data: remOrgs } = await rq.limit(5000);
  for (const orgId of Array.from(new Set((remOrgs ?? []).map((r) => r.organization_id as string)))) {
    try {
      if (!opts.orgId && !(await guardOrg(orgId))) continue;
      const org = await getOrg(orgId);
      await runReminders(admin, org, todayIn(org.timezone), opts.origin, sum, opts.billId);
    } catch (e: any) {
      sum.errors.push(String(e?.message ?? e).slice(0, 200));
    }
  }
  return sum;
}

export { CHANNEL_LABEL };
