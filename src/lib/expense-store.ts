"use client";

/**
 * RepairOX — Expense Management Store (Supabase-first).
 *
 * When Supabase is configured, expenses and categories are loaded from DB on
 * hydration, mutations write to DB first, and realtime keeps state in sync.
 * Falls back to localStorage when Supabase is not configured.
 */

import { useSyncExternalStore } from "react";
import { supabase, isSupabaseConfigured } from "./supabase";
import type { ExpenseLine } from "./expense-calc";

/* ─── Types ──────────────────────────────────────────────────────── */

export type PaymentMode = "cash" | "upi" | "bank_transfer" | "card" | "cheque" | "wallet" | "other";

export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  cash: "Cash", upi: "UPI", bank_transfer: "Bank Transfer",
  card: "Card", cheque: "Cheque", wallet: "Wallet", other: "Other",
};

export const PAYMENT_MODE_OPTIONS: { label: string; value: string }[] =
  Object.entries(PAYMENT_MODE_LABELS).map(([value, label]) => ({ value, label }));

type ExpenseStatus = "active" | "cancelled";

export interface ExpenseCategory {
  id: string;
  label: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  expenseId: string;
  category: string;
  amount: number;
  paymentMode: PaymentMode;
  description: string;
  vendor: string;
  employee: string;
  attachment: string | null;
  date: string;
  time: string;
  internalNotes: string;
  status: ExpenseStatus;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  ledgerEntryId?: string;
  /** Line items from the Create Expense form. `amount` is their grand total (incl. GST). */
  items: ExpenseLine[];
  /** "Expense With GST" switch. */
  gstEnabled: boolean;
  /** GST part of `amount`. */
  taxAmount: number;
  /** The supplier's own bill number. */
  originalInvoiceNo: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type NewExpense =
  Omit<Expense, "id" | "expenseId" | "status" | "createdAt" | "updatedAt" | "ledgerEntryId" | "cancellationReason" | "cancelledAt" | "cancelledBy" | "items" | "gstEnabled" | "taxAmount" | "originalInvoiceNo">
  & Partial<Pick<Expense, "items" | "gstEnabled" | "taxAmount" | "originalInvoiceNo">>
  /** A number the user typed / the form suggested. Omitted = generated. */
  & { expenseId?: string };

/** Master list entry offered by "Add Expense Items". */
export interface ExpenseItem {
  id: string;
  name: string;
  defaultRate: number;
  gstRate: number;
  category: string;
  active: boolean;
}

/** Quick Expense Settings (one row per company). */
export interface ExpenseSettings {
  prefixEnabled: boolean;
  prefix: string;
  nextNumber: number;
  gstDefault: boolean;
}

/* ─── Row <-> App Model ──────────────────────────────────────────── */

function rowToExpense(r: any): Expense {
  return {
    id: r.id,
    expenseId: r.expense_id ?? r.id,
    category: r.category ?? "",
    amount: Number(r.amount ?? 0),
    paymentMode: r.payment_mode ?? "cash",
    description: r.description ?? "",
    vendor: r.vendor ?? "",
    employee: r.employee ?? "",
    attachment: r.attachment ?? null,
    date: r.expense_date ?? "",
    time: r.time_label ?? "",
    internalNotes: r.internal_notes ?? "",
    status: r.status ?? "active",
    cancellationReason: r.cancellation_reason ?? undefined,
    cancelledAt: r.cancelled_at ?? undefined,
    cancelledBy: r.cancelled_by ?? undefined,
    ledgerEntryId: r.ledger_entry_id ?? undefined,
    items: Array.isArray(r.items) ? r.items : [],
    gstEnabled: !!r.gst_enabled,
    taxAmount: Number(r.tax_amount ?? 0),
    originalInvoiceNo: r.original_invoice_no ?? "",
    createdBy: r.created_by ?? "",
    createdAt: r.created_at ?? new Date().toISOString(),
    updatedAt: r.updated_at ?? new Date().toISOString(),
  };
}

/** Columns added by migration 0169. Stripped when the database has not been migrated yet. */
const NEW_COLUMNS = ["items", "gst_enabled", "tax_amount", "original_invoice_no"] as const;
function withoutNewColumns(row: Record<string, unknown>): Record<string, unknown> {
  const out = { ...row };
  for (const k of NEW_COLUMNS) delete out[k];
  return out;
}
const isMissingColumn = (msg?: string) => !!msg && /column|schema cache/i.test(msg) && /items|gst_enabled|tax_amount|original_invoice_no/i.test(msg);

function expenseToRow(e: Expense | NewExpense & { id: string; expenseId: string; status: string }): Record<string, unknown> {
  return {
    items: e.items ?? [],
    gst_enabled: !!e.gstEnabled,
    tax_amount: e.taxAmount ?? 0,
    original_invoice_no: e.originalInvoiceNo || null,
    id: (e as any).id,
    expense_id: (e as any).expenseId ?? null,
    category: e.category || null,
    amount: e.amount,
    payment_mode: e.paymentMode || null,
    description: e.description || null,
    vendor: e.vendor || null,
    employee: e.employee || null,
    attachment: e.attachment || null,
    expense_date: e.date || null,
    time_label: e.time || null,
    internal_notes: e.internalNotes || null,
    status: (e as any).status ?? "active",
  };
}

function rowToCategory(r: any): ExpenseCategory {
  return { id: r.id, label: r.label ?? "", createdAt: r.created_at ?? new Date().toISOString() };
}

function rowToItem(r: any): ExpenseItem {
  return { id: r.id, name: r.name ?? "", defaultRate: Number(r.default_rate ?? 0), gstRate: Number(r.gst_rate ?? 0), category: r.category ?? "", active: r.active !== false };
}
function rowToSettings(r: any): ExpenseSettings {
  return { prefixEnabled: !!r.prefix_enabled, prefix: r.prefix || "EXP", nextNumber: Number(r.next_number ?? 1) || 1, gstDefault: !!r.gst_default };
}

/* ─── Constants ──────────────────────────────────────────────────── */

const EXPENSES_KEY = "repairox-expenses";
const CATEGORIES_KEY = "repairox-expense-categories";
const ITEMS_KEY = "repairox-expense-items";
const SETTINGS_KEY = "repairox-expense-settings";
const DEFAULT_SETTINGS: ExpenseSettings = { prefixEnabled: false, prefix: "EXP", nextNumber: 1, gstDefault: false };

const DEFAULT_CATEGORIES: ExpenseCategory[] = [
  { id: "cat-rent", label: "Rent", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-salary", label: "Salary & Wages", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-utilities", label: "Utilities", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-courier", label: "Courier & Shipping", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-fuel", label: "Fuel & Travel", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-office-supplies", label: "Office Supplies", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-marketing", label: "Marketing & Ads", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-repairs", label: "Repairs & Maintenance", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-food", label: "Food & Refreshments", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-subscriptions", label: "Subscriptions & Software", createdAt: "2026-01-01T00:00:00Z" },
  { id: "cat-misc", label: "Miscellaneous", createdAt: "2026-01-01T00:00:00Z" },
];

/* ─── Expense ID Generation ──────────────────────────────────────── */

function formatExpenseId(date: string, sequence: number): string {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `EXP-${y}${m}${day}-${String(sequence).padStart(3, "0")}`;
}

function getNextSequence(expenses: Expense[], date: string): number {
  const d = new Date(date);
  const prefix = `EXP-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-`;
  const existing = expenses
    .filter((e) => e.expenseId.startsWith(prefix))
    .map((e) => parseInt(e.expenseId.slice(-3), 10))
    .filter((n) => !isNaN(n));
  return existing.length > 0 ? Math.max(...existing) + 1 : 1;
}

/* ─── Local Persistence (fallback) ───────────────────────────────── */

function loadExpensesLocal(): Expense[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(EXPENSES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveExpensesLocal(data: Expense[]) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(EXPENSES_KEY, JSON.stringify(data)); } catch { /* noop */ }
}

function loadLocal<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
function saveLocal(key: string, data: unknown) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* noop */ }
}
function loadCategoriesLocal(): ExpenseCategory[] {
  if (typeof window === "undefined") return DEFAULT_CATEGORIES;
  try {
    const raw = localStorage.getItem(CATEGORIES_KEY);
    return raw ? JSON.parse(raw) : DEFAULT_CATEGORIES;
  } catch { return DEFAULT_CATEGORIES; }
}

