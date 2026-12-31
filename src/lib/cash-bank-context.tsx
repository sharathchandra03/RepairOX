"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Cash & Bank context — joins the three sources of money movement into one view:
   finance accounts + supplier payments / refunds (PayablesProvider) and account entries (cash-bank-store).
   Mounted inside PayablesProvider (components/providers.tsx).
   ────────────────────────────────────────────────────────────────────────── */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { usePayables } from "@/lib/payables-context";
import { useStoreContext } from "@/lib/store-context";
import { CAP, allow } from "@/lib/capabilities";
import { toast } from "@/components/ui/toaster";
import {
  accountBalance, accountDetailText, accountTransactions, isCashAccount, totalBalance, unlinkedBalance, unlinkedCount, withCashAccount,
  UNLINKED_ID, type AccountEntry, type BankDraft,
} from "@/lib/cash-bank";
import {
  adjustMoney, configureCashBank, ensureCashAccount, moveAllEntries, transferMoney, useAccountEntries, voidEntry,
} from "@/lib/cash-bank-store";
import type { FinanceAccount, SupplierPayment, SupplierRefund } from "@/lib/supplier-payables";

type Ctx = {
  ready: boolean;
  canView: boolean; canManage: boolean;
  /** Add / edit / deactivate accounts. Off for store-limited users, whose figures exclude the company's opening balances. */
  canEditAccounts: boolean;
  entries: AccountEntry[];
  /** Supplier payments / refunds the user may see (the books' own copies; store-limited users only see their stores'). */
  bookPayments: SupplierPayment[]; bookRefunds: SupplierRefund[];
  /** True when the user may only see their own stores' money: balances then count movements of those stores only (the
   *  company's opening balances are not split by store). */
  restricted: boolean;
  /** Cash in hand first, then every other account (inactive ones included, flagged by `active`). */
  accounts: FinanceAccount[];
  cashAccounts: FinanceAccount[];
  bankAccounts: FinanceAccount[];
  balanceOf: (accountId: string) => number;
  unlinked: { balance: number; count: number };
  total: number;
  transactionsOf: (accountId: string) => ReturnType<typeof accountTransactions>;
  saveBankAccount: (d: BankDraft, existing?: FinanceAccount) => Promise<FinanceAccount | null>;
  setAccountActive: (a: FinanceAccount, active: boolean) => Promise<boolean>;
  transfer: (o: { fromId: string; toId: string; amount: number; date: string; remarks: string; storeId?: string }) => Promise<boolean>;
  adjust: (o: { accountId: string; op: "add" | "reduce"; amount: number; date: string; remarks: string; storeId?: string; category?: string }) => Promise<boolean>;
  voidManual: (id: string, reason: string) => Promise<boolean>;
  moveAll: (fromId: string, toId: string) => Promise<boolean>;
};
const CashBankCtx = createContext<Ctx | null>(null);

