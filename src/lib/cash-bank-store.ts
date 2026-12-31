"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Cash & Bank — entry store (module singleton, same pattern as expense-store).
   Holds account_entries: customer payments, expenses, refunds, transfers, add / reduce money.
   Database mode: every write goes through the cash_bank_* RPCs (migration 0168), which check permission,
   the account, and balance, and are idempotent for automatic postings.
   Local / demo mode: the same rules run here and the rows live in localStorage.
   Other modules post with the imperative helpers below and never touch balances themselves.
   ────────────────────────────────────────────────────────────────────────── */
import { useSyncExternalStore } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { toast } from "@/components/ui/toaster";
import { CASH_ACCOUNT_ID, isManualKind, rowToEntry, todayIso, type AccountEntry, type EntryKind } from "@/lib/cash-bank";

const LS_KEY = "repairox-cash-bank";
let entries: AccountEntry[] = [];
let useDb = false;
let actor = "";
let localStoreId = "";
let loadedFor = "";
let channel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
let warned = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const setEntries = (next: AccountEntry[]) => { entries = next; emit(); };

/* ── Errors ─────────────────────────────────────────────────────────────── */
const ERRORS: Record<string, string> = {
  cash_bank_forbidden: "You don't have permission to do this.",
  cash_bank_bad_amount: "Enter an amount greater than zero.",
  cash_bank_same_account: "Pick two different accounts.",
  cash_bank_account_invalid: "That account is not available. Pick an active account.",
  cash_bank_insufficient: "There is not enough money in that account.",
  cash_bank_reason_required: "A reason is required.",
  cash_bank_not_manual: "Only transfers and add / reduce money can be voided here. Cancel the source record instead.",
  cash_bank_not_found: "That entry was not found.",
  cash_bank_store_invalid: "That store is not available to you. Pick one of your stores.",
};
export function friendlyCashBankError(msg: string): string {
  for (const [k, v] of Object.entries(ERRORS)) if (msg.includes(k)) return v;
  if (/cash_bank_|account_entries/.test(msg) && /does not exist|schema cache|relation|function/.test(msg)) return "Apply migration 0168 (npm run db:migrate) to use Cash & Bank.";
  return msg;
}
const fail = (msg: string): false => { toast.error(friendlyCashBankError(msg)); return false; };

/* ── Local persistence ──────────────────────────────────────────────────── */
function loadLocal(): AccountEntry[] {
  if (typeof window === "undefined") return [];
  try { const p = JSON.parse(localStorage.getItem(LS_KEY) ?? "null"); return Array.isArray(p) ? p : []; } catch { return []; }
}
const saveLocal = () => { if (!useDb && typeof window !== "undefined") { try { localStorage.setItem(LS_KEY, JSON.stringify(entries)); } catch { /* storage full */ } } };
function nextLocalId(): string {
  let max = 0;
  for (const e of entries) { const m = /^CB-(\d+)$/.exec(e.id); if (m) max = Math.max(max, Number(m[1])); }
  return `CB-${String(max + 1).padStart(5, "0")}`;
}
const merge = (rows: AccountEntry[]) => {
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const r of rows) byId.set(r.id, r);
  setEntries([...byId.values()].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)));
};

/* ── Wiring (called by CashBankProvider) ────────────────────────────────── */
export async function refreshEntries(): Promise<void> {
  if (!useDb || !supabase) return;
  const { data, error } = await supabase.from("account_entries").select("*").order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(5000);
  if (!error) setEntries((data ?? []).map(rowToEntry));
}
export function configureCashBank(opts: { useDb: boolean; actor: string; userKey: string; storeId?: string }): void {
  actor = opts.actor;
  localStoreId = opts.storeId ?? "";
  const key = `${opts.useDb ? "db" : "local"}:${opts.userKey}`;
  if (key === loadedFor) return;
  loadedFor = key;
  useDb = opts.useDb;
  if (channel && supabase) { supabase.removeChannel(channel); channel = null; }
  if (!opts.userKey) { setEntries([]); return; }
  if (useDb && supabase) {
    refreshEntries();
    channel = supabase.channel("cash-bank-entries")
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "account_entries" } as never, () => refreshEntries())
      .subscribe();
  } else setEntries(loadLocal());
}

/* ── Reading ────────────────────────────────────────────────────────────── */
export function useAccountEntries(): AccountEntry[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => entries, () => entries);
}

/* ── Posting (other modules call these) ─────────────────────────────────── */
export type PostInput = {
  kind: Extract<EntryKind, "payment_in" | "payment_out" | "expense" | "refund">;
  direction: "in" | "out"; amount: number; mode?: string; party?: string;
  refType?: string; refId?: string; refLabel?: string; sourceKey?: string; remarks?: string; date?: string;
  /** Leave empty for Cash in hand (cash) or Unlinked (every other mode). */
  accountId?: string;
  /** Store the money belongs to. Leave empty: the database takes the source record's store, then the poster's own. */
  storeId?: string;
  category?: string;
};
const isCash = (m?: string) => (m ?? "").trim().toLowerCase() === "cash";
let nextAccount = "";
let nextAccountAt = 0;
/** A form that is about to save a payment / expense calls this with the account the user picked;
 *  the very next post consumes it. (The invoice and expense stores have no account field of their own.) */