function saveCategoriesLocal(data: ExpenseCategory[]) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(CATEGORIES_KEY, JSON.stringify(data)); } catch { /* noop */ }
}

/* ─── Store (module singleton) ───────────────────────────────────── */

let expenses: Expense[] = [];
let categories: ExpenseCategory[] = [];
let expenseItems: ExpenseItem[] = [];
let settings: ExpenseSettings = DEFAULT_SETTINGS;
let hydrated = false;
/** True while the shown categories are the built-in defaults and the org has no
 *  category rows of its own yet. Defaults are NOT stored in the DB (the table's
 *  text primary key is global, so fixed ids would collide across companies); they
 *  are copied in with unique ids the first time an admin edits the list. */
let virtualDefaults = false;
let mode: "db" | "local" = isSupabaseConfigured ? "db" : "local";
const listeners = new Set<() => void>();

function emit() { for (const l of listeners) l(); }

async function hydrateFromDb() {
  if (!supabase) return;
  const [{ data: expRows }, { data: catRows }, { data: itemRows }, { data: setRows }] = await Promise.all([
    supabase.from("expenses").select("*").is("deleted_at", null).order("created_at", { ascending: false }),
    supabase.from("expense_categories").select("*").order("created_at", { ascending: true }),
    supabase.from("expense_items").select("*").order("name", { ascending: true }),
    supabase.from("expense_settings").select("*").limit(1),
  ]);
  expenseItems = (itemRows ?? []).map(rowToItem);
  settings = setRows && setRows[0] ? rowToSettings(setRows[0]) : DEFAULT_SETTINGS;
  expenses = (expRows ?? []).map(rowToExpense);
  virtualDefaults = !(catRows && catRows.length > 0);
  categories = virtualDefaults ? DEFAULT_CATEGORIES : catRows!.map(rowToCategory);
  emit();
}

