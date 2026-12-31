"use client";
/* Employees → Attendance.
   DAY: one date, everyone, the people who need attention first (still to mark, absent, late), with in / out / hours and one-click marks.
   MONTH: every employee × every day on one sheet; the totals sit beside the name so they never scroll away.
   CRM users are clocked by their login and logout; non-CRM employees (and any correction) are marked by hand. A hand mark wins.
   Holidays and weekly offs are paid. Data: lib/attendance-data.ts. Rules: lib/attendance.ts. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarCheck, CalendarDays, CalendarOff, ChevronLeft, ChevronRight, Clock, Download, Timer, Trash2, UserCheck, UserX } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Select, Input, Label } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { TableSearch } from "@/components/common/table-utility-bar";
import { NoPermission } from "@/components/common/no-permission";
import { InvKpi, InvPageHeader, StatusTabs } from "@/components/inventory/inv-ui";
import { SheetCell, StatusChip, TONE_CLASS } from "@/components/employees/attendance-ui";
import { MarkAttendanceDialog } from "@/components/employees/mark-attendance-dialog";
import { useAttendanceData, inAttendance, isCrmTracked, rulesOf } from "@/lib/attendance-data";
import { STATUS_LABEL, STATUS_TONE, WEEKDAYS, addDays, weekdayOf, type AttStatus, type DayKind, type DayResult } from "@/lib/attendance";
import { isoToDay } from "@/lib/cash-bank";
import { downloadXLSX } from "@/lib/csv-utils";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { CAP, allow } from "@/lib/capabilities";
import { formatClock, formatHHmm } from "@/lib/time-format";
import type { TeamMember } from "@/lib/mock-data";
import { formatHm } from "@/lib/work-session";
import { cn } from "@/lib/utils";

type View = "day" | "month"; type Kind = "all" | "crm" | "non_crm";
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthTitle = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const shiftMonth = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return monthKey(new Date(y, mo - 1 + n, 1)); };
const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const LEGEND: DayKind[] = ["present", "half_day", "absent", "leave", "holiday", "week_off", "not_marked"];
/** Who to look at first: non-CRM staff nobody has marked, then absent, then late, then CRM users not in yet, then everyone else. */
const attention = (r: DayResult, crm: boolean): number => (!crm && (r.kind === "not_marked" || r.kind === "today_pending") ? 0 : r.kind === "absent" || r.kind === "short" ? 1 : r.late ? 2 : r.kind === "today_pending" ? 3 : r.live ? 4 : 5);
const QUICK: { s: AttStatus; label: string }[] = [{ s: "present", label: "Present" }, { s: "half_day", label: "Half" }, { s: "absent", label: "Absent" }, { s: "leave", label: "Leave" }];

