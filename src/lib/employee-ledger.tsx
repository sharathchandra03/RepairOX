"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Employee ledger — one ledger per employee: salary due, salary paid, advances, loans and repayments.
   Database mode: every write goes through employee_ledger_post / employee_ledger_void (migration 0171), which write the
   employee row AND the Cash & Bank row in one transaction. Local / demo mode runs the same rules here (localStorage)
   and posts the Cash & Bank row through the local cash-bank store.
   Mounted inside CashBankProvider (components/providers.tsx).
   ────────────────────────────────────────────────────────────────────────── */
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { CAP, allow } from "@/lib/capabilities";
import { toast } from "@/components/ui/toaster";
import { useCashBank } from "@/lib/cash-bank-context";
import { postEntry, refreshEntries, voidBySourceKey } from "@/lib/cash-bank-store";
import { friendlyCashBankError } from "@/lib/cash-bank-store";
import { todayIso } from "@/lib/cash-bank";
import { employeeSummary, rowToEmployeeEntry, type EmployeeEntry, type EmployeeEntryKind, type EmployeeSummary } from "@/lib/party-ledger";

const LS_KEY = "repairox-employee-ledger";
let entries: EmployeeEntry[] = [];
let useDb = false;
let actor = "";
let loadedFor = "";
let localStoreId = "";
let channel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const setEntries = (next: EmployeeEntry[]) => { entries = next; emit(); };

const ERRORS: Record<string, string> = {
  employee_ledger_forbidden: "You don't have permission to do this.",
  employee_ledger_bad_amount: "Enter an amount greater than zero.",
  employee_ledger_staff_invalid: "That employee was not found.",
  employee_ledger_period_required: "Pick the salary month.",
  employee_ledger_salary_exists: "Salary for that month is already booked for this employee.",
  employee_ledger_reason_required: "A reason is required.",
  employee_ledger_not_found: "That entry was not found or is already void.",
  employee_ledger_bad_kind: "That entry type is not valid.",
};
export function friendlyEmployeeLedgerError(msg: string): string {
  for (const [k, v] of Object.entries(ERRORS)) if (msg.includes(k)) return v;
  if (/employee_ledger/.test(msg) && /does not exist|schema cache|relation|function/.test(msg)) return "Apply migration 0171 (npm run db:migrate) to use employee ledgers.";
  return friendlyCashBankError(msg);
}
const fail = (msg: string): false => { toast.error(friendlyEmployeeLedgerError(msg)); return false; };

const loadLocal = (): EmployeeEntry[] => {
  if (typeof window === "undefined") return [];
  try { const p = JSON.parse(localStorage.getItem(LS_KEY) ?? "null"); return Array.isArray(p) ? p : []; } catch { return []; }
};
const saveLocal = () => { if (!useDb && typeof window !== "undefined") { try { localStorage.setItem(LS_KEY, JSON.stringify(entries)); } catch { /* storage full */ } } };
const nextLocalId = () => {
  let max = 0;
  for (const e of entries) { const m = /^EL-(\d+)$/.exec(e.id); if (m) max = Math.max(max, Number(m[1])); }
  return `EL-${String(max + 1).padStart(5, "0")}`;
};
async function refresh(): Promise<void> {
  if (!useDb || !supabase) return;
  const { data, error } = await supabase.from("employee_ledger_entries").select("*").order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(5000);
  if (!error) setEntries((data ?? []).map(rowToEmployeeEntry));
}
function configure(o: { useDb: boolean; actor: string; userKey: string; storeId: string }): void {
  actor = o.actor; localStoreId = o.storeId;
  const key = `${o.useDb ? "db" : "local"}:${o.userKey}`;
  if (key === loadedFor) return;
  loadedFor = key; useDb = o.useDb;
  if (channel && supabase) { supabase.removeChannel(channel); channel = null; }
  if (!o.userKey) { setEntries([]); return; }
  if (useDb && supabase) {
    void refresh();
    channel = supabase.channel("employee-ledger-entries").on("postgres_changes" as never, { event: "*", schema: "public", table: "employee_ledger_entries" } as never, () => void refresh()).subscribe();
  } else setEntries(loadLocal());
}

export type EmployeePostInput = {
  staffId: string; staffName: string; kind: EmployeeEntryKind; amount: number; date?: string; period?: string; mode?: string; accountId?: string; storeId?: string; remarks?: string;
  /** Only for kind = adjustment. */
  direction?: "dr" | "cr";
};
const CASH_OUT: EmployeeEntryKind[] = ["salary_paid", "advance", "loan"];
const CATEGORY: Partial<Record<EmployeeEntryKind, string>> = { salary_paid: "Salary", advance: "Salary advance", loan: "Staff loan", repayment: "Loan / advance repayment" };