export function setNextPaymentAccount(accountId: string): void { nextAccount = accountId; nextAccountAt = Date.now(); }
/** A choice older than 15 seconds is stale (its save never reached the books) and is ignored. */
export function takeNextPaymentAccount(): string { const a = Date.now() - nextAccountAt < 15_000 ? nextAccount : ""; nextAccount = ""; return a; }
/** A save that failed must not leave its account choice behind for the next, unrelated post. */
export function clearNextPaymentAccount(): void { nextAccount = ""; }

/** Best-effort: the payment / expense itself is already saved, so a failure here never blocks it. */
export async function postEntry(input: PostInput): Promise<AccountEntry | null> {
  if (!(input.amount > 0)) return null;
  const accountId = input.accountId || "";
  const date = input.date || todayIso();
  try {
    if (useDb && supabase) {
      const { data, error } = await supabase.rpc("cash_bank_post", { p: {
        kind: input.kind, direction: input.direction, amount: input.amount, mode: input.mode ?? "", party: input.party ?? "", ref_type: input.refType ?? "", ref_id: input.refId ?? "",
        ref_label: input.refLabel ?? "", source_key: input.sourceKey ?? "", remarks: input.remarks ?? "", date, account_id: accountId,
        store_id: input.storeId ?? "", category: input.category ?? "",
      } });
      if (error) throw new Error(error.message);
      const row = rowToEntry(data);
      merge([row]);
      return row;
    }
    if (input.sourceKey) { const dup = entries.find((e) => e.sourceKey === input.sourceKey); if (dup) return dup; }
    const row: AccountEntry = {
      id: nextLocalId(), accountId: accountId || (isCash(input.mode) ? CASH_ACCOUNT_ID : ""), date, kind: input.kind, direction: input.direction, amount: input.amount,
      mode: input.mode ?? "", party: input.party ?? "", refType: input.refType ?? "", refId: input.refId ?? "", refLabel: input.refLabel ?? "", sourceKey: input.sourceKey ?? "",
      remarks: input.remarks ?? "", transferGroup: "", status: "posted", voidReason: "", createdByName: actor, createdAt: new Date().toISOString(), storeId: input.storeId || localStoreId, category: input.category ?? "",
    };
    merge([row]); saveLocal();
    return row;
  } catch (e) {
    console.warn("[cash-bank] post skipped:", e instanceof Error ? e.message : e);
    if (!warned && !/cash_bank_forbidden/.test(String(e instanceof Error ? e.message : e))) { warned = true; toast.error("Saved, but not added to Cash & Bank", { description: friendlyCashBankError(e instanceof Error ? e.message : String(e)) }); }
    return null;
  }
}

