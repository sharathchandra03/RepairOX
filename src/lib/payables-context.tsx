"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Supplier payables context (Accounts & Finance) — dual mode (Supabase / localStorage).
   Bills (proforma · invoice · credit note), payments and the allocations that settle invoices.
   Supabase mode: the database is the source of truth; money moves ONLY through the atomic RPCs
   (payables_record_payment / payables_allocate / payables_void_*) which refuse over-allocation.
   Local / demo mode runs the same checks with the pure engine (lib/supplier-payables.ts).
   ────────────────────────────────────────────────────────────────────────── */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { toast } from "@/components/ui/toaster";
import {
  accountToRow, billOutstanding, billToRow, creditUnallocated, nextAccountId, nextBillId, nextPaymentId, nextRefundId, paymentUnallocated, rowToAccount, rowToAlloc, rowToBill, rowToPayment, rowToRefund, validatePayment,
  type Allocation, type BillKind, type FinanceAccount, type PayMode, type SupplierBill, type SupplierPayment, type SupplierRefund,
} from "@/lib/supplier-payables";
import { postSupplierPayment, postSupplierRefund, unpostReference } from "@/lib/payables-ledger-bridge";

export type NewBill = Omit<SupplierBill, "id" | "status" | "voidReason" | "createdByName" | "createdAt" | "settleAs"> & { settleAs?: "offset" | "refund" };
export type NewPayment = {
  vendorId?: string; vendorName: string; amount: number; mode: PayMode; account?: string; accountId?: string; reference?: string; paidAt?: string;
  poRef?: string; proformaId?: string; note?: string; allocations: { billId: string; amount: number }[];
};
type Ctx = {
  ready: boolean;
  bills: SupplierBill[]; payments: SupplierPayment[]; allocations: Allocation[];
  accounts: FinanceAccount[]; refunds: SupplierRefund[];
  /** Create or edit a pay-from account (bank, cash, UPI …). Accounts with history are deactivated, never deleted. */
  saveAccount: (a: Omit<FinanceAccount, "id"> & { id?: string }) => Promise<FinanceAccount | null>;
  /** Cash the supplier paid back against a credit note. */
  recordRefund: (r: { creditNoteId: string; amount: number; mode: PayMode; accountId?: string; reference?: string; receivedAt?: string; note?: string }) => Promise<SupplierRefund | null>;
  voidRefund: (id: string, reason: string) => Promise<boolean>;
  getBill: (id: string) => SupplierBill | undefined;
  recordBill: (b: NewBill) => Promise<SupplierBill | null>;
  recordPayment: (p: NewPayment) => Promise<SupplierPayment | null>;
  /** Apply an advance (payment) or a credit note to invoices. */
  allocate: (sourceType: "payment" | "credit_note", sourceId: string, allocs: { billId: string; amount: number }[]) => Promise<boolean>;
  voidPayment: (id: string, reason: string) => Promise<boolean>;
  voidBill: (id: string, reason: string) => Promise<boolean>;
  /** Re-read everything from the database (no-op locally). */
  reload: () => Promise<void>;
  /** Cash & Bank "Transfer all transactions": supplier payments / refunds of one account (or none = "") now name another. The database moves them in its RPC, so this only re-reads; locally it re-points them. */
  relinkAccount: (fromId: string, toId: string) => Promise<void>;
};
const PayCtx = createContext<Ctx | null>(null);
const LS_KEY = "repairox-supplier-payables";
const DEFAULT_LOCAL_ACCOUNTS: FinanceAccount[] = [];

const ERRORS: Record<string, string> = {
  payables_over_allocated_bill: "That is more than is still owed on the invoice.",
  payables_over_allocated_source: "That is more than the payment or credit note has left.",
  payables_vendor_mismatch: "A payment can only settle invoices of the same supplier.",
  payables_bill_has_payments: "Money is already applied to this bill. Void those payments first.",
  payables_bill_not_payable: "Only supplier invoices can be paid.",
  payables_forbidden: "You don't have permission to do this.",
  payables_account_invalid: "That account is not available. Pick an active account.",
  payables_reason_required: "A reason is required.",
};
export function friendlyPayablesError(msg: string): string {
  for (const [k, v] of Object.entries(ERRORS)) if (msg.includes(k)) return v;
  if (msg.includes("supplier_bills_invoice_no_uq")) return "This supplier number is already recorded.";
  if (/payables_record_payment|payables_allocate|supplier_bills|supplier_payments/.test(msg) && /does not exist|schema cache|relation/.test(msg)) return "Apply migration 0139 (npm run db:migrate) to use supplier payables.";
  return msg;
}