function ensureHydrated() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  if (isSupabaseConfigured && supabase) {
    mode = "db";
    hydrateFromDb();
    // Realtime subscription for expenses.
    const channel = supabase.channel("expenses-realtime")
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "expenses" }, (payload: any) => {
        const row = payload.new ?? payload.old;
        if (!row) return;
        const isDelete = payload.eventType === "DELETE" || row.deleted_at != null;
        if (isDelete) { expenses = expenses.filter((e) => e.id !== row.id); }
        else {
          const exp = rowToExpense(row);
          const idx = expenses.findIndex((e) => e.id === exp.id);
          if (idx === -1) expenses = [exp, ...expenses];
          else { const next = [...expenses]; next[idx] = exp; expenses = next; }
        }
        emit();
      })
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "expense_categories" }, (payload: any) => {
        const row = payload.new ?? payload.old;
        if (!row) return;
        if (payload.eventType === "DELETE") { categories = categories.filter((c) => c.id !== row.id); }
        else {
          const cat = rowToCategory(row);
          const idx = categories.findIndex((c) => c.id === cat.id);
          if (idx === -1) categories = [...categories, cat];
          else { const next = [...categories]; next[idx] = cat; categories = next; }
        }
        emit();
      })
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "expense_items" }, (payload: any) => {
        const row = payload.new ?? payload.old;
        if (!row) return;
        if (payload.eventType === "DELETE") { expenseItems = expenseItems.filter((i) => i.id !== row.id); }
        else {
          const it = rowToItem(row);
          const idx = expenseItems.findIndex((i) => i.id === it.id);
          if (idx === -1) expenseItems = [...expenseItems, it];
          else { const next = [...expenseItems]; next[idx] = it; expenseItems = next; }
        }
        emit();
      })
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "expense_settings" }, (payload: any) => {
        if (payload.new) { settings = rowToSettings(payload.new); emit(); }
      })
      .subscribe();
    // Store channel ref for potential cleanup (not critical for singleton).
    (globalThis as any).__expenseChannel = channel;
  } else {
    mode = "local";
    expenses = loadExpensesLocal().map((e) => ({ ...e, items: e.items ?? [], gstEnabled: !!e.gstEnabled, taxAmount: e.taxAmount ?? 0, originalInvoiceNo: e.originalInvoiceNo ?? "" }));
    categories = loadCategoriesLocal();
    expenseItems = loadLocal<ExpenseItem[]>(ITEMS_KEY, []);
    settings = { ...DEFAULT_SETTINGS, ...loadLocal<Partial<ExpenseSettings>>(SETTINGS_KEY, {}) };
  }
}