/** Keeps the entry store pointed at the right mode / user, and makes sure the company has its Cash in hand row. */
export function CashBankProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemoMode, can } = usePermissions();
  const { ready, accounts: rawAccounts, payments: rawPayments, refunds: rawRefunds, saveAccount, reload, relinkAccount } = usePayables();
  const { stores, activeStoreId, canCrossBranch, ready: storesReady } = useStoreContext();
  const useDb = isSupabaseConfigured && !!supabase && !isDemoMode && !!currentUser;
  const allEntries = useAccountEntries();
  // A user without multi-store access sees only the stores they work in (the database enforces the same for entries).
  const restricted = useDb && storesReady && !canCrossBranch;
  const storeIds = useMemo(() => new Set(stores.map((s) => s.id)), [stores]);
  const inScope = useCallback((id?: string) => !restricted || (!!id && storeIds.has(id)), [restricted, storeIds]);
  const entries = useMemo(() => allEntries.filter((e) => inScope(e.storeId)), [allEntries, inScope]);
  const payments = useMemo(() => rawPayments.filter((p) => inScope(p.storeId)), [rawPayments, inScope]);
  const refunds = useMemo(() => rawRefunds.filter((r) => inScope(r.storeId)), [rawRefunds, inScope]);
  const accounts = useMemo(() => (restricted ? rawAccounts.map((a) => ({ ...a, openingBalance: 0 })) : rawAccounts), [restricted, rawAccounts]);
  const canView = allow(can, CAP.cashBank.view);
  const canManage = allow(can, CAP.cashBank.manage);
  const who = currentUser?.name ?? "";
  const userKey = currentUser?.id ?? "";
  const homeStore = activeStoreId ?? stores[0]?.id ?? "";
  useEffect(() => { configureCashBank({ useDb, actor: who, userKey, storeId: homeStore }); }, [useDb, who, userKey, homeStore]);

  const ensuring = useRef(false);
  useEffect(() => {
    if (!useDb || !ready || !canView || ensuring.current || accounts.some((a) => a.isCashInHand)) return;
    ensuring.current = true;
    ensureCashAccount().then((ok) => (ok ? reload() : undefined)).finally(() => { ensuring.current = false; });
  }, [useDb, ready, canView, accounts, reload]);

  const all = useMemo(() => withCashAccount(accounts), [accounts]);
  const balanceOf = useCallback((id: string) => {
    const a = all.find((x) => x.id === id);
    return a ? accountBalance(a, entries, payments, refunds) : 0;
  }, [all, entries, payments, refunds]);
  const unlinked = useMemo(() => ({ balance: unlinkedBalance(entries, payments, refunds), count: unlinkedCount(entries, payments, refunds) }), [entries, payments, refunds]);
  const total = useMemo(() => totalBalance(accounts, entries, payments, refunds), [accounts, entries, payments, refunds]);
  const transactionsOf = useCallback((id: string) => accountTransactions(id === UNLINKED_ID ? null : (all.find((a) => a.id === id) ?? null), entries, payments, refunds), [all, entries, payments, refunds]);

  const saveBankAccount = useCallback<Ctx["saveBankAccount"]>(async (d, existing) => {
    const withBank = d.withBank;
    return saveAccount({
      ...(existing ? { id: existing.id } : {}),
      name: d.name.trim(), kind: withBank ? "bank" : (existing?.kind ?? "other"),
      detail: withBank ? accountDetailText({ bankName: d.bankName.trim(), accountNumber: d.accountNumber.trim(), upiId: d.upiId.trim() }) : d.upiId.trim(),
      openingBalance: Number(d.openingBalance) || 0, active: existing?.active ?? true, openingDate: d.openingDate,
      holderName: withBank ? d.holderName.trim() : "", accountNumber: withBank ? d.accountNumber.trim() : "", ifsc: withBank ? d.ifsc.trim().toUpperCase() : "",
      bankName: withBank ? d.bankName.trim() : "", branchName: withBank ? d.branchName.trim() : "", upiId: d.upiId.trim(),
    });
  }, [saveAccount]);
  const setAccountActive = useCallback<Ctx["setAccountActive"]>(async (a, active) => {
    if (a.isCashInHand) { toast.error("Cash in hand is always on."); return false; }
    if (!active && Math.abs(balanceOf(a.id)) > 0.005) { toast.error("This account still holds money", { description: "Transfer the balance to another account first." }); return false; }
    return !!(await saveAccount({ ...a, active }));
  }, [saveAccount, balanceOf]);

  const nameOf = useCallback((id: string) => all.find((a) => a.id === id)?.name ?? "", [all]);
  const transfer = useCallback<Ctx["transfer"]>(async (o) => {
    if (useDb && !accounts.some((a) => a.isCashInHand) && (o.fromId === "FA-CASH" || o.toId === "FA-CASH")) { await ensureCashAccount(); await reload(); }
    return transferMoney({ ...o, available: balanceOf(o.fromId), fromName: nameOf(o.fromId), toName: nameOf(o.toId) });
  }, [useDb, accounts, reload, balanceOf, nameOf]);
  const adjust = useCallback<Ctx["adjust"]>(async (o) => {
    if (useDb && o.accountId === "FA-CASH" && !accounts.some((a) => a.isCashInHand)) { await ensureCashAccount(); await reload(); }
    return adjustMoney(o);
  }, [useDb, accounts, reload]);
  const moveAll = useCallback<Ctx["moveAll"]>(async (fromId, toId) => {
    const from = fromId === UNLINKED_ID ? "" : fromId;
    const ok = await moveAllEntries(from, toId);
    if (ok) await relinkAccount(from, toId);
    return ok;
  }, [relinkAccount]);

  const value = useMemo<Ctx>(() => ({
    ready, canView, canManage, canEditAccounts: canManage && !restricted, entries, bookPayments: payments, bookRefunds: refunds, restricted, accounts: all, cashAccounts: all.filter(isCashAccount).sort((a, b) => Number(!!b.isCashInHand) - Number(!!a.isCashInHand)),
    bankAccounts: all.filter((a) => !isCashAccount(a)), balanceOf, unlinked, total, transactionsOf, saveBankAccount, setAccountActive, transfer, adjust, voidManual: voidEntry, moveAll,
  }), [ready, canView, canManage, entries, all, balanceOf, unlinked, total, transactionsOf, saveBankAccount, setAccountActive, transfer, adjust, moveAll, payments, refunds, restricted]);
  return <CashBankCtx.Provider value={value}>{children}</CashBankCtx.Provider>;
}

export function useCashBank(): Ctx {
  const c = useContext(CashBankCtx);
  if (!c) throw new Error("useCashBank must be used inside CashBankProvider");
  return c;
}