/** Customer money in / out for an invoice: posts the CHANGE in the paid amount, so the invoice's rows always add up to what it says it was paid. */
export async function postInvoicePaymentChange(o: {
  invoiceId: string; reference: string; customer: string; mode?: string; prevPaid: number; newPaid: number; date?: string; accountId?: string; storeId?: string;
}): Promise<void> {
  const hint = takeNextPaymentAccount();
  const delta = Math.round((o.newPaid - o.prevPaid) * 100) / 100;
  if (!delta) return;
  const accountId = o.accountId || hint;
  await postEntry({
    kind: delta > 0 ? "payment_in" : "payment_out", direction: delta > 0 ? "in" : "out", amount: Math.abs(delta), mode: o.mode, party: o.customer,
    refType: "invoice", refId: o.invoiceId, refLabel: o.reference, sourceKey: `inv:${o.invoiceId}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    remarks: delta > 0 ? "" : "Payment reduced on the invoice", date: o.date, accountId, storeId: o.storeId,
  });
}

/** The live (not void) row a source record posted, if any. */
export function postedEntryFor(refType: string, refId: string): AccountEntry | undefined {
  return entries.find((e) => e.refType === refType && e.refId === refId && e.status === "posted");
}

/** A cancelled expense (or a record that was undone) leaves the books. */
export async function voidBySource(refType: string, refId: string, reason: string): Promise<void> {
  try {
    if (useDb && supabase) {
      const { error } = await supabase.rpc("cash_bank_void_source", { p_ref_type: refType, p_ref_id: refId, p_reason: reason });
      if (error) throw new Error(error.message);
      await refreshEntries();
      return;
    }
    setEntries(entries.map((e) => (e.refType === refType && e.refId === refId && e.status === "posted" ? { ...e, status: "void" as const, voidReason: reason } : e)));
    saveLocal();
  } catch (e) { console.warn("[cash-bank] void skipped:", e instanceof Error ? e.message : e); }
}

/** Void the one row posted under a source key (local mode; the database voids through its own RPC). */
export async function voidBySourceKey(sourceKey: string, reason: string): Promise<void> {
  setEntries(entries.map((e) => (e.sourceKey === sourceKey && e.status === "posted" ? { ...e, status: "void" as const, voidReason: reason } : e)));
  saveLocal();
}

/* ── Manual money moves (Cash & Bank page) ──────────────────────────────── */
export async function transferMoney(o: { fromId: string; toId: string; amount: number; date: string; remarks: string; available: number; toName: string; fromName: string; storeId?: string }): Promise<boolean> {
  if (!(o.amount > 0)) return fail("cash_bank_bad_amount");
  if (!o.fromId || !o.toId || o.fromId === o.toId) return fail("cash_bank_same_account");
  if (o.amount > o.available + 0.005) return fail("cash_bank_insufficient");
  if (useDb && supabase) {
    const { error } = await supabase.rpc("cash_bank_transfer", { p: { from_id: o.fromId, to_id: o.toId, amount: o.amount, date: o.date, remarks: o.remarks, store_id: o.storeId ?? "" } });
    if (error) return fail(error.message);
    await refreshEntries();
    return true;
  }
  const out = nextLocalId();
  const base = { kind: "transfer_out" as const, mode: "", refType: "", refId: "", refLabel: "", sourceKey: "", remarks: o.remarks, transferGroup: out, status: "posted" as const, voidReason: "", createdByName: actor, createdAt: new Date().toISOString(), date: o.date, storeId: o.storeId || localStoreId, category: "" };
  const outRow: AccountEntry = { ...base, id: out, accountId: o.fromId, direction: "out", amount: o.amount, party: o.toName };
  entries = [outRow, ...entries];
  const inRow: AccountEntry = { ...base, id: nextLocalId(), kind: "transfer_in", accountId: o.toId, direction: "in", amount: o.amount, party: o.fromName };
  merge([outRow, inRow]); saveLocal();
  return true;
}
export async function adjustMoney(o: { accountId: string; op: "add" | "reduce"; amount: number; date: string; remarks: string; storeId?: string; category?: string }): Promise<boolean> {
  if (!(o.amount > 0)) return fail("cash_bank_bad_amount");
  if (!o.accountId) return fail("cash_bank_account_invalid");
  if (useDb && supabase) {
    const { error } = await supabase.rpc("cash_bank_adjust", { p: { account_id: o.accountId, op: o.op, amount: o.amount, date: o.date, remarks: o.remarks, store_id: o.storeId ?? "", category: o.category ?? "" } });
    if (error) return fail(error.message);
    await refreshEntries();
    return true;
  }
  const row: AccountEntry = {
    id: nextLocalId(), accountId: o.accountId, date: o.date, kind: o.op === "add" ? "adjust_add" : "adjust_reduce", direction: o.op === "add" ? "in" : "out", amount: o.amount,
    mode: "", party: "", refType: "", refId: "", refLabel: "", sourceKey: "", remarks: o.remarks, transferGroup: "", status: "posted", voidReason: "", createdByName: actor, createdAt: new Date().toISOString(),
    storeId: o.storeId || localStoreId, category: o.category ?? "",
  };
  merge([row]); saveLocal();
  return true;
}
export async function voidEntry(id: string, reason: string): Promise<boolean> {
  if (!reason.trim()) return fail("cash_bank_reason_required");
  if (useDb && supabase) {
    const { error } = await supabase.rpc("cash_bank_void", { p_id: id, p_reason: reason.trim() });
    if (error) return fail(error.message);
    await refreshEntries();
    return true;
  }
  const e = entries.find((x) => x.id === id);
  if (!e || e.status === "void") return fail("cash_bank_not_found");
  if (!isManualKind(e.kind)) return fail("cash_bank_not_manual");
  setEntries(entries.map((x) => (x.id === id || (e.transferGroup && x.transferGroup === e.transferGroup) ? { ...x, status: "void" as const, voidReason: reason.trim() } : x)));
  saveLocal();
  return true;
}
/** Move every transaction of an account (or Unlinked = "") to another account. Supplier payments / refunds move too (DB: same RPC; local: the Payables context). */
export async function moveAllEntries(fromId: string, toId: string): Promise<boolean> {
  if (!toId || fromId === toId) return fail("cash_bank_same_account");
  if (useDb && supabase) {
    const { error } = await supabase.rpc("cash_bank_move_all", { p_from: fromId, p_to: toId });
    if (error) return fail(error.message);
    await refreshEntries();
    return true;
  }
  setEntries(entries.map((e) => (e.accountId === fromId ? { ...e, accountId: toId } : e)));
  saveLocal();
  return true;
}
/** Make sure the company has its Cash in hand row (new companies are created without one). */
export async function ensureCashAccount(): Promise<boolean> {
  if (!useDb || !supabase) return false;
  const { error } = await supabase.rpc("cash_bank_ensure_cash");
  return !error;
}
