"use client";
/* Employees → one employee. Profile, pay, shift rules and the month's attendance (calendar + day log), with the
   employee ledger one click away. View-detail-pages standard: DetailHero, SummaryCards, DetailSections, PinnedRail.
   CRM users show their login / logout times automatically; for a non-CRM employee the days are marked here by hand. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { BadgeIndianRupee, BookOpen, CalendarCheck, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, KeyRound, Pencil, ShieldCheck, UserRound } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { NoPermission } from "@/components/common/no-permission";
import { PinnedRail } from "@/components/common/pinned-rail";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmployeeForm } from "@/components/employees/employee-form";
import { GridCell, StatusChip, TONE_CLASS } from "@/components/employees/attendance-ui";
import { MarkAttendanceDialog } from "@/components/employees/mark-attendance-dialog";
import { useAttendanceData, inAttendance, isCrmTracked, rulesOf } from "@/lib/attendance-data";
import { useEmployeeLedger } from "@/lib/employee-ledger";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { CAP, allow } from "@/lib/capabilities";
import { SALARY_TYPE_LABEL } from "@/lib/auth";
import { STATUS_LABEL, STATUS_TONE, WEEKDAYS, suggestedPay, weekdayOf, type DayKind } from "@/lib/attendance";
import { formatClock, formatHHmm } from "@/lib/time-format";
import { formatHm } from "@/lib/work-session";
import { cn, formatINR } from "@/lib/utils";

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthTitle = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const shiftMonth = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return monthKey(new Date(y, mo - 1 + n, 1)); };
const fmtDay = (iso?: string) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const LEGEND: DayKind[] = ["present", "half_day", "absent", "leave", "holiday", "week_off", "not_marked"];

export default function EmployeeProfilePage() {
  const { id } = useParams<{ id: string }>();
  const staffId = decodeURIComponent(id);
  const { team, can, getRoleById } = usePermissions();
  const { getStore } = useStoreContext();
  const { summaryOf: ledgerSummary, canView: canViewLedger } = useEmployeeLedger();
  const canEdit = allow(can, CAP.employees.edit);
  const canViewAtt = allow(can, CAP.attendance.view), canMark = allow(can, CAP.attendance.mark);
  const [month, setMonth] = useState(monthKey(new Date()));
  const [editOpen, setEditOpen] = useState(false);
  const [markDate, setMarkDate] = useState<string | null>(null);
  const person = team.find((m) => m.id === staffId);
  const one = useMemo(() => (person ? [person] : []), [person]);
  const att = useAttendanceData(month, one);

  const results = useMemo(() => (person ? att.daysOf(person) : []), [person, att]); // eslint-disable-line react-hooks/exhaustive-deps
  const sum = person ? att.summaryOf(person) : null;
  const rules = person ? rulesOf(person) : null;
  const tracked = person ? inAttendance(person) : false;
  const crm = person ? isCrmTracked(person) : false;
  const led = person ? ledgerSummary(person.id) : null;

  if (!person) return <div className="space-y-4"><BackPill href="/employees/directory" label="Back" /><p className="py-16 text-center text-muted-foreground">This employee doesn&apos;t exist or you don&apos;t have access to them.</p></div>;
  const store = getStore(person.branchId)?.name || person.branch;
  const roleLabel = getRoleById(person.roleId)?.label ?? "";
  const pay = sum ? suggestedPay({ type: person.salaryType, amount: person.salaryAmount ?? 0, summary: sum }) : null;
  const first = att.days[0];
  const lead = weekdayOf(first);
  const log = [...results].filter((r) => r.date <= att.today).reverse();

  return (
    <div className="space-y-6">
      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <BackPill href="/employees/directory" label="Back" />
            <Avatar name={person.name} size={60} />
            <div className="min-w-0">
              <h1 className="font-display text-xl font-extrabold leading-tight text-foreground sm:text-2xl">{person.name}</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{[person.employeeCode, person.designation || roleLabel, person.department].filter(Boolean).join(" · ") || "Employee"}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", person.loginEnabled ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-violet-50 text-violet-700 ring-violet-200")}>{person.loginEnabled ? "CRM user" : "Non-CRM employee"}</span>
                {store && <span className="rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20">{store}</span>}
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", person.status === "suspended" ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>{person.status === "suspended" ? "Inactive" : "Active"}</span>
                {!tracked && <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground ring-1 ring-inset ring-border">Not in attendance</span>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            {canViewLedger && <Link href={`/employees/ledger/${encodeURIComponent(person.id)}`}><Button size="sm" variant="outline" className="gap-1.5 rounded-full"><BookOpen className="h-3.5 w-3.5" />Ledger</Button></Link>}
            {canEdit && <Button size="sm" className="gap-1.5 rounded-full" onClick={() => setEditOpen(true)}><Pencil className="h-3.5 w-3.5" />Edit</Button>}
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label={`Present · ${monthTitle(month).split(" ")[0]}`} value={canViewAtt && tracked && sum ? sum.present + sum.halfDays * 0.5 : "—"} tone="text-emerald-700" />
          <SummaryCard label="Absent" value={canViewAtt && tracked && sum ? sum.absent + sum.short : "—"} tone={sum && sum.absent + sum.short > 0 ? "text-rose-600" : undefined} />
          <SummaryCard label="Late" value={canViewAtt && tracked && sum ? sum.lateCount : "—"} />
          <SummaryCard label="Hours worked" value={canViewAtt && tracked && sum ? formatHm(sum.netMs) : "—"} />
          <SummaryCard label={person.salaryType ? SALARY_TYPE_LABEL[person.salaryType] : "Salary"} value={person.salaryAmount ? formatINR(person.salaryAmount) : "—"} />
          <SummaryCard label={led && led.balance < 0 ? "Salary owed" : "To recover"} value={canViewLedger && led ? formatINR(Math.abs(led.balance)) : "—"} tone={led && led.balance > 0 ? "text-rose-600" : undefined} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {canViewAtt && tracked && (
            <DetailSection id="attendance" icon={CalendarDays} title="Attendance" accent="emerald" delay={0.04}
              action={<div className="flex items-center gap-1">
                <button type="button" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))} className="grid h-7 w-7 place-items-center rounded-full border border-border hover:bg-muted"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-[120px] text-center text-[12.5px] font-bold">{monthTitle(month)}</span>
                <button type="button" aria-label="Next month" disabled={month >= monthKey(new Date())} onClick={() => setMonth(shiftMonth(month, 1))} className="grid h-7 w-7 place-items-center rounded-full border border-border hover:bg-muted disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
              </div>}>
              <p className="mb-3 text-[12.5px] text-muted-foreground">{crm ? "Clocked automatically from login to logout. Click a day to override it by hand." : "Nobody is logged in for this employee, so each day is marked by hand. Click a day to mark it."}</p>
              <div className="grid grid-cols-7 gap-1.5 text-center">
                {WEEKDAYS.map((d) => <div key={d} className="pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{d}</div>)}
                {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
                {results.map((r) => (
                  <div key={r.date} className="min-w-0">
                    <p className={cn("text-[10px] tabular-nums", r.date === att.today ? "font-extrabold text-[#4361EE]" : "text-muted-foreground")}>{Number(r.date.slice(8))}</p>
                    <GridCell r={r} selected={r.date === att.today} onClick={canMark && r.kind !== "not_joined" ? () => setMarkDate(r.date) : undefined} title={`${fmtDay(r.date)}: ${STATUS_LABEL[r.kind]}${r.holidayName ? ` (${r.holidayName})` : ""}`} />
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground">
                {LEGEND.map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className={cn("h-3 w-3 rounded ring-1 ring-inset", TONE_CLASS[STATUS_TONE[k]])} />{STATUS_LABEL[k]}</span>)}
                <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />Late</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#4361EE]" />Marked by hand</span>
              </div>
              {sum && (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[{ l: "Paid days", v: sum.payableDays }, { l: "Working days", v: sum.workingDays }, { l: "Leave", v: sum.leave }, { l: "Not marked", v: sum.notMarked }].map((c) => (
                    <div key={c.l} className="rounded-xl border border-border px-3 py-2"><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{c.l}</p><p className="text-[15px] font-bold tabular-nums">{c.v}</p></div>
                  ))}
                </div>
              )}
            </DetailSection>
          )}
          {canViewAtt && tracked && (
            <DetailSection id="log" icon={ClipboardList} title="Day log" accent="blue" delay={0.08}>
              <div className="max-h-[420px] overflow-auto rounded-xl border border-border rox-grid-scroll">
                <table className="w-full min-w-[640px] text-[13px]">
                  <thead className="sticky top-0 z-10 bg-[#EEF1FD] text-[#4361EE]"><tr className="text-[10px] font-semibold uppercase tracking-wider">
                    <th className="px-3 py-2.5 text-left">Date</th><th className="px-3 py-2.5 text-center">Status</th><th className="px-3 py-2.5 text-center">In</th><th className="px-3 py-2.5 text-center">Out</th>
                    <th className="px-3 py-2.5 text-center">Hours</th><th className="px-3 py-2.5 text-left">Notes</th>{canMark && <th className="px-3 py-2.5" />}
                  </tr></thead>
                  <tbody>
                    {log.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">Nothing recorded yet this month.</td></tr>}
                    {log.map((r) => (
                      <tr key={r.date} className="border-t border-border hover:bg-muted/30">
                        <td className="whitespace-nowrap px-3 py-2.5"><span className="font-semibold">{fmtDay(r.date)}</span> <span className="text-muted-foreground">{WEEKDAYS[weekdayOf(r.date)]}</span></td>
                        <td className="px-3 py-2.5 text-center"><StatusChip r={r} tz={att.tz} compact /></td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center tabular-nums">{r.firstInMs ? formatClock(r.firstInMs, { timeZone: att.tz }) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center tabular-nums">{r.live ? <span className="font-semibold text-emerald-700">Working</span> : r.lastOutMs ? formatClock(r.lastOutMs, { timeZone: att.tz }) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center font-semibold tabular-nums">{r.netMs ? formatHm(r.netMs) : "—"}</td>
                        <td className="max-w-[220px] truncate px-3 py-2.5 text-[12.5px]" title={r.note || r.holidayName}>
                          {r.late && <span className="mr-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">Late {r.lateMin}m</span>}
                          {r.source === "manual" && <span className="mr-1.5 rounded-full bg-[#EEF1FD] px-2 py-0.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20">By hand</span>}
                          {r.extra && <span className="mr-1.5 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-200">Extra day</span>}
                          <span className="text-amber-700">{r.note || r.holidayName}</span>
                        </td>
                        {canMark && <td className="px-3 py-2.5 text-center">{r.kind !== "not_joined" && <button className="text-[12px] font-semibold text-[#4361EE] hover:underline" onClick={() => setMarkDate(r.date)}>{r.source === "manual" ? "Edit" : "Mark"}</button>}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </DetailSection>
          )}
          <DetailSection id="profile" icon={UserRound} title="Profile" accent="indigo" delay={0.12}>
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Employee code" value={person.employeeCode || "—"} />
              <DetailField label="Joined" value={fmtDay(person.joiningDate)} />
              <DetailField label="Phone" value={person.phone || "—"} />
              <DetailField label="Email" value={person.email || "—"} />
              <DetailField label="Date of birth" value={fmtDay(person.dateOfBirth)} />
              <DetailField label="Emergency contact" value={person.emergencyContact || "—"} />
              <DetailField label="Store" value={store || "—"} />
              <DetailField label="Job role" value={roleLabel || "—"} />
              <DetailField label="Department" value={person.department || "—"} />
              <DetailField label="Designation" value={person.designation || "—"} />
              <div className="sm:col-span-2"><DetailField label="Address" value={person.address || "—"} /></div>
            </div>
          </DetailSection>
          {rules && (
            <DetailSection id="rules" icon={CalendarCheck} title="Shift & attendance rules" accent="amber" delay={0.16}>
              <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                <DetailField label="Shift" value={`${formatHHmm(rules.start)} to ${formatHHmm(rules.end)}`} />
                <DetailField label="Weekly off" value={rules.weekOff.length ? rules.weekOff.map((d) => WEEKDAYS[d]).join(", ") : "None"} />
                <DetailField label="Late after" value={`${rules.graceMin} min past shift start`} />
                <DetailField label="Counted in attendance" value={tracked ? (crm ? "Yes, clocked by CRM login" : "Yes, marked by hand") : "No"} />
                <DetailField label="Full day" value={`${rules.fullDayMin / 60} hours worked`} />
                <DetailField label="Half day" value={`${rules.halfDayMin / 60} hours worked`} />
              </div>
            </DetailSection>
          )}
        </div>

        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Today</h3>
            <div className="mt-3 flex items-center justify-between">
              {canViewAtt && tracked ? (results.find((r) => r.date === att.today) ? <StatusChip r={results.find((r) => r.date === att.today)!} tz={att.tz} /> : <span className="text-muted-foreground">—</span>) : <span className="text-[13px] text-muted-foreground">Not tracked</span>}
              {canMark && tracked && <Button size="sm" variant="outline" className="rounded-full" onClick={() => setMarkDate(att.today)}>Mark today</Button>}
            </div>
            {pay && canViewAtt && (
              <div className="mt-4 border-t border-border pt-3 text-[12.5px]">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{monthTitle(month)} pay from attendance</p>
                <p className="mt-1 text-lg font-extrabold tabular-nums">{formatINR(pay.amount)}</p>
                <p className="text-muted-foreground">{pay.basis}</p>
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Access</h3>
            <div className="mt-3 space-y-2 text-[13px]">
              <p className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-[#4361EE]" />{person.loginEnabled ? "CRM login enabled" : "No CRM login"}</p>
              <p className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#4361EE]" />{roleLabel || "No role"}</p>
              {person.lastLogin && <p className="text-[12px] text-muted-foreground">Last login {new Date(person.lastLogin).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>}
            </div>
            {canEdit && !person.loginEnabled && <Button size="sm" variant="outline" className="mt-3 w-full rounded-full" onClick={() => setEditOpen(true)}>Give CRM login</Button>}
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick actions</h3>
            <div className="mt-3 space-y-2.5">
              {[
                ...(canViewAtt ? [{ icon: CalendarCheck, t: "Attendance sheet", s: "Everyone, day by day", href: "/employees/attendance" }] : []),
                ...(canViewLedger ? [{ icon: BookOpen, t: "Employee ledger", s: "Salary, advances and loans", href: `/employees/ledger/${encodeURIComponent(person.id)}` }] : []),
                ...(allow(can, ["manage_payments"]) ? [{ icon: BadgeIndianRupee, t: "Payroll", s: "Pay this month's salary", href: "/employees/payroll" }] : []),
              ].map((a) => (
                <Link key={a.t} href={a.href} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><a.icon className="h-4 w-4" /></span>
                  <span><span className="block text-[13px] font-semibold">{a.t}</span><span className="block text-[11.5px] text-muted-foreground">{a.s}</span></span>
                </Link>
              ))}
            </div>
          </div>
        </PinnedRail>
      </div>

      <EmployeeForm open={editOpen} onClose={() => setEditOpen(false)} member={person} />
      <MarkAttendanceDialog open={!!markDate} onClose={() => setMarkDate(null)} member={person} date={markDate ?? att.today} att={att} />
    </div>
  );
}