/* ─── Expense Operations ─────────────────────────────────────────── */

function getExpenses(): Expense[] {
  ensureHydrated();
  return expenses;
}


/** Is this expense number already used by a live (non-cancelled) expense? */
export function isExpenseNumberTaken(expenseId: string, exceptId?: string): boolean {
  ensureHydrated();
  const n = expenseId.trim().toLowerCase();
  return expenses.some((e) => e.id !== exceptId && e.status === "active" && e.expenseId.trim().toLowerCase() === n);
}

/** The number the form suggests: the company's own prefix + sequence when switched on, else the date-based EXP-YYYYMMDD-001. */
export function suggestExpenseNumber(date: string): string {
  ensureHydrated();
  if (settings.prefixEnabled) {
    let n = settings.nextNumber;
    const mk = (k: number) => `${settings.prefix.trim() || "EXP"}-${String(k).padStart(4, "0")}`;
    while (isExpenseNumberTaken(mk(n))) n++;
    return mk(n);
  }
  return formatExpenseId(date, getNextSequence(expenses, date));
}

/** After saving with a custom sequence on, move the counter past the number just used. */
async function advanceSequence(expenseId: string) {
  if (!settings.prefixEnabled) return;
  const m = /(\d+)$/.exec(expenseId);
  if (!m) return;
  const used = parseInt(m[1], 10);
  if (!(used >= settings.nextNumber)) return;
  await saveExpenseSettings({ ...settings, nextNumber: used + 1 }, true);
}

