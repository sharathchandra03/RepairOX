/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Automated Bills (recurring invoices). Pure, client + server safe.
   Dates are plain "YYYY-MM-DD" strings (no time zone maths in here).
   ────────────────────────────────────────────────────────────────────────── */

export type RepeatUnit = "day" | "week" | "month";
export type ChannelKey = "email" | "whatsapp" | "sms";
export type BillStatus = "active" | "paused" | "completed";

export type BillItem = { name: string; qty: number; price: number };
export type BillChannels = Record<ChannelKey, boolean>;
export type BillReminders = { enabled: boolean; beforeDays: number; onDue: boolean; afterDays: number[] };

export type AutomatedBill = {
  id: string;
  branchId: string | null;
  customerId: string | null;
  customerName: string;
  phone: string;
  email: string;
  items: BillItem[];
  taxRate: number;
  discount: number;
  notes: string;
  terms: string;
  startDate: string;
  endDate: string | null;
  repeatEvery: number;
  repeatUnit: RepeatUnit;
  paymentTermsDays: number;
  nextRunDate: string | null;
  status: BillStatus;
  channels: BillChannels;
  reminders: BillReminders;
  invoicesGenerated: number;
  lastRunAt: string | null;
  lastError: string | null;
  createdAt: string;
  /** Total of one generated invoice. */
  amount: number;
};

export const CHANNELS: { key: ChannelKey; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "sms", label: "SMS" },
];

/** The exact text a company must create as its approved WhatsApp / SMS template. {{1}}..{{6}} = name, invoice no, amount, store, due date, link. */
export const TEMPLATE_BODY = "Hi {{1}}, invoice {{2}} for {{3}} from {{4}} is due on {{5}}. View and pay online: {{6}}";
export const SMS_TEMPLATE_BODY = "Hi ##var1##, invoice ##var2## for ##var3## from ##var4## is due on ##var5##. View and pay online: ##var6##";

export const MAX_SCHEDULE_INVOICES = 1000;
export const DEFAULT_REMINDERS: BillReminders = { enabled: false, beforeDays: 2, onDue: true, afterDays: [3] };

