"use client";
/* Employees → Employee Directory. Everyone who works for the company, CRM users and non-CRM staff, in one list with
   today's attendance beside each name. CRM users are clocked by their login; non-CRM employees are marked by hand on the
   Attendance page. Click a row to open the employee's page. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarCheck, Clock, UserCheck, UserPlus, Users, UserX } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { TableSearch } from "@/components/common/table-utility-bar";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { EmployeeForm } from "@/components/employees/employee-form";
import { StatusChip } from "@/components/employees/attendance-ui";
import { ToneChip } from "@/components/inventory/doc-ui";
import { useAttendanceData, inAttendance, isCrmTracked } from "@/lib/attendance-data";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { CAP, allow } from "@/lib/capabilities";
import { SALARY_TYPE_LABEL } from "@/lib/auth";
import type { TeamMember } from "@/lib/mock-data";
import { cn, formatINR } from "@/lib/utils";

type Tab = "all" | "crm" | "non_crm" | "inactive";
const fmtDay = (iso?: string) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

export default function EmployeeDirectoryPage() {
  const router = useRouter();
  const { team, getRoleById, can } = usePermissions();
  const { stores, canCrossBranch, getStore } = useStoreContext();
  const canAdd = allow(can, CAP.employees.add);
  const canSeeAttendance = allow(can, CAP.attendance.view);
  const [tab, setTab] = useState<Tab>("all");
  const [store, setStore] = useState("");
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const month = useMemo(() => new Date().toISOString().slice(0, 7), []);

  // A user without multi-store access sees the staff of their own stores only.
  const mine = useMemo(() => {
    const ids = new Set(stores.map((s) => s.id));
    return canCrossBranch || ids.size === 0 ? team : team.filter((m) => !m.branchId || ids.has(m.branchId));
  }, [team, stores, canCrossBranch]);
  const att = useAttendanceData(month, mine);
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const kindOf = (m: TeamMember) => (m.loginEnabled ? "crm" : "non_crm");
  const isInactive = (m: TeamMember) => m.status === "suspended";

  const counts = useMemo(() => ({
    all: mine.filter((m) => !isInactive(m)).length, crm: mine.filter((m) => !isInactive(m) && kindOf(m) === "crm").length,
    non_crm: mine.filter((m) => !isInactive(m) && kindOf(m) === "non_crm").length, inactive: mine.filter(isInactive).length,
  }), [mine]);
  const today = (m: TeamMember) => att.daysOf(m).find((d) => d.date === att.today);
  const present = canSeeAttendance ? mine.filter((m) => !isInactive(m) && inAttendance(m)).filter((m) => { const t = today(m); return t && (t.live || t.kind === "present" || t.kind === "half_day"); }).length : 0;
  const toMark = canSeeAttendance ? mine.filter((m) => !isInactive(m) && inAttendance(m) && !isCrmTracked(m)).filter((m) => { const t = today(m); return t && (t.kind === "today_pending" || t.kind === "not_marked") && !att.markOf(m.id, att.today); }).length : 0;

  const q = query.trim().toLowerCase();
  const rows = useMemo(() => mine.filter((m) => {
    if (tab === "inactive" ? !isInactive(m) : isInactive(m)) return false;
    if (tab === "crm" && kindOf(m) !== "crm") return false;
    if (tab === "non_crm" && kindOf(m) !== "non_crm") return false;
    if (store && m.branchId !== store) return false;
    if (q && ![m.name, m.employeeCode, m.designation, m.department, m.phone, m.email, m.branch].join(" ").toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name)), [mine, tab, store, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (m: TeamMember) => router.push(`/employees/directory/${encodeURIComponent(m.id)}`);
  const cols: InvColumn<TeamMember>[] = [
    { key: "n", pct: 25, header: "Employee", align: "left", render: (m) => (
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={m.name} size={36} />
        <div className="min-w-0"><p className="truncate font-semibold">{m.name}</p><p className="truncate text-[11.5px] text-muted-foreground">{[m.employeeCode, m.designation || getRoleById(m.roleId)?.label].filter(Boolean).join(" · ")}</p></div>
      </div>) },
    { key: "t", pct: 10, header: "Type", align: "center", render: (m) => <ToneChip tone={isInactive(m) ? "neutral" : m.loginEnabled ? "info" : "violet"} label={isInactive(m) ? "Inactive" : m.loginEnabled ? "CRM user" : "Non-CRM"} /> },
    { key: "s", pct: 14, header: "Store", align: "center", render: (m) => { const s = getStore(m.branchId)?.name || m.branch; return s ? <span title={s} className="inline-flex max-w-full items-center rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20"><span className="truncate">{s}</span></span> : <span className="text-muted-foreground">—</span>; } },
    { key: "d", pct: 12, header: "Department", align: "center", render: (m) => <span className="block truncate text-muted-foreground" title={m.department}>{m.department || "—"}</span> },
    ...(canSeeAttendance ? [
      { key: "a", pct: 15, header: "Today", align: "center" as const, render: (m: TeamMember) => {
        if (!inAttendance(m)) return <span className="text-[12px] text-muted-foreground">{isInactive(m) ? "—" : "Not tracked"}</span>;
        const t = today(m);
        return t ? <StatusChip r={t} tz={att.tz} /> : <span className="text-muted-foreground">—</span>;
      } },
      { key: "m", pct: 12, header: "This month", align: "center" as const, render: (m: TeamMember) => {
        if (!inAttendance(m)) return <span className="text-muted-foreground">—</span>;
        const s = att.summaryOf(m);
        return <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] tabular-nums" title={`${s.present + s.halfDays * 0.5} present, ${s.absent + s.short} absent, ${s.lateCount} late`}><span className="rounded-full bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200">{s.present + s.halfDays * 0.5} P</span><span className={cn("rounded-full px-2 py-0.5 font-bold ring-1 ring-inset", s.absent + s.short > 0 ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-zinc-100 text-zinc-500 ring-zinc-200")}>{s.absent + s.short} A</span></span>;
      } },
    ] : []),
    { key: "sal", pct: 12, header: "Salary", align: "center", render: (m) => m.salaryAmount ? <div className="leading-tight"><p className="whitespace-nowrap font-semibold tabular-nums">{formatINR(m.salaryAmount)}</p><p className="text-[11px] text-muted-foreground">{SALARY_TYPE_LABEL[m.salaryType ?? "monthly"]}</p></div> : <span className="text-muted-foreground">—</span> },
    { key: "j", pct: 10, header: "Joined", align: "center", render: (m) => <span className="whitespace-nowrap text-muted-foreground">{fmtDay(m.joiningDate)}</span> },
  ];

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={Users} title="Employee Directory" subtitle="Everyone who works for you, CRM users and non-CRM staff, with today's attendance"
        hint="CRM users are clocked by their login: signing in starts the day, signing out ends it, breaks come off and time with the app closed never counts. Non-CRM employees have no login, so their attendance is marked by hand on the Attendance page."
        actions={<>
          {canSeeAttendance && <Link href="/employees/attendance"><Button variant="outline" className="gap-2"><CalendarCheck className="h-4 w-4" />Attendance</Button></Link>}
          {canAdd && <Button className="gap-2" onClick={() => { setEditing(null); setFormOpen(true); }}><UserPlus className="h-4 w-4" />Add employee</Button>}
        </>} />
      <div className={cn("grid grid-cols-2 gap-3", canSeeAttendance ? "lg:grid-cols-5" : "lg:grid-cols-3")}>
        <InvKpi label="Employees" value={counts.all} icon={Users} tone="brand" hint={counts.inactive ? `${counts.inactive} inactive` : "All active"} />
        <InvKpi label="CRM users" value={counts.crm} icon={UserCheck} tone="sky" hint="Clocked by login" />
        <InvKpi label="Non-CRM staff" value={counts.non_crm} icon={UserX} tone="violet" hint="Marked by hand" />
        {canSeeAttendance && <InvKpi label="Present today" value={present} icon={Clock} tone="emerald" hint="Working now or marked present" />}
        {canSeeAttendance && <InvKpi label="Still to mark" value={toMark} icon={CalendarCheck} tone={toMark ? "amber" : "emerald"} hint={toMark ? "Non-CRM staff, today" : "Nobody waiting"} />}
      </div>
      <div className="flex shrink-0 flex-nowrap items-center gap-2">
        <StatusTabs<Tab> value={tab} onChange={setTab} options={[
          { value: "all", label: `All (${counts.all})` }, { value: "crm", label: `CRM users (${counts.crm})` }, { value: "non_crm", label: `Non-CRM (${counts.non_crm})` },
          ...(counts.inactive ? [{ value: "inactive" as Tab, label: `Inactive (${counts.inactive})` }] : []),
        ]} />
        <div className="min-w-0 flex-1" />
        {liveStores.length > 1 && <Select className="h-[34px] w-44 shrink-0" value={store} onChange={(e) => setStore(e.target.value)} options={[{ label: "All stores", value: "" }, ...liveStores.map((s) => ({ label: s.name, value: s.id }))]} placeholder="All stores" />}
        <TableSearch value={query} onChange={setQuery} className="w-64 shrink-0" placeholder="Search…" animatedPrefix="Search by " animatedWords={["name", "code", "designation", "phone"]} />
      </div>
      <InvTable fill minWidth={canSeeAttendance ? 1040 : 820} columns={cols} rows={rows} rowKey={(m) => m.id} onRowClick={open} itemLabel="employee" resetKey={`${tab}${store}${query}`}
        emptyTitle="No employees found" emptyHint={canAdd ? "Add an employee to start. CRM users are clocked by their login; non-CRM staff are marked by hand." : "Nobody matches these filters."} />
      <EmployeeForm open={formOpen} onClose={() => setFormOpen(false)} member={editing} />
    </div>
  );
}