export async function addExpense(input: NewExpense): Promise<Expense> {
  ensureHydrated();
  const id = `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const { expenseId: requestedId, ...rest } = input;
  const expenseId = requestedId?.trim() || suggestExpenseNumber(input.date);
  const now = new Date().toISOString();
  const expense: Expense = {
    items: [], gstEnabled: false, taxAmount: 0, originalInvoiceNo: "",
    ...rest, id, expenseId, status: "active", createdAt: now, updatedAt: now,
  };
  if (mode === "db" && supabase) {
    const row = expenseToRow(expense);
    let res = await supabase.from("expenses").insert(row).select("*").single();
    // Database not migrated to 0169 yet: save the expense without the new columns rather than lose it.
    if (res.error && isMissingColumn(res.error.message)) res = await supabase.from("expenses").insert(withoutNewColumns(row)).select("*").single();
    if (res.error || !res.data) throw new Error(res.error?.message || "The expense could not be saved");
    const saved: Expense = { ...expense, ...rowToExpense(res.data), items: expense.items, gstEnabled: expense.gstEnabled, taxAmount: expense.taxAmount, originalInvoiceNo: expense.originalInvoiceNo };
    expenses = [saved, ...expenses.filter((e) => e.id !== saved.id)];
    emit();
    void advanceSequence(saved.expenseId);
    return saved;
  }
  expenses = [expense, ...expenses];
  saveExpensesLocal(expenses);
  emit();
  void advanceSequence(expense.expenseId);
  return expense;
}

export async function updateExpense(id: string, updates: Partial<NewExpense>): Promise<Expense | null> {
  ensureHydrated();
  const idx = expenses.findIndex((e) => e.id === id);
  if (idx === -1) return null;
  if (mode === "db" && supabase) {
    const row: Record<string, unknown> = {};
    if ("category" in updates) row.category = updates.category ?? null;
    if ("amount" in updates) row.amount = updates.amount;
    if ("paymentMode" in updates) row.payment_mode = updates.paymentMode ?? null;
    if ("description" in updates) row.description = updates.description ?? null;
    if ("vendor" in updates) row.vendor = updates.vendor ?? null;
    if ("employee" in updates) row.employee = updates.employee ?? null;
    if ("attachment" in updates) row.attachment = updates.attachment ?? null;
    if ("date" in updates) row.expense_date = updates.date ?? null;
    if ("time" in updates) row.time_label = updates.time ?? null;
    if ("internalNotes" in updates) row.internal_notes = updates.internalNotes ?? null;
    if ("items" in updates) row.items = updates.items ?? [];
    if ("gstEnabled" in updates) row.gst_enabled = !!updates.gstEnabled;
    if ("taxAmount" in updates) row.tax_amount = updates.taxAmount ?? 0;
    if ("originalInvoiceNo" in updates) row.original_invoice_no = updates.originalInvoiceNo || null;
    let { error } = await supabase.from("expenses").update(row).eq("id", id);
    if (error && isMissingColumn(error.message)) ({ error } = await supabase.from("expenses").update(withoutNewColumns(row)).eq("id", id));
    if (error) throw new Error(error.message);
  }
  const { expenseId: _ignored, ...patch } = updates;
  void _ignored;
  expenses = expenses.map((e) => e.id === id ? { ...e, ...patch, updatedAt: new Date().toISOString() } : e);
  if (mode === "local") saveExpensesLocal(expenses);
  emit();
  return expenses.find((e) => e.id === id) ?? null;
}

export async function cancelExpense(id: string, reason: string, cancelledBy: string): Promise<Expense | null> {
  ensureHydrated();
  const idx = expenses.findIndex((e) => e.id === id);
  if (idx === -1) return null;
  const now = new Date().toISOString();

  if (mode === "db" && supabase) {
    const { error } = await supabase.from("expenses").update({
      status: "cancelled", cancellation_reason: reason, cancelled_at: now, cancelled_by: cancelledBy,
    }).eq("id", id);
    if (error) { console.error("[expense-store] cancelExpense failed:", error.message); return null; }
  }

  expenses = expenses.map((e) => e.id === id
    ? { ...e, status: "cancelled" as const, cancellationReason: reason, cancelledAt: now, cancelledBy, updatedAt: now }
    : e);
  if (mode === "local") saveExpensesLocal(expenses);
  emit();
  return expenses.find((e) => e.id === id) ?? null;
}

export function linkLedgerEntry(expenseId: string, ledgerEntryId: string) {
  ensureHydrated();
  expenses = expenses.map((e) => e.id === expenseId ? { ...e, ledgerEntryId } : e);
  if (mode === "db" && supabase) {
    supabase.from("expenses").update({ ledger_entry_id: ledgerEntryId }).eq("id", expenseId).then();
  }
  if (mode === "local") saveExpensesLocal(expenses);
  emit();
}

/* ─── Category Operations ────────────────────────────────────────── */

function getCategories(): ExpenseCategory[] {
  ensureHydrated();
  return categories;
}

/** DB mode only: copy the built-in defaults into the org's own rows (unique ids)
 *  so they can be edited and removed like any other category. */
async function materializeDefaults() {
  if (!(mode === "db" && supabase && virtualDefaults)) return;
  const stamp = Date.now().toString(36);
  const rows = DEFAULT_CATEGORIES.map((c, i) => ({ id: `cat-${stamp}-${i}`, label: c.label }));
  const { data, error } = await supabase.from("expense_categories").insert(rows).select("*");
  if (error || !data) return;
  categories = data.map(rowToCategory);
  virtualDefaults = false;
  emit();
}
export async function addCategory(label: string): Promise<ExpenseCategory> {
  ensureHydrated();
  await materializeDefaults();
  const id = `cat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cat: ExpenseCategory = { id, label: label.trim(), createdAt: new Date().toISOString() };

  if (mode === "db" && supabase) {
    const { data, error } = await supabase.from("expense_categories").insert({ id, label: cat.label }).select("*").single();
    if (!error && data) {
      const saved = rowToCategory(data);
      categories = [...categories, saved];
      emit();
      return saved;
    }
  }

  categories = [...categories, cat];
  if (mode === "local") saveCategoriesLocal(categories);
  emit();
  return cat;
}

export async function removeCategory(id: string) {
  ensureHydrated();
  // A default shown before materialising has a fixed id; resolve it by label.
  const label = categories.find((c) => c.id === id)?.label;
  await materializeDefaults();
  if (label) id = categories.find((c) => c.label === label)?.id ?? id;
  if (mode === "db" && supabase) {
    const { error } = await supabase.from("expense_categories").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }
  categories = categories.filter((c) => c.id !== id);
  if (mode === "local") saveCategoriesLocal(categories);
  emit();
}