async function postEmployee(i: EmployeePostInput): Promise<boolean> {
  if (!(i.amount > 0)) return fail("employee_ledger_bad_amount");
  if (i.kind === "salary_due" && !i.period) return fail("employee_ledger_period_required");
  const date = i.date || todayIso();
  if (useDb && supabase) {
    const { error } = await supabase.rpc("employee_ledger_post", { p: {
      staff_id: i.staffId, kind: i.kind, amount: i.amount, date, period: i.period ?? "", mode: i.mode ?? "", account_id: i.accountId ?? "", store_id: i.storeId ?? "", remarks: i.remarks ?? "", direction: i.direction ?? "",
    } });
    if (error) return fail(error.message);
    await Promise.all([refresh(), refreshEntries()]);
    return true;
  }
  if (i.kind === "salary_due" && entries.some((e) => e.staffId === i.staffId && e.kind === "salary_due" && e.period === i.period && e.status === "posted")) return fail("employee_ledger_salary_exists");
  const id = nextLocalId();
  const cash = CASH_OUT.includes(i.kind) ? "out" : i.kind === "repayment" ? "in" : null;
  let accountEntryId = "";
  if (cash) {
    const row = await postEntry({
      kind: cash === "out" ? "payment_out" : "payment_in", direction: cash, amount: i.amount, mode: i.mode || "cash", party: i.staffName, refType: "employee", refId: i.staffId, refLabel: id,
      sourceKey: `el:${id}`, remarks: i.remarks, date, accountId: i.accountId, storeId: i.storeId || localStoreId, category: CATEGORY[i.kind],
    });
    if (!row) return fail("cash_bank_account_invalid");
    accountEntryId = row.id;
  }
  const direction: "dr" | "cr" = i.kind === "salary_due" || i.kind === "repayment" ? "cr" : i.kind === "adjustment" ? (i.direction ?? "dr") : "dr";
  setEntries([{
    id, staffId: i.staffId, date, kind: i.kind, direction, amount: i.amount, period: i.period ?? "", mode: cash ? (i.mode || "cash") : "", accountId: i.accountId ?? "", accountEntryId,
    storeId: i.storeId || localStoreId, remarks: i.remarks ?? "", status: "posted", voidReason: "", createdByName: actor, createdAt: new Date().toISOString(),
  }, ...entries]);
  saveLocal();
  return true;
}
async function voidEmployee(id: string, reason: string): Promise<boolean> {
  if (!reason.trim()) return fail("employee_ledger_reason_required");
  if (useDb && supabase) {
    const { error } = await supabase.rpc("employee_ledger_void", { p_id: id, p_reason: reason.trim() });
    if (error) return fail(error.message);
    await Promise.all([refresh(), refreshEntries()]);
    return true;
  }
  const e = entries.find((x) => x.id === id);
  if (!e || e.status === "void") return fail("employee_ledger_not_found");
  setEntries(entries.map((x) => (x.id === id ? { ...x, status: "void" as const, voidReason: reason.trim() } : x)));
  saveLocal();
  if (e.accountEntryId) await voidBySourceKey(`el:${id}`, `Employee ledger entry voided: ${reason.trim()}`);
  return true;
}

type Ctx = {
  ready: boolean; canView: boolean; canManage: boolean;
  entries: EmployeeEntry[];
  entriesOf: (staffId: string) => EmployeeEntry[];
  summaryOf: (staffId: string) => EmployeeSummary;
  post: (i: EmployeePostInput) => Promise<boolean>;
  voidEntry: (id: string, reason: string) => Promise<boolean>;
};
const EmployeeLedgerCtx = createContext<Ctx | null>(null);

export function EmployeeLedgerProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemoMode, can } = usePermissions();
  const { activeStoreId, stores } = useStoreContext();
  const { balanceOf, accounts } = useCashBank();
  const all = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => entries, () => entries);
  const dbOn = isSupabaseConfigured && !!supabase && !isDemoMode && !!currentUser;
  const canView = allow(can, CAP.employeeLedger.view);
  const canManage = allow(can, CAP.employeeLedger.manage);
  const who = currentUser?.name ?? "";
  const userKey = currentUser?.id ?? "";
  const home = activeStoreId ?? stores[0]?.id ?? "";
  useEffect(() => { configure({ useDb: dbOn, actor: who, userKey, storeId: home }); }, [dbOn, who, userKey, home]);

  const entriesOf = useCallback((id: string) => all.filter((e) => e.staffId === id), [all]);
  const summaryOf = useCallback((id: string) => employeeSummary(all.filter((e) => e.staffId === id)), [all]);
  const post = useCallback<Ctx["post"]>(async (i) => {
    if (CASH_OUT.includes(i.kind)) {
      const acc = i.accountId || accounts.find((a) => a.isCashInHand)?.id || "";
      if (acc && i.amount > balanceOf(acc) + 0.005) return fail("cash_bank_insufficient");
    }
    return postEmployee(i);
  }, [balanceOf, accounts]);
  const value = useMemo<Ctx>(() => ({ ready: true, canView, canManage, entries: all, entriesOf, summaryOf, post, voidEntry: voidEmployee }), [canView, canManage, all, entriesOf, summaryOf, post]);
  return <EmployeeLedgerCtx.Provider value={value}>{children}</EmployeeLedgerCtx.Provider>;
}
export function useEmployeeLedger(): Ctx {
  const c = useContext(EmployeeLedgerCtx);
  if (!c) throw new Error("useEmployeeLedger must be used inside EmployeeLedgerProvider");
  return c;
}