/* ─── Dates ──────────────────────────────────────────────────────────── */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y, m, d];
}
function fmt(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = parts(iso);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return fmt(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
/** Add whole months, keeping the day of month but clamping to the month's last day (31 Jan + 1 mo = 28/29 Feb). */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = parts(iso);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return fmt(ny, nm, Math.min(d, last));
}
export function diffDays(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** The date of invoice number `n` (0 = the first one on the start date). Counted from the start date, so month-end clamping never drifts. */
export function occurrenceDate(start: string, every: number, unit: RepeatUnit, n: number): string {
  if (unit === "month") return addMonths(start, every * n);
  return addDays(start, every * n * (unit === "week" ? 7 : 1));
}

/** How many invoices a schedule creates between start and end (inclusive). With no end date: null (open-ended). */
export function countOccurrences(start: string, end: string | null, every: number, unit: RepeatUnit): number | null {
  if (!end) return null;
  if (end < start) return 0;
  let n = 0;
  while (n < MAX_SCHEDULE_INVOICES + 1 && occurrenceDate(start, every, unit, n) <= end) n += 1;
  return n;
}

/** Next invoice date after `generated` have been made, or null when the schedule has ended. */
export function nextRunFor(start: string, end: string | null, every: number, unit: RepeatUnit, generated: number): string | null {
  const next = occurrenceDate(start, every, unit, generated);
  if (end && next > end) return null;
  return next;
}

/** Index of the first schedule slot that falls on or after `date` (used when resuming or editing, so missed slots are not billed late). */
export function firstSlotOnOrAfter(start: string, every: number, unit: RepeatUnit, date: string): number {
  let n = 0;
  while (n < MAX_SCHEDULE_INVOICES * 4 && occurrenceDate(start, every, unit, n) < date) n += 1;
  return n;
}

/* ─── Money ──────────────────────────────────────────────────────────── */

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
export function computeBillTotals(items: BillItem[], taxRate: number, discount: number) {
  const subtotal = round2(items.reduce((s, it) => s + it.qty * it.price, 0));
  const disc = Math.min(round2(discount), subtotal);
  const taxable = round2(subtotal - disc);
  const tax = round2((taxable * taxRate) / 100);
  return { subtotal, discount: disc, tax, total: round2(taxable + tax) };
}

/* ─── Validation (used by the API; mirrored in the form) ─────────────── */

export type BillInput = {
  customerId: string | null;
  customerName: string;
  phone: string;
  email: string;
  items: BillItem[];
  taxRate: number;
  discount: number;
  notes: string;
  terms: string;
  startDate: string;
  endDate: string | null;
  repeatEvery: number;
  repeatUnit: RepeatUnit;
  paymentTermsDays: number;
  channels: BillChannels;
  reminders: BillReminders;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v));

export function normalizePhone(raw: string, dialCode = "91"): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `${dialCode}${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `${dialCode}${digits.slice(1)}`;
  return digits;
}

export function parseBillInput(body: Record<string, unknown>): { ok: true; value: BillInput } | { ok: false; error: string } {
  const customerName = str(body.customerName, 160);
  if (!customerName) return { ok: false, error: "Choose the customer to bill." };
  const phone = str(body.phone, 30);
  const email = str(body.email, 200);
  if (email && !EMAIL_RE.test(email)) return { ok: false, error: "The customer's email address is not valid." };

  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items: BillItem[] = [];
  for (const r of rawItems.slice(0, 100)) {
    const it = (r ?? {}) as Record<string, unknown>;
    const name = str(it.name, 200);
    const qty = num(it.qty);
    const price = num(it.price);
    if (!name) return { ok: false, error: "Every item needs a name." };
    if (!(qty > 0) || qty > 100000) return { ok: false, error: `Enter a quantity for “${name}”.` };
    if (!(price >= 0) || price > 1e9) return { ok: false, error: `Enter a valid price for “${name}”.` };
    items.push({ name, qty, price });
  }
  if (items.length === 0) return { ok: false, error: "Add at least one item." };

  const taxRate = num(body.taxRate ?? 0);
  if (!(taxRate >= 0 && taxRate <= 100)) return { ok: false, error: "Tax must be between 0 and 100%." };
  const discount = num(body.discount ?? 0);
  if (!(discount >= 0)) return { ok: false, error: "Discount can't be negative." };
  if (!(computeBillTotals(items, taxRate, discount).total > 0)) return { ok: false, error: "The bill total must be more than zero." };

  if (!isIsoDate(body.startDate)) return { ok: false, error: "Choose a start date." };
  const startDate = body.startDate;
  const endDate = body.endDate ? (isIsoDate(body.endDate) ? body.endDate : "") : null;
  if (endDate === "") return { ok: false, error: "The end date is not valid." };
  if (endDate && endDate < startDate) return { ok: false, error: "The end date can't be before the start date." };

  const repeatEvery = Math.trunc(num(body.repeatEvery));
  if (!(repeatEvery >= 1 && repeatEvery <= 365)) return { ok: false, error: "Repeat every must be between 1 and 365." };
  const repeatUnit = body.repeatUnit;
  if (repeatUnit !== "day" && repeatUnit !== "week" && repeatUnit !== "month") return { ok: false, error: "Choose days, weeks or months." };
  const count = countOccurrences(startDate, endDate, repeatEvery, repeatUnit);
  if (count !== null && count > MAX_SCHEDULE_INVOICES) return { ok: false, error: `That schedule makes more than ${MAX_SCHEDULE_INVOICES} invoices. Shorten the period.` };
  if (count === 0) return { ok: false, error: "The schedule would not create any invoice." };

  const paymentTermsDays = Math.trunc(num(body.paymentTermsDays ?? 0));
  if (!(paymentTermsDays >= 0 && paymentTermsDays <= 365)) return { ok: false, error: "Payment terms must be 0 to 365 days." };

  const ch = (body.channels ?? {}) as Record<string, unknown>;
  const channels: BillChannels = { email: ch.email === true, whatsapp: ch.whatsapp === true, sms: ch.sms === true };
  if (channels.email && !email) return { ok: false, error: "Email is selected, but this customer has no email address." };
  if ((channels.whatsapp || channels.sms) && !normalizePhone(phone)) return { ok: false, error: "WhatsApp or SMS is selected, but this customer has no phone number." };

  const rm = (body.reminders ?? {}) as Record<string, unknown>;
  const after = Array.isArray(rm.afterDays) ? rm.afterDays.map(num).filter((n) => Number.isInteger(n) && n >= 1 && n <= 90) : [];
  const beforeDays = Math.trunc(num(rm.beforeDays ?? 0));
  const reminders: BillReminders = {
    enabled: rm.enabled === true,
    beforeDays: beforeDays >= 0 && beforeDays <= 30 ? beforeDays : 0,
    onDue: rm.onDue !== false,
    afterDays: Array.from(new Set(after)).sort((a, b) => a - b).slice(0, 5),
  };

  return {
    ok: true,
    value: {
      customerId: str(body.customerId, 80) || null, customerName, phone, email, items, taxRate, discount,
      notes: str(body.notes, 2000), terms: str(body.terms, 4000), startDate, endDate, repeatEvery, repeatUnit,
      paymentTermsDays, channels, reminders,
    },
  };
}

/* ─── Message text ───────────────────────────────────────────────────── */

export type MessageVars = { name: string; number: string; amount: string; link: string; store: string; due: string };

export function inrText(n: number): string {
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function invoiceMessage(v: MessageVars): string {
  return `Hi ${v.name}, your invoice ${v.number} for ${v.amount} from ${v.store} is ready. Due by ${v.due}. View and pay: ${v.link}`;
}
export function reminderMessage(kind: string, v: MessageVars): string {
  if (kind === "reminder_before") return `Hi ${v.name}, a reminder from ${v.store}: invoice ${v.number} for ${v.amount} is due on ${v.due}. View: ${v.link}`;
  if (kind === "reminder_due") return `Hi ${v.name}, invoice ${v.number} for ${v.amount} from ${v.store} is due today. View: ${v.link}`;
  return `Hi ${v.name}, invoice ${v.number} for ${v.amount} from ${v.store} was due on ${v.due} and is still unpaid. Please pay: ${v.link}`;
}

export function formatDueDate(iso: string): string {
  const [y, m, d] = parts(iso);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${d} ${mon} ${y}`;
}