type Local = { bills: SupplierBill[]; payments: SupplierPayment[]; allocations: Allocation[]; accounts: FinanceAccount[]; refunds: SupplierRefund[] };
function loadLocal(): Local {
  const empty: Local = { bills: [], payments: [], allocations: [], accounts: DEFAULT_LOCAL_ACCOUNTS, refunds: [] };
  if (typeof window === "undefined") return empty;
  try { const p = JSON.parse(localStorage.getItem(LS_KEY) ?? "null"); if (p) return { bills: (p.bills ?? []).map((b: SupplierBill) => ({ ...b, settleAs: b.settleAs ?? "offset" })), payments: (p.payments ?? []).map((x: SupplierPayment) => ({ ...x, accountId: x.accountId ?? "" })), allocations: p.allocations ?? [], accounts: p.accounts ?? [], refunds: p.refunds ?? [] }; } catch { /* ignore */ }
  return empty;
}

export function PayablesProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemoMode } = usePermissions();
  const useDb = isSupabaseConfigured && !!supabase && !isDemoMode && !!currentUser;
  const [ready, setReady] = useState(false);
  const [bills, setBills] = useState<SupplierBill[]>([]);
  const [payments, setPayments] = useState<SupplierPayment[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [refunds, setRefunds] = useState<SupplierRefund[]>([]);
  const ref = useRef({ bills, payments, allocations, accounts, refunds }); ref.current = { bills, payments, allocations, accounts, refunds };
  const who = currentUser?.name ?? "";

  const refetch = useCallback(async () => {
    if (!useDb || !supabase) return;
    // Each read is independent: a role without payables access simply gets empty lists.
    const [b, p, a, ac, rf] = await Promise.all([
      supabase.from("supplier_bills").select("*").order("created_at", { ascending: false }),
      supabase.from("supplier_payments").select("*").order("paid_at", { ascending: false }),
      supabase.from("supplier_allocations").select("*"),
      supabase.from("finance_accounts").select("*").order("name"),
      supabase.from("supplier_refunds").select("*").order("received_at", { ascending: false }),
    ]);
    if (!b.error) setBills((b.data ?? []).map(rowToBill));
    if (!p.error) setPayments((p.data ?? []).map(rowToPayment));
    if (!a.error) setAllocations((a.data ?? []).map(rowToAlloc));
    if (!ac.error) setAccounts((ac.data ?? []).map(rowToAccount));
    if (!rf.error) setRefunds((rf.data ?? []).map(rowToRefund));
  }, [useDb]);

  useEffect(() => {
    if (!currentUser) return;
    if (!useDb) { const l = loadLocal(); setBills(l.bills); setPayments(l.payments); setAllocations(l.allocations); setAccounts(l.accounts); setRefunds(l.refunds); setReady(true); return; }
    let cancelled = false;
    refetch().finally(() => !cancelled && setReady(true));
    const ch = supabase!.channel("supplier-payables")
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "supplier_bills" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "supplier_payments" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "supplier_allocations" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "finance_accounts" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "supplier_refunds" } as never, () => refetch())
      .subscribe();
    return () => { cancelled = true; supabase!.removeChannel(ch); };
  }, [currentUser, useDb, refetch]);

  useEffect(() => {
    if (!ready || useDb) return;
    try { localStorage.setItem(LS_KEY, JSON.stringify({ bills, payments, allocations, accounts, refunds })); } catch { /* ignore */ }
  }, [ready, useDb, bills, payments, allocations, accounts, refunds]);

  const fail = (msg: string) => { toast.error(friendlyPayablesError(msg)); return false as const; };

  const recordBill = useCallback<Ctx["recordBill"]>(async (nb) => {
    const id = nextBillId(nb.kind as BillKind, ref.current.bills);
    const bill: SupplierBill = { ...nb, settleAs: nb.settleAs ?? "offset", id, status: "open", voidReason: "", createdByName: who, createdAt: new Date().toISOString() };
    if (useDb && supabase) {
      const { error } = await supabase.from("supplier_bills").insert(billToRow(bill));
      if (error) { fail(error.message); return null; }
      // The proforma this invoice was raised from is now "invoiced".
      if (bill.kind === "invoice" && bill.proformaId) await supabase.from("supplier_bills").update({ status: "invoiced" }).eq("id", bill.proformaId).eq("status", "open");
      await refetch();
    } else {
      setBills((p) => [bill, ...p.map((x) => (x.id === bill.proformaId && bill.kind === "invoice" && x.status === "open" ? { ...x, status: "invoiced" as const } : x))]);
    }
    return bill;
  }, [useDb, who, refetch]);

  const recordPayment = useCallback<Ctx["recordPayment"]>(async (np) => {
    const bad = validatePayment(np.amount, np.allocations, ref.current.bills, ref.current.allocations);
    if (Object.keys(bad).length) { toast.error(Object.values(bad)[0]); return null; }
    const id = nextPaymentId(ref.current.payments);
    const pay: SupplierPayment = {
      id, vendorId: np.vendorId ?? "", vendorName: np.vendorName, amount: np.amount, mode: np.mode, account: np.account ?? "", accountId: np.accountId ?? "", reference: np.reference ?? "",
      paidAt: np.paidAt ?? new Date().toISOString(), poRef: np.poRef ?? "", proformaId: np.proformaId ?? "", note: np.note ?? "", status: "posted", voidReason: "", createdByName: who, createdAt: new Date().toISOString(),
    };
    if (useDb && supabase) {
      const { error } = await supabase.rpc("payables_record_payment", { p: {
        id, vendor_id: pay.vendorId, vendor_name: pay.vendorName, amount: pay.amount, mode: pay.mode, account: pay.account, account_id: pay.accountId, reference: pay.reference,
        paid_at: pay.paidAt, po_ref: pay.poRef, proforma_id: pay.proformaId, note: pay.note,
        allocations: np.allocations.map((a) => ({ bill_id: a.billId, amount: a.amount })),
      } });
      if (error) { fail(error.message); return null; }
      await refetch();
    } else {
      setPayments((p) => [pay, ...p]);
      setAllocations((a) => [...a, ...np.allocations.map((x) => ({ id: crypto.randomUUID(), sourceType: "payment" as const, sourceId: id, billId: x.billId, amount: x.amount, createdAt: pay.createdAt }))]);
    }
    postSupplierPayment(pay, ref.current.accounts.find((a) => a.id === pay.accountId), who);
    return pay;
  }, [useDb, who, refetch]);

  const allocate = useCallback<Ctx["allocate"]>(async (sourceType, sourceId, allocs) => {
    const total = allocs.reduce((n, a) => n + a.amount, 0);
    const src = sourceType === "payment" ? ref.current.payments.find((p) => p.id === sourceId) : ref.current.bills.find((b) => b.id === sourceId);
    const left = !src ? 0 : sourceType === "payment" ? paymentUnallocated(src as SupplierPayment, ref.current.allocations) : creditUnallocated(src as SupplierBill, ref.current.allocations, ref.current.refunds);
    if (total > left + 0.005) return fail("payables_over_allocated_source");
    for (const a of allocs) { const b = ref.current.bills.find((x) => x.id === a.billId); if (!b || a.amount > billOutstanding(b, ref.current.allocations) + 0.005) return fail("payables_over_allocated_bill"); }
    if (useDb && supabase) {
      const { error } = await supabase.rpc("payables_allocate", { p_source_type: sourceType, p_source_id: sourceId, p_allocs: allocs.map((a) => ({ bill_id: a.billId, amount: a.amount })) });
      if (error) return fail(error.message);
      await refetch();
    } else setAllocations((x) => [...x, ...allocs.map((a) => ({ id: crypto.randomUUID(), sourceType, sourceId, billId: a.billId, amount: a.amount, createdAt: new Date().toISOString() }))]);
    return true;
  }, [useDb, refetch]);

  const voidPayment = useCallback<Ctx["voidPayment"]>(async (id, reason) => {
    if (!reason.trim()) return fail("payables_reason_required");
    if (useDb && supabase) {
      const { error } = await supabase.rpc("payables_void_payment", { p_id: id, p_reason: reason.trim() });
      if (error) return fail(error.message);
      await refetch();
    } else {
      setPayments((p) => p.map((x) => (x.id === id ? { ...x, status: "void", voidReason: reason.trim() } : x)));
      setAllocations((a) => a.filter((x) => !(x.sourceType === "payment" && x.sourceId === id)));
    }
    unpostReference(id);
    return true;
  }, [useDb, refetch]);

  const saveAccount = useCallback<Ctx["saveAccount"]>(async (a) => {
    const name = a.name.trim();
    if (!name) { toast.error("Give the account a name."); return null; }
    if (ref.current.accounts.some((x) => x.id !== a.id && x.name.trim().toLowerCase() === name.toLowerCase())) { toast.error("An account with this name already exists."); return null; }
    const acc: FinanceAccount = { ...a, name, id: a.id ?? nextAccountId(ref.current.accounts) };
    if (useDb && supabase) {
      const { error } = await supabase.from("finance_accounts").upsert(accountToRow(acc));
      if (error) { fail(error.message); return null; }
      await refetch();
    } else setAccounts((p) => (p.some((x) => x.id === acc.id) ? p.map((x) => (x.id === acc.id ? acc : x)) : [...p, acc]));
    return acc;
  }, [useDb, refetch]);

  const recordRefund = useCallback<Ctx["recordRefund"]>(async (r) => {
    const cn = ref.current.bills.find((b) => b.id === r.creditNoteId);
    if (!cn || cn.kind !== "credit_note") { toast.error("Credit note not found."); return null; }
    if (!(r.amount > 0)) { toast.error("Enter the amount received."); return null; }
    if (r.amount > creditUnallocated(cn, ref.current.allocations, ref.current.refunds) + 0.005) { fail("payables_over_allocated_source"); return null; }
    const id = nextRefundId(ref.current.refunds);
    const row: SupplierRefund = { id, vendorName: cn.vendorName, creditNoteId: cn.id, amount: r.amount, mode: r.mode, accountId: r.accountId ?? "", reference: r.reference ?? "", receivedAt: r.receivedAt ?? new Date().toISOString(), note: r.note ?? "", status: "posted", voidReason: "", createdByName: who };
    if (useDb && supabase) {
      const { error } = await supabase.rpc("payables_record_refund", { p: { id, credit_note_id: cn.id, amount: r.amount, mode: r.mode, account_id: row.accountId, reference: row.reference, received_at: row.receivedAt, note: row.note } });
      if (error) { fail(error.message); return null; }
      await refetch();
    } else setRefunds((p) => [row, ...p]);
    postSupplierRefund(row, ref.current.accounts.find((a) => a.id === row.accountId), who);
    return row;
  }, [useDb, who, refetch]);

  const voidRefund = useCallback<Ctx["voidRefund"]>(async (id, reason) => {
    if (!reason.trim()) return fail("payables_reason_required");
    if (useDb && supabase) {
      const { error } = await supabase.rpc("payables_void_refund", { p_id: id, p_reason: reason.trim() });
      if (error) return fail(error.message);
      await refetch();
    } else setRefunds((p) => p.map((x) => (x.id === id ? { ...x, status: "void", voidReason: reason.trim() } : x)));
    unpostReference(id);
    return true;
  }, [useDb, refetch]);

  const voidBill = useCallback<Ctx["voidBill"]>(async (id, reason) => {
    if (!reason.trim()) return fail("payables_reason_required");
    if (ref.current.allocations.some((a) => a.billId === id || (a.sourceType === "credit_note" && a.sourceId === id)) || ref.current.refunds.some((r) => r.creditNoteId === id && r.status === "posted")) return fail("payables_bill_has_payments");
    if (useDb && supabase) {
      const { error } = await supabase.rpc("payables_void_bill", { p_id: id, p_reason: reason.trim() });
      if (error) return fail(error.message);
      await refetch();
    } else setBills((p) => p.map((x) => (x.id === id ? { ...x, status: "void", voidReason: reason.trim() } : x.kind === "proforma" && x.status === "invoiced" && x.id === p.find((b) => b.id === id)?.proformaId ? { ...x, status: "open" } : x)));
    return true;
  }, [useDb, refetch]);

  const relinkAccount = useCallback<Ctx["relinkAccount"]>(async (fromId, toId) => {
    if (useDb) { await refetch(); return; }
    setPayments((p) => p.map((x) => ((x.accountId ?? "") === fromId ? { ...x, accountId: toId } : x)));
    setRefunds((p) => p.map((x) => ((x.accountId ?? "") === fromId ? { ...x, accountId: toId } : x)));
  }, [useDb, refetch]);
  const value = useMemo<Ctx>(() => ({
    ready, bills, payments, allocations, accounts, refunds, getBill: (id) => bills.find((b) => b.id === id),
    recordBill, recordPayment, allocate, voidPayment, voidBill, saveAccount, recordRefund, voidRefund, reload: refetch, relinkAccount,
  }), [ready, bills, payments, allocations, accounts, refunds, recordBill, recordPayment, allocate, voidPayment, voidBill, saveAccount, recordRefund, voidRefund, refetch, relinkAccount]);
  return <PayCtx.Provider value={value}>{children}</PayCtx.Provider>;
}
export function usePayables(): Ctx {
  const c = useContext(PayCtx);
  if (!c) throw new Error("usePayables must be used inside PayablesProvider");
  return c;
}