/* ─── Expense Items (master list) ────────────────────────────────── */

export async function addExpenseItem(input: Omit<ExpenseItem, "id" | "active">): Promise<ExpenseItem> {
  ensureHydrated();
  const name = input.name.trim();
  if (expenseItems.some((i) => i.name.toLowerCase() === name.toLowerCase())) throw new Error("An item with this name already exists");
  const item: ExpenseItem = { ...input, name, id: crypto.randomUUID(), active: true };
  if (mode === "db" && supabase) {
    const { data, error } = await supabase.from("expense_items")
      .insert({ id: item.id, name, default_rate: item.defaultRate, gst_rate: item.gstRate, category: item.category || null })
      .select("*").single();
    if (error || !data) throw new Error(error?.message || "The item could not be saved");
    const saved = rowToItem(data);
    expenseItems = [...expenseItems.filter((i) => i.id !== saved.id), saved];
    emit();
    return saved;
  }
  expenseItems = [...expenseItems, item];
  saveLocal(ITEMS_KEY, expenseItems);
  emit();
  return item;
}

export async function updateExpenseItem(id: string, patch: Partial<Omit<ExpenseItem, "id">>): Promise<void> {
  ensureHydrated();
  if (patch.name !== undefined && expenseItems.some((i) => i.id !== id && i.name.toLowerCase() === patch.name!.trim().toLowerCase())) throw new Error("An item with this name already exists");
  if (mode === "db" && supabase) {
    const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) row.name = patch.name.trim();
    if (patch.defaultRate !== undefined) row.default_rate = patch.defaultRate;
    if (patch.gstRate !== undefined) row.gst_rate = patch.gstRate;
    if (patch.category !== undefined) row.category = patch.category || null;
    if (patch.active !== undefined) row.active = patch.active;
    const { error } = await supabase.from("expense_items").update(row).eq("id", id);
    if (error) throw new Error(error.message);
  }
  expenseItems = expenseItems.map((i) => i.id === id ? { ...i, ...patch, name: patch.name !== undefined ? patch.name.trim() : i.name } : i);
  if (mode === "local") saveLocal(ITEMS_KEY, expenseItems);
  emit();
}

export async function removeExpenseItem(id: string): Promise<void> {
  ensureHydrated();
  if (mode === "db" && supabase) {
    const { error } = await supabase.from("expense_items").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }
  expenseItems = expenseItems.filter((i) => i.id !== id);
  if (mode === "local") saveLocal(ITEMS_KEY, expenseItems);
  emit();
}

/* ─── Quick Expense Settings ─────────────────────────────────────── */

export async function saveExpenseSettings(next: ExpenseSettings, silent = false): Promise<void> {
  ensureHydrated();
  const clean: ExpenseSettings = { ...next, prefix: next.prefix.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12) || "EXP", nextNumber: Math.max(1, Math.floor(next.nextNumber) || 1) };
  if (mode === "db" && supabase) {
    const { error } = await supabase.from("expense_settings").upsert(
      { prefix_enabled: clean.prefixEnabled, prefix: clean.prefix, next_number: clean.nextNumber, gst_default: clean.gstDefault, updated_at: new Date().toISOString() },
      { onConflict: "organization_id" },
    );
    if (error) { if (silent) return; throw new Error(error.message); }
  }
  settings = clean;
  if (mode === "local") saveLocal(SETTINGS_KEY, settings);
  emit();
}

/* ─── React Hooks ────────────────────────────────────────────────── */

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function useExpenses(): Expense[] {
  return useSyncExternalStore(subscribe, getExpenses, () => []);
}

function getItems(): ExpenseItem[] { ensureHydrated(); return expenseItems; }
function getSettings(): ExpenseSettings { ensureHydrated(); return settings; }
export function useExpenseItems(): ExpenseItem[] {
  return useSyncExternalStore(subscribe, getItems, () => []);
}
export function useExpenseSettings(): ExpenseSettings {
  return useSyncExternalStore(subscribe, getSettings, () => DEFAULT_SETTINGS);
}
export function useExpenseCategories(): ExpenseCategory[] {
  return useSyncExternalStore(subscribe, getCategories, () => DEFAULT_CATEGORIES);
}
