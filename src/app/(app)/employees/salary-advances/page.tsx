"use client";
/* Employees → Advances & Loans. Money given to employees before payday or as a loan, and what comes back. Every entry
   is on the employee's own ledger and in Cash & Bank (so the Daily Ledger shows it). Recover an advance by paying a
   lower salary, or record a repayment when the employee pays back. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, HandCoins, Landmark, Plus, Undo2, Users } from "lucide-react";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { EmployeeEntryForm, type EmployeeAction } from "@/components/ledger/employee-entry-form";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { Button } from "@/components/ui/button";
import { useEmployeeLedger } from "@/lib/employee-ledger";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { EMPLOYEE_KIND_LABEL, employeeSummary, sideBalance, type EmployeeEntry } from "@/lib/party-ledger";
import { cn, formatINR } from "@/lib/utils";

type Tab = "owing" | "entries";
const KINDS = new Set(["advance", "loan", "repayment"]);

export default function AdvancesAndLoansPage() {
  const router = useRouter();
  const { team } = usePermissions();
  const { entries, canView, canManage, ready } = useEmployeeLedger();
  const { getStore } = useStoreContext();
  const dateF = useInvDateFilter();
  const [tab, setTab] = useState<Tab>("owing");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<EmployeeAction | null>(null);
  const nameOf = (id: string) => team.find((m) => m.id === id)?.name ?? "Former employee";
  const q = query.trim().toLowerCase();
  const ledgerHref = (id: string) => `/employees/ledger/${encodeURIComponent(id)}`;

  const mine = useMemo(() => entries.filter((e) => KINDS.has(e.kind)), [entries]);
  const sum = (k: EmployeeEntry["kind"]) => mine.filter((e) => e.status === "posted" && e.kind === k).reduce((n, e) => n + e.amount, 0);
  const owing = useMemo(() => team.map((m) => ({ m, s: employeeSummary(entries.filter((e) => e.staffId === m.id)) }))
    .filter((r) => r.s.advances + r.s.loans > 0 && (!q || r.m.name.toLowerCase().includes(q))).sort((a, b) => b.s.balance - a.s.balance), [team, entries, q]);
  const rows = useMemo(() => mine.filter((e) => dateF.matches(`${e.date}T12:00:00`) && (!q || `${nameOf(e.staffId)} ${EMPLOYEE_KIND_LABEL[e.kind]} ${e.remarks}`.toLowerCase().includes(q))), [mine, dateF.matches, q, team]); // eslint-disable-line react-hooks/exhaustive-deps
  const outstanding = owing.reduce((n, r) => n + Math.max(r.s.balance, 0), 0);

  const owingCols: InvColumn<(typeof owing)[number]>[] = [
    { key: "n", pct: 26, header: "Employee", align: "left", render: (r) => <div className="min-w-0"><p className="truncate font-semibold">{r.m.name}</p><p className="truncate text-[11.5px] text-muted-foreground">{r.m.designation || r.m.branch}</p></div> },
    { key: "a", pct: 13, header: "Advances", align: "center", render: (r) => <span className="tabular-nums">{formatINR(r.s.advances)}</span> },
    { key: "l", pct: 13, header: "Loans", align: "center", render: (r) => <span className="tabular-nums">{formatINR(r.s.loans)}</span> },
    { key: "r", pct: 13, header: "Repaid", align: "center", render: (r) => <span className="tabular-nums text-emerald-700">{formatINR(r.s.repaid)}</span> },
    { key: "b", pct: 17, header: "Ledger balance", align: "center", render: (r) => <span className={cn("whitespace-nowrap font-bold tabular-nums", r.s.balance > 0 && "text-rose-600")}>{r.s.balance === 0 ? "Settled" : sideBalance(r.s.balance, "dr")}</span> },
    { key: "act", pct: 18, header: "Action", align: "center", render: (r) => (
      <div className="flex justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <Link href={ledgerHref(r.m.id)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-[12px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]"><BookOpen className="h-3.5 w-3.5" />Ledger</Link>
      </div>) },
  ];
  const entryCols: InvColumn<EmployeeEntry>[] = [
    { key: "d", pct: 11, header: "Date", align: "center", render: (e) => <span className={cn("whitespace-nowrap text-muted-foreground", e.status === "void" && "line-through")}>{fmtDate(`${e.date}T12:00:00`)}</span> },
    { key: "n", pct: 22, header: "Employee", align: "left", render: (e) => <Link href={ledgerHref(e.staffId)} onClick={(ev) => ev.stopPropagation()} className={cn("block truncate font-semibold text-[#4361EE] hover:underline", e.status === "void" && "line-through opacity-60")}>{nameOf(e.staffId)}</Link> },
    { key: "t", pct: 14, header: "Type", align: "center", render: (e) => <ToneChip tone={e.status === "void" ? "neutral" : e.kind === "repayment" ? "success" : e.kind === "loan" ? "violet" : "info"} label={EMPLOYEE_KIND_LABEL[e.kind]} /> },
    { key: "a", pct: 13, header: "Amount", align: "center", render: (e) => <span className={cn("whitespace-nowrap font-bold tabular-nums", e.kind === "repayment" ? "text-emerald-700" : "text-rose-600", e.status === "void" && "line-through opacity-50")}>{e.kind === "repayment" ? "+" : "−"}{formatINR(e.amount)}</span> },
    { key: "s", pct: 14, header: "Store", align: "center", render: (e) => { const s = getStore(e.storeId)?.name; return s ? <span title={s} className="inline-flex max-w-full items-center rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20"><span className="truncate">{s}</span></span> : <span className="text-muted-foreground">—</span>; } },
    { key: "r", pct: 26, header: "Notes", align: "left", render: (e) => <span className={cn("block truncate text-[12.5px]", e.status === "void" ? "text-rose-600" : "text-amber-700")} title={e.status === "void" ? `Void: ${e.voidReason}` : e.remarks}>{e.status === "void" ? `Void: ${e.voidReason}` : e.remarks || "—"}</span> },
  ];

  if (!canView) return <NoPermission title="Advances & Loans" subtitle="Ask an administrator for the Manage Payments permission." />;
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={HandCoins} title="Advances & Loans" subtitle="Money given to employees and what has come back. Every entry is on the employee's ledger and in Cash & Bank."
        hint="Give an advance or a loan from an account. Recover it by paying a lower salary on the Payroll page, or record a repayment here when the employee pays back. Each employee's ledger shows the running balance."
        actions={canManage ? <>
          <Button variant="outline" className="gap-2" onClick={() => setForm("repayment")}><Undo2 className="h-4 w-4" />Record repayment</Button>
          <Button className="gap-2" onClick={() => setForm("advance")}><Plus className="h-4 w-4" />Advance / loan</Button>
        </> : undefined} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <InvKpi label="Advances given" value={formatINR(sum("advance"))} icon={HandCoins} tone="brand" hint="All time" />
        <InvKpi label="Loans given" value={formatINR(sum("loan"))} icon={Landmark} tone="violet" hint="All time" />
        <InvKpi label="Repaid" value={formatINR(sum("repayment"))} icon={Undo2} tone="emerald" hint="Cash and bank repayments" />
        <InvKpi label="To recover" value={formatINR(outstanding)} icon={Users} tone={outstanding ? "amber" : "emerald"} hint={`${owing.filter((r) => r.s.balance > 0).length} employees owe`} />
      </div>
      <div className="flex flex-nowrap items-center gap-2">
        <StatusTabs<Tab> value={tab} onChange={setTab} options={[{ value: "owing", label: `By employee (${owing.length})` }, { value: "entries", label: `All entries (${rows.length})` }]} />
        {tab === "entries" && <div className="min-w-0 flex-1">{dateF.strip}</div>}
        {tab === "owing" && <div className="min-w-0 flex-1" />}
        <TableSearch value={query} onChange={setQuery} className="w-64 shrink-0" placeholder="Search…" animatedPrefix="Search by " animatedWords={["employee", "type", "notes"]} />
      </div>
      {tab === "owing"
        ? <InvTable fill minWidth={820} columns={owingCols} rows={owing} rowKey={(r) => r.m.id} onRowClick={(r) => router.push(ledgerHref(r.m.id))} itemLabel="employee" resetKey={`${tab}${query}`} emptyTitle={ready ? "No advances or loans yet" : "Loading…"} emptyHint="Give an advance or a loan and it will be tracked here." />
        : <InvTable fill minWidth={820} columns={entryCols} rows={rows} rowKey={(e) => e.id} onRowClick={(e) => router.push(ledgerHref(e.staffId))} itemLabel="entry" resetKey={`${tab}${query}${dateF.key}`} emptyTitle={ready ? "No entries in this period" : "Loading…"} />}
      {dateF.picker}
      <EmployeeEntryForm open={!!form} onClose={() => setForm(null)} action={form ?? "advance"} />
    </div>
  );
}
