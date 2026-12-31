"use client";
/* Employees → Payroll & Salary. Pay each employee's salary for a month. Every payment is written to the employee's
   own ledger AND to Cash & Bank (so the Daily Ledger shows it, store by store). The balance column is the ledger
   balance: Dr = advances / loans still to recover, Cr = salary still owed. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, BadgeIndianRupee, BookOpen, CheckCircle2, Wallet } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { EmployeeEntryForm, type EmployeeAction } from "@/components/ledger/employee-entry-form";
import { ToneChip } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvKpi, InvPageHeader } from "@/components/inventory/inv-ui";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { useEmployeeLedger } from "@/lib/employee-ledger";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { employeeSummary, monthLabel, sideBalance } from "@/lib/party-ledger";
import { useAttendanceData, inAttendance } from "@/lib/attendance-data";
import { suggestedPay } from "@/lib/attendance";
import { CAP, allow } from "@/lib/capabilities";
import type { TeamMember } from "@/lib/mock-data";
import { cn, formatINR } from "@/lib/utils";

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export default function PayrollPage() {
  const router = useRouter();
  const { team, getRoleById, can } = usePermissions();
  const { entries, canView, canManage, ready } = useEmployeeLedger();
  const { getStore } = useStoreContext();
  const [month, setMonth] = useState(monthKey(new Date()));
  const [query, setQuery] = useState("");
  const [pay, setPay] = useState<{ id: string; action: EmployeeAction } | null>(null);
  const canAtt = allow(can, CAP.attendance.view);
  const att = useAttendanceData(month, team);
  const months = useMemo(() => { const n = new Date(); return Array.from({ length: 15 }, (_, i) => { const d = new Date(n.getFullYear(), n.getMonth() + 1 - i, 1); return { value: monthKey(d), label: monthLabel(monthKey(d)) }; }); }, []);

  type Row = { m: TeamMember; salary: number; balance: number; due: number; paid: number };
  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    return team.filter((m) => (m.salaryAmount ?? 0) > 0 || entries.some((e) => e.staffId === m.id))
      .filter((m) => !q || `${m.name} ${m.designation ?? ""} ${m.branch}`.toLowerCase().includes(q))
      .map((m) => {
        const mine = entries.filter((e) => e.staffId === m.id);
        const inMonth = mine.filter((e) => e.status === "posted" && e.period === month);
        return { m, salary: m.salaryAmount ?? 0, balance: employeeSummary(mine).balance, due: inMonth.filter((e) => e.kind === "salary_due").reduce((n, e) => n + e.amount, 0), paid: inMonth.filter((e) => e.kind === "salary_paid").reduce((n, e) => n + e.amount, 0) };
      });
  }, [team, entries, month, query]);
  const kpi = {
    salary: rows.reduce((n, r) => n + r.salary, 0), paid: rows.reduce((n, r) => n + r.paid, 0),
    recover: rows.reduce((n, r) => n + Math.max(r.balance, 0), 0), owed: rows.reduce((n, r) => n + Math.max(-r.balance, 0), 0),
  };
  const payer = pay ? team.find((m) => m.id === pay.id) : undefined;
  const suggestion = canAtt && payer && inAttendance(payer) ? suggestedPay({ type: payer.salaryType, amount: payer.salaryAmount ?? 0, summary: att.summaryOf(payer) }) : null;
  const ledgerHref = (id: string) => `/employees/ledger/${encodeURIComponent(id)}`;

  const cols: InvColumn<Row>[] = [
    { key: "n", pct: 24, header: "Employee", align: "left", render: (r) => <div className="min-w-0"><p className="truncate font-semibold">{r.m.name}</p><p className="truncate text-[11.5px] text-muted-foreground">{r.m.designation || r.m.department || getRoleById(r.m.roleId)?.label || "Staff"}</p></div> },
    { key: "s", pct: 14, header: "Store", align: "center", render: (r) => { const s = getStore(r.m.branchId)?.name || r.m.branch; return s ? <span title={s} className="inline-flex max-w-full items-center rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20"><span className="truncate">{s}</span></span> : <span className="text-muted-foreground">—</span>; } },
    { key: "g", pct: 12, header: "Monthly salary", align: "center", render: (r) => <span className="whitespace-nowrap tabular-nums">{formatINR(r.salary)}</span> },
    ...(canAtt ? [{ key: "att", pct: 13, header: "Attendance", align: "center" as const, render: (r: Row) => {
      if (!inAttendance(r.m)) return <span className="text-muted-foreground">—</span>;
      const s = att.summaryOf(r.m);
      return <span title={`${s.present} present, ${s.halfDays} half, ${s.absent + s.short} absent, ${s.leave} leave, ${s.holidays} holidays, ${s.weekOffs} week offs`} className="whitespace-nowrap text-[12.5px] tabular-nums"><b>{s.payableDays}</b><span className="text-muted-foreground"> / {s.days} days</span></span>;
    } }] : []),
    { key: "b", pct: 17, header: "Ledger balance", align: "center", render: (r) => <span className={cn("whitespace-nowrap font-bold tabular-nums", r.balance > 0 && "text-rose-600", r.balance < 0 && "text-sky-700")}>{r.balance === 0 ? "—" : sideBalance(r.balance, "dr")}</span> },
    { key: "p", pct: 14, header: monthLabel(month), align: "center", render: (r) => r.paid > 0 ? <ToneChip tone="success" label={`Paid ${formatINR(r.paid)}`} /> : r.due > 0 ? <ToneChip tone="warning" label="Booked, unpaid" /> : <ToneChip tone="neutral" label="Not booked" /> },
    { key: "a", pct: 19, header: "Action", align: "center", render: (r) => (
      <div className="flex justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <Link href={ledgerHref(r.m.id)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[12px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]"><BookOpen className="h-3.5 w-3.5" />Ledger</Link>
        {canManage && <Button size="sm" variant={r.paid > 0 ? "outline" : "primary"} onClick={() => setPay({ id: r.m.id, action: "pay_salary" })}>{r.paid > 0 ? "Pay more" : "Pay"}</Button>}
      </div>) },
  ];

  if (!canView) return <NoPermission title="Payroll & Salary" subtitle="Ask an administrator for the Manage Payments permission." />;
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={BadgeIndianRupee} title="Payroll & Salary" subtitle="Pay salaries from Cash & Bank. Each payment lands on the employee's ledger and the Daily Ledger."
        hint="Pick a month and press Pay. If the month's salary is not booked yet it is booked first, then paid from the account you choose. Advances and loans can be recovered by paying less; the employee ledger shows the balance." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InvKpi label="Salary for the month" value={formatINR(kpi.salary)} icon={BadgeIndianRupee} tone="brand" hint={`${rows.length} employees`} />
        <InvKpi label="Paid this month" value={formatINR(kpi.paid)} icon={CheckCircle2} tone="emerald" hint={monthLabel(month)} />
        <InvKpi label="To recover (Dr)" value={formatINR(kpi.recover)} icon={AlertCircle} tone={kpi.recover ? "amber" : "emerald"} hint="Advances & loans outstanding" />
        <InvKpi label="Salary owed (Cr)" value={formatINR(kpi.owed)} icon={Wallet} tone="sky" hint="Booked, not yet paid out" />
      </div>
      <div className="flex flex-nowrap items-center gap-2">
        <div className="w-56 shrink-0"><Select className="h-[34px]" value={month} onChange={(e) => setMonth(e.target.value)} options={months} /></div>
        <div className="min-w-0 flex-1" />
        <TableSearch value={query} onChange={setQuery} className="w-72 shrink-0" placeholder="Search…" animatedPrefix="Search by " animatedWords={["employee", "designation", "store"]} />
      </div>
      <InvTable fill minWidth={900} columns={cols} rows={rows} rowKey={(r) => r.m.id} onRowClick={(r) => router.push(ledgerHref(r.m.id))} itemLabel="employee" resetKey={`${month}${query}`}
        emptyTitle={ready ? "No employees with a salary" : "Loading…"} emptyHint="Add a salary to an employee in Roles & Permissions to pay it here." />
      <EmployeeEntryForm open={!!pay} onClose={() => setPay(null)} staffId={pay?.id} action={pay?.action ?? "pay_salary"} month={month} suggestion={suggestion} />
    </div>
  );
}