export default function AttendancePage() {
  const { team, can } = usePermissions();
  const { stores, canCrossBranch, getStore } = useStoreContext();
  const canView = allow(can, CAP.attendance.view), canMark = allow(can, CAP.attendance.mark);
  const [view, setView] = useState<View>("day");
  const [month, setMonth] = useState(monthKey(new Date()));
  const [dayPick, setDayPick] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("all");
  const [store, setStore] = useState(""); const [query, setQuery] = useState("");
  const [cell, setCell] = useState<{ id: string; date: string } | null>(null);
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Without multi-store access, only the staff of the user's own stores.
  const mine = useMemo(() => {
    const ids = new Set(stores.map((s) => s.id));
    return (canCrossBranch || ids.size === 0 ? team : team.filter((m) => !m.branchId || ids.has(m.branchId))).filter(inAttendance);
  }, [team, stores, canCrossBranch]);
  const att = useAttendanceData(month, mine);
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const isCurrent = month === monthKey(new Date());
  const day = dayPick && dayPick.startsWith(month) ? dayPick : isCurrent ? att.today : `${month}-01`;
  const q = query.trim().toLowerCase();
  const people = useMemo(() => mine
    .filter((m) => (kind === "all" || (kind === "crm") === isCrmTracked(m)) && (!store || m.branchId === store) && (!q || [m.name, m.employeeCode, m.designation, m.department].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name)), [mine, kind, store, q]);
  const resultOn = (m: TeamMember, date: string) => att.daysOf(m).find((d) => d.date === date);

  // The day view, ordered by what needs attention.
  const dayRows = useMemo(() => people.map((m) => ({ m, r: resultOn(m, day) })).filter((x): x is { m: TeamMember; r: DayResult } => !!x.r && x.r.kind !== "not_joined")
    .sort((a, b) => attention(a.r, isCrmTracked(a.m)) - attention(b.r, isCrmTracked(b.m)) || a.m.name.localeCompare(b.m.name)), [people, att, day]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (f: (r: DayResult, m: TeamMember) => boolean) => dayRows.filter((x) => f(x.r, x.m)).length;
  const present = count((r) => r.live || r.kind === "present" || r.kind === "half_day");
  const absent = count((r) => r.kind === "absent" || r.kind === "short");
  const onLeave = count((r) => r.kind === "leave");
  const late = count((r) => r.late);
  const waiting = dayRows.filter(({ m, r }) => !isCrmTracked(m) && !att.markOf(m.id, day) && (r.kind === "today_pending" || r.kind === "not_marked") && day <= att.today);

  async function markWaiting() {
    if (!waiting.length) return;
    setBusy(true);
    try { if (await att.markMany({ staffIds: waiting.map((x) => x.m.id), date: day, status: "present" })) toast.success(`${waiting.length} marked present`, { description: dayLabel(day) }); } finally { setBusy(false); }
  }
  async function exportXlsx() {
    await downloadXLSX(`Attendance-${month}`, ["Employee", "Code", "Store", "Type", ...att.days.map((d) => d.slice(8)), "Present", "Half days", "Absent", "Leave", "Holidays", "Week offs", "Late", "Paid days", "Hours"],
      people.map((m) => { const s = att.summaryOf(m); return [m.name, m.employeeCode ?? "", getStore(m.branchId)?.name || m.branch || "", isCrmTracked(m) ? "CRM user" : "Non-CRM", ...att.daysOf(m).map((r) => (r.kind === "upcoming" || r.kind === "not_joined" ? "" : STATUS_LABEL[r.kind])), s.present, s.halfDays, s.absent + s.short, s.leave, s.holidays, s.weekOffs, s.lateCount, s.payableDays, formatHm(s.netMs)]; }), monthTitle(month));
  }
  const goDay = (n: number) => { const d = addDays(day, n); if (d > att.today) return; setMonth(d.slice(0, 7)); setDayPick(d); };
  const goToday = () => { setMonth(monthKey(new Date())); setDayPick(att.today); };

  if (!canView) return <NoPermission title="Attendance" subtitle="Ask an administrator for the Manage Attendance or team Work Sessions permission." />;
  const member = cell ? mine.find((m) => m.id === cell.id) ?? null : null;
  const canMarkDay = canMark && day <= att.today;
  const th = "px-3 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]";
  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={CalendarCheck} title="Attendance" subtitle="Who worked, who was off and who is still to mark"
        hint="CRM users are clocked automatically: logging in starts the day, logging out ends it, breaks come off and time with the app closed never counts. Employees without a login are marked here by hand. A hand mark overrides the login record for that day. Holidays and week offs count as paid days."
        actions={<>
          <Link href="/employees/directory"><Button variant="outline">Directory</Button></Link>
          <Button variant="outline" className="gap-2" onClick={exportXlsx} disabled={people.length === 0}><Download className="h-4 w-4" />Export</Button>
          {canMark && <Button variant="outline" className="gap-2" onClick={() => setHolidayOpen(true)}><CalendarOff className="h-4 w-4" />Holidays</Button>}
          {canMark && view === "day" && <Button className="gap-2" onClick={markWaiting} loading={busy} disabled={busy || waiting.length === 0}><UserCheck className="h-4 w-4" />Mark present{waiting.length ? ` (${waiting.length})` : ""}</Button>}
        </>} />

      <div className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-5">
        <InvKpi label="Present" value={present} icon={Clock} tone="emerald" hint={day === att.today ? "Working now or present today" : "On the day shown"} />
        <InvKpi label="Absent" value={absent} icon={UserX} tone={absent ? "rose" : "emerald"} hint={absent ? "No login or marked absent" : "Nobody absent"} hintTone={absent ? "danger" : "success"} />
        <InvKpi label="On leave" value={onLeave} icon={CalendarDays} tone="violet" hint="Approved leave" />
        <InvKpi label="Late" value={late} icon={Timer} tone={late ? "amber" : "emerald"} hint={late ? "Signed in after grace" : "Everyone on time"} />
        <InvKpi label="Still to mark" value={waiting.length} icon={CalendarCheck} tone={waiting.length ? "amber" : "emerald"} hint={waiting.length ? "Employees with no login" : "Nobody waiting"} />
      </div>

      <div className="flex shrink-0 flex-nowrap items-center gap-2">
        <StatusTabs<View> value={view} onChange={setView} options={[{ value: "day", label: "Day" }, { value: "month", label: "Month sheet" }]} />
        <div className="flex shrink-0 items-center gap-1 rounded-full border border-border bg-card p-0.5">
          <button type="button" aria-label={view === "day" ? "Previous day" : "Previous month"} onClick={() => (view === "day" ? goDay(-1) : setMonth(shiftMonth(month, -1)))} className="grid h-8 w-8 place-items-center rounded-full hover:bg-muted"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-[150px] px-1 text-center text-[13px] font-bold">{view === "day" ? new Date(`${day}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : monthTitle(month)}</span>
          <button type="button" aria-label={view === "day" ? "Next day" : "Next month"} disabled={view === "day" ? day >= att.today : isCurrent} onClick={() => (view === "day" ? goDay(1) : setMonth(shiftMonth(month, 1)))} className="grid h-8 w-8 place-items-center rounded-full hover:bg-muted disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
        </div>
        {(view === "day" ? day !== att.today : !isCurrent) && <button type="button" onClick={goToday} className="shrink-0 text-[12.5px] font-semibold text-[#4361EE] hover:underline">Today</button>}
        <StatusTabs<Kind> value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, { value: "crm", label: "CRM" }, { value: "non_crm", label: "Non-CRM" }]} />
        <div className="min-w-0 flex-1" />
        {liveStores.length > 1 && <Select className="h-[34px] w-40 shrink-0" value={store} onChange={(e) => setStore(e.target.value)} options={[{ label: "All stores", value: "" }, ...liveStores.map((s) => ({ label: s.name, value: s.id }))]} placeholder="All stores" />}
        <TableSearch value={query} onChange={setQuery} className="w-52 shrink-0" placeholder="Search…" animatedPrefix="Search by " animatedWords={["name", "code", "designation"]} />
      </div>

      <div className="rox-lock-fill min-h-0 overflow-auto rounded-2xl border-2 border-zinc-200 bg-card shadow-card rox-grid-scroll">
        {people.length === 0 ? (
          <p className="py-16 text-center text-muted-foreground">{att.loading ? "Loading…" : mine.length === 0 ? "No employees are in attendance yet. Add them in the Employee Directory." : "Nobody matches these filters."}</p>
        ) : view === "day" ? (
          <table className="w-full min-w-[900px] table-fixed border-separate border-spacing-0 text-[13.5px]">
            <colgroup><col style={{ width: "28%" }} /><col style={{ width: "9%" }} /><col style={{ width: "15%" }} /><col style={{ width: "10%" }} /><col style={{ width: "10%" }} /><col style={{ width: "9%" }} /><col style={{ width: "19%" }} /></colgroup>
            <thead>
              <tr className="[&>th]:sticky [&>th]:top-0 [&>th]:z-10 [&>th]:border-b [&>th]:border-border [&>th]:bg-[#EEF1FD]">
                <th className={cn(th, "pl-4 text-left")}>Employee</th><th className={cn(th, "text-center")}>Type</th><th className={cn(th, "text-center")}>Status</th>
                <th className={cn(th, "text-center")}>In</th><th className={cn(th, "text-center")}>Out</th><th className={cn(th, "text-center")}>Hours</th><th className={cn(th, "pr-4 text-right")}>{canMarkDay ? "Mark" : ""}</th>
              </tr>
            </thead>
            <tbody>
              {dayRows.map(({ m, r }) => {
                const crm = isCrmTracked(m), rules = rulesOf(m), manual = att.markOf(m.id, day);
                return (
                  <tr key={m.id} className={cn("group hover:bg-muted/30", attention(r, crm) === 0 && "bg-amber-50/40")}>
                    <td className="border-b border-border px-4 py-2.5">
                      <Link href={`/employees/directory/${encodeURIComponent(m.id)}`} className="flex min-w-0 items-center gap-3">
                        <Avatar name={m.name} size={34} />
                        <span className="min-w-0"><span className="block truncate font-semibold group-hover:text-[#4361EE]">{m.name}</span>
                          <span className="block truncate text-[11.5px] text-muted-foreground">{getStore(m.branchId)?.name || m.branch} · shift {formatHHmm(rules.start)}–{formatHHmm(rules.end)}</span></span>
                      </Link>
                    </td>
                    <td className="border-b border-border px-2 py-2.5 text-center"><span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", crm ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-violet-50 text-violet-700 ring-violet-200")}>{crm ? "CRM" : "Non-CRM"}</span></td>
                    <td className="border-b border-border px-2 py-2.5 text-center"><StatusChip r={r} tz={att.tz} /></td>
                    <td className="whitespace-nowrap border-b border-border px-2 py-2.5 text-center tabular-nums">{r.firstInMs ? formatClock(r.firstInMs, { timeZone: att.tz }) : <span className="text-muted-foreground">—</span>}</td>
                    <td className="whitespace-nowrap border-b border-border px-2 py-2.5 text-center tabular-nums">{r.live ? <span className="font-semibold text-emerald-700">Working</span> : r.lastOutMs ? formatClock(r.lastOutMs, { timeZone: att.tz }) : <span className="text-muted-foreground">—</span>}</td>
                    <td className="whitespace-nowrap border-b border-border px-2 py-2.5 text-center font-semibold tabular-nums">{r.netMs ? formatHm(r.netMs) : <span className="font-normal text-muted-foreground">—</span>}</td>
                    <td className="border-b border-border px-4 py-2.5">
                      {canMarkDay && (
                        <div className="flex items-center justify-end gap-1">
                          {!crm && !manual && QUICK.slice(0, 3).map((o) => (
                            <button key={o.s} type="button" onClick={() => att.mark({ staffId: m.id, date: day, status: o.s })} className="h-7 rounded-full border border-border bg-card px-2.5 text-[11.5px] font-semibold text-muted-foreground transition hover:border-[#4361EE]/50 hover:bg-[#EEF1FD] hover:text-[#3347B8]">{o.label}</button>
                          ))}
                          <button type="button" onClick={() => setCell({ id: m.id, date: day })} className="h-7 rounded-full px-2.5 text-[11.5px] font-semibold text-[#4361EE] hover:underline">{manual ? "Edit" : "More"}</button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="border-separate border-spacing-0 text-[12px]">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-30 w-[220px] min-w-[220px] border-b border-border bg-[#EEF1FD] px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Employee</th>
                {[{ h: "Present", l: 220 }, { h: "Absent", l: 280 }, { h: "Leave", l: 340 }, { h: "Paid", l: 400 }].map((c, i) => (
                  <th key={c.h} style={{ left: c.l }} className={cn("sticky top-0 z-30 w-[60px] min-w-[60px] border-b border-border bg-[#EEF1FD] px-1 py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]", i === 3 && "border-r-2 border-r-zinc-300")}>{c.h}</th>
                ))}
                {att.days.map((d) => {
                  const hol = att.holidays.get(d), isToday = d === att.today, off = weekdayOf(d) === 0;
                  return (
                    <th key={d} title={hol ?? undefined} className={cn("sticky top-0 z-20 min-w-[34px] border-b border-border px-0.5 py-1.5 text-center", off ? "bg-zinc-100" : "bg-[#EEF1FD]", hol && "bg-violet-100", isToday && "!bg-[#4361EE] text-white")}>
                      <span className={cn("block text-[9px] font-semibold uppercase", isToday ? "text-white/80" : "text-muted-foreground")}>{WEEKDAYS[weekdayOf(d)].slice(0, 2)}</span>
                      <span className={cn("block text-[11.5px] font-bold tabular-nums", !isToday && "text-foreground")}>{Number(d.slice(8))}</span>
                    </th>
                  );
                })}
                <th className="sticky top-0 z-20 min-w-[52px] border-b border-l border-border bg-[#EEF1FD] px-1 py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Late</th>
                <th className="sticky top-0 z-20 min-w-[64px] border-b border-border bg-[#EEF1FD] px-1 py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Hours</th>
              </tr>
            </thead>
            <tbody>
              {people.map((m) => {
                const res = att.daysOf(m), s = att.summaryOf(m), bad = s.absent + s.short;
                return (
                  <tr key={m.id} className="group">
                    <td className="sticky left-0 z-10 w-[220px] min-w-[220px] border-b border-border bg-card px-3 py-1.5 group-hover:bg-[#F7F9FF]">
                      <Link href={`/employees/directory/${encodeURIComponent(m.id)}`} className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={m.name} size={28} />
                        <span className="min-w-0"><span className="block truncate text-[12.5px] font-semibold hover:text-[#4361EE]">{m.name}</span><span className="block truncate text-[10.5px] text-muted-foreground">{isCrmTracked(m) ? "CRM user" : "Non-CRM · by hand"}</span></span>
                      </Link>
                    </td>
                    <td style={{ left: 220 }} className="sticky z-10 border-b border-border bg-card px-1 text-center text-[13px] font-bold tabular-nums text-emerald-700 group-hover:bg-[#F7F9FF]">{s.present + s.halfDays * 0.5}</td>
                    <td style={{ left: 280 }} className={cn("sticky z-10 border-b border-border bg-card px-1 text-center text-[13px] font-bold tabular-nums group-hover:bg-[#F7F9FF]", bad > 0 ? "text-rose-600" : "text-muted-foreground/60")}>{bad}</td>
                    <td style={{ left: 340 }} className="sticky z-10 border-b border-border bg-card px-1 text-center text-[13px] tabular-nums text-muted-foreground group-hover:bg-[#F7F9FF]">{s.leave || "–"}</td>
                    <td style={{ left: 400 }} className="sticky z-10 border-b border-r-2 border-border border-r-zinc-300 bg-card px-1 text-center text-[13px] font-bold tabular-nums group-hover:bg-[#F7F9FF]">{s.payableDays}</td>
                    {res.map((r) => (
                      <td key={r.date} className={cn("border-b border-border px-0.5 py-1.5 group-hover:bg-[#F7F9FF]", r.date === att.today && "bg-[#4361EE]/[0.06]")}>
                        <SheetCell r={r} onClick={canMark && r.kind !== "not_joined" ? () => setCell({ id: m.id, date: r.date }) : undefined}
                          title={`${m.name} · ${new Date(`${r.date}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}: ${STATUS_LABEL[r.kind]}${r.holidayName ? ` (${r.holidayName})` : ""}${r.late ? ` · late ${r.lateMin}m` : ""}`} />
                      </td>
                    ))}
                    <td className={cn("border-b border-l border-border px-1 text-center tabular-nums group-hover:bg-[#F7F9FF]", s.lateCount > 0 ? "font-bold text-amber-600" : "text-muted-foreground/60")}>{s.lateCount || "–"}</td>
                    <td className="whitespace-nowrap border-b border-border px-1 text-center tabular-nums group-hover:bg-[#F7F9FF]">{s.netMs ? formatHm(s.netMs) : <span className="text-muted-foreground/60">–</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground">
        {LEGEND.map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className={cn("h-3 w-3 rounded ring-1 ring-inset", TONE_CLASS[STATUS_TONE[k]])} />{STATUS_LABEL[k]}</span>)}
        <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />Late</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-2.5 rounded-full bg-[#4361EE]" />Marked by hand</span>
        <span>· Times in {att.tz}</span>
      </div>
      <MarkAttendanceDialog open={!!cell && !!member} onClose={() => setCell(null)} member={member} date={cell?.date ?? day} att={att} />
      <HolidaysDialog open={holidayOpen} onClose={() => setHolidayOpen(false)} att={att} />
    </div>
  );
}

function HolidaysDialog({ open, onClose, att }: { open: boolean; onClose: () => void; att: ReturnType<typeof useAttendanceData> }) {
  const [date, setDate] = useState(""); const [name, setName] = useState(""); const [saving, setSaving] = useState(false);
  const list = [...att.holidays.entries()].sort(([a], [b]) => a.localeCompare(b));
  async function add() {
    if (!date || !name.trim()) { toast.error("Pick a date and give the holiday a name"); return; }
    setSaving(true);
    try { if (await att.addHoliday(isoToDay(date), name.trim())) { toast.success("Holiday added"); setDate(""); setName(""); } } finally { setSaving(false); }
  }
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={CalendarOff} width="max-w-md" title="Company holidays" subtitle={`Paid days off in ${monthTitle(att.month)}. Everyone gets them.`}
      footer={<div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Date *</Label><div className="mt-1.5"><DateTimeField value={date} onChange={setDate} title="Holiday date" placeholder="Pick a date" /></div></div>
          <div><Label>Name *</Label><Input className="mt-1.5" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali" onKeyDown={(e) => { if (e.key === "Enter") void add(); }} /></div>
        </div>
        <Button className="w-full" onClick={add} loading={saving} disabled={saving}>Add holiday</Button>
        <div className="divide-y divide-border rounded-xl border border-border">
          {list.length === 0 && <p className="px-4 py-5 text-center text-[13px] text-muted-foreground">No holidays this month.</p>}
          {list.map(([d, n]) => (
            <div key={d} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0"><p className="truncate text-[13px] font-semibold">{n}</p><p className="text-[11.5px] text-muted-foreground">{new Date(`${d}T12:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })}</p></div>
              <button type="button" aria-label={`Remove ${n}`} onClick={async () => { if (await att.removeHoliday(d)) toast.success("Holiday removed"); }} className="grid h-8 w-8 place-items-center rounded-lg text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      </div>
    </RoxCenteredForm>
  );
}
