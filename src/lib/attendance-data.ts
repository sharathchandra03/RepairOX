"use client";
/* Attendance data for the Employee Directory, Attendance sheet, profile and Payroll.
   Reads (through RLS, so every user sees only the stores they may):
     work_sessions (+ breaks)  CRM login / logout time
     employee_attendance       manual marks (non-CRM employees and corrections)
     company_holidays          paid days off
   and turns them into a DayResult per employee per day with the pure engine in lib/attendance.ts.
   Writes go through the attendance_* RPCs (migration 0172). Local / demo mode has no work sessions or database:
   marks and holidays are kept in localStorage so the screens still work. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreSettings } from "@/lib/store-settings";
import { toast } from "@/components/ui/toaster";
import { localDateKey, localDateStartMs, type WorkSessionRecord } from "@/lib/work-session";
import { DEFAULT_SHIFT, addDays, dayResult, monthDays, summarizeMonth, type AttStatus, type DayResult, type ManualMark, type MonthSummary, type ShiftRules } from "@/lib/attendance";
import type { TeamMember } from "@/lib/mock-data";

/** The employee's shift and day rules (company defaults where none is set). */
export const rulesOf = (m: Pick<TeamMember, "shiftStart" | "shiftEnd" | "weekOff" | "graceMinutes" | "fullDayMinutes" | "halfDayMinutes">): ShiftRules => ({
  start: m.shiftStart || DEFAULT_SHIFT.start, end: m.shiftEnd || DEFAULT_SHIFT.end, weekOff: m.weekOff ?? DEFAULT_SHIFT.weekOff,
  graceMin: m.graceMinutes ?? DEFAULT_SHIFT.graceMin, fullDayMin: m.fullDayMinutes ?? DEFAULT_SHIFT.fullDayMin, halfDayMin: m.halfDayMinutes ?? DEFAULT_SHIFT.halfDayMin,
});
/** In attendance at all (owners usually are not). */
export const inAttendance = (m: Pick<TeamMember, "trackAttendance" | "status">): boolean => m.trackAttendance !== false && m.status !== "suspended";
/** Clocked automatically by CRM login / logout. */
export const isCrmTracked = (m: Pick<TeamMember, "trackAttendance" | "loginEnabled">): boolean => m.trackAttendance !== false && !!m.loginEnabled;

const LS_MARKS = "repairox-attendance-marks";
const LS_HOLIDAYS = "repairox-attendance-holidays";
type MarkRow = { staffId: string; date: string; mark: ManualMark };
const readLocal = <T,>(k: string, d: T): T => { if (typeof window === "undefined") return d; try { return JSON.parse(localStorage.getItem(k) ?? "null") ?? d; } catch { return d; } };

const ERRORS: Record<string, string> = {
  attendance_forbidden: "You don't have permission to mark attendance.",
  attendance_store_invalid: "You can only mark attendance for employees of your own stores.",
  attendance_staff_invalid: "That employee was not found.",
  attendance_future: "A day that has not happened yet can only be marked as leave, holiday or week off.",
  attendance_bad_times: "The out time is before the in time.",
  attendance_bad_status: "That status is not valid.",
  attendance_bad_holiday: "Give the holiday a date and a name.",
};
export function friendlyAttendanceError(msg: string): string {
  for (const [k, v] of Object.entries(ERRORS)) if (msg.includes(k)) return v;
  if (/attendance_|employee_attendance|company_holidays/.test(msg) && /does not exist|schema cache|relation|function/.test(msg)) return "Apply migration 0172 (npm run db:migrate) to use attendance.";
  return msg;
}

export interface AttendanceData {
  loading: boolean;
  month: string; days: string[]; tz: string; today: string;
  /** First date the CRM clocked anyone (CRM days before it read "not marked", not "absent"). */
  trackFrom: string | undefined;
  holidays: Map<string, string>;
  /** Day-by-day result for one employee in this month. */
  daysOf: (m: TeamMember) => DayResult[];
  summaryOf: (m: TeamMember) => MonthSummary;
  markOf: (staffId: string, date: string) => ManualMark | undefined;
  refresh: () => Promise<void>;
  mark: (o: { staffId: string; date: string; status: AttStatus; inAt?: string | null; outAt?: string | null; note?: string }) => Promise<boolean>;
  markMany: (o: { staffIds: string[]; date: string; status: AttStatus; note?: string }) => Promise<boolean>;
  clear: (staffId: string, date: string) => Promise<boolean>;
  addHoliday: (date: string, name: string) => Promise<boolean>;
  removeHoliday: (date: string) => Promise<boolean>;
}

export function useAttendanceData(month: string, team: TeamMember[]): AttendanceData {
  const { currentUser, isDemoMode } = usePermissions();
  const { settings } = useStoreSettings();
  const tz = settings.timeZone || "Asia/Kolkata";
  const useDb = isSupabaseConfigured && !!supabase && !isDemoMode && !!currentUser;
  const days = useMemo(() => monthDays(month), [month]);
  const [sessions, setSessions] = useState<Map<string, WorkSessionRecord[]>>(new Map());
  const [marks, setMarks] = useState<Map<string, Map<string, ManualMark>>>(new Map());
  const [holidays, setHolidays] = useState<Map<string, string>>(new Map());
  const [trackFrom, setTrackFrom] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const reqId = useRef(0);
  const today = localDateKey(nowMs, tz);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    const first = days[0], last = days[days.length - 1];
    if (!useDb || !supabase) {
      const rows = readLocal<MarkRow[]>(LS_MARKS, []).filter((r) => r.date >= first && r.date <= last);
      const mm = new Map<string, Map<string, ManualMark>>();
      for (const r of rows) { const m = mm.get(r.staffId) ?? new Map(); m.set(r.date, r.mark); mm.set(r.staffId, m); }
      setMarks(mm); setSessions(new Map());
      setHolidays(new Map(readLocal<[string, string][]>(LS_HOLIDAYS, []).filter(([d]) => d >= first && d <= last)));
      setNowMs(Date.now()); setLoading(false); return;
    }
    const from = new Date(localDateStartMs(first, tz) - 36 * 3_600_000).toISOString();
    const to = new Date(localDateStartMs(addDays(last, 1), tz) + 12 * 3_600_000).toISOString();
    // Sessions come back with their breaks. 1000 rows a page; a month for a few hundred staff stays well inside a few pages.
    const sess: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabase.from("work_sessions").select("*, work_session_breaks(*)").gte("started_at", from).lt("started_at", to).order("started_at").range(page * 1000, page * 1000 + 999);
      if (error) { console.warn("[attendance] sessions:", error.message); break; }
      sess.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    const [mk, hd, tf] = await Promise.all([
      supabase.from("employee_attendance").select("*").gte("att_date", first).lte("att_date", last).limit(20000),
      supabase.from("company_holidays").select("hdate, name").gte("hdate", first).lte("hdate", last),
      supabase.from("work_sessions").select("started_at").order("started_at", { ascending: true }).limit(1),
    ]);
    if (id !== reqId.current) return;
    const sm = new Map<string, WorkSessionRecord[]>();
    for (const r of sess) {
      const rec: WorkSessionRecord = {
        id: r.id, staffId: r.staff_id, branchId: r.branch_id ?? null, startedAt: r.started_at, endedAt: r.ended_at ?? null, status: r.status, lastSeenAt: r.last_seen_at,
        breaks: ((r.work_session_breaks ?? []) as any[]).map((b) => ({ startedAt: b.started_at, endedAt: b.ended_at ?? null })).sort((a, b) => a.startedAt.localeCompare(b.startedAt)), // eslint-disable-line @typescript-eslint/no-explicit-any
      };
      sm.set(rec.staffId, [...(sm.get(rec.staffId) ?? []), rec]);
    }
    const mm = new Map<string, Map<string, ManualMark>>();
    for (const r of (mk.data ?? []) as any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
      const m = mm.get(r.staff_id) ?? new Map<string, ManualMark>();
      m.set(String(r.att_date).slice(0, 10), { status: r.status, inAt: r.in_at ?? null, outAt: r.out_at ?? null, note: r.note ?? "", markedBy: r.marked_by_name ?? "" });
      mm.set(r.staff_id, m);
    }
    setSessions(sm); setMarks(mm);
    setHolidays(new Map(((hd.data ?? []) as { hdate: string; name: string }[]).map((h) => [String(h.hdate).slice(0, 10), h.name])));
    const earliest = (tf.data?.[0] as { started_at?: string } | undefined)?.started_at;
    setTrackFrom(earliest ? localDateKey(new Date(earliest).getTime(), tz) : undefined);
    setNowMs(Date.now()); setLoading(false);
  }, [days, useDb, tz]);

  useEffect(() => { setLoading(true); void load(); }, [load]);
  // Today moves: refresh each minute while the page is open (the sessions heartbeat every 60 s).
  useEffect(() => { const t = window.setInterval(() => void load(), 60_000); return () => window.clearInterval(t); }, [load]);

  // One result list per employee per data version (a fresh Map whenever any input changes, so a stale list is never reused).
  const cache = useMemo(() => new Map<string, DayResult[]>(), [sessions, marks, holidays, trackFrom, nowMs, team, tz, days]); // eslint-disable-line react-hooks/exhaustive-deps
  const daysOf = useCallback((m: TeamMember): DayResult[] => {
    const hit = cache.get(m.id); if (hit) return hit;
    const rules = rulesOf(m), own = sessions.get(m.id) ?? [], mk = marks.get(m.id), tracked = isCrmTracked(m);
    const out = days.map((date) => dayResult({ date, tz, nowMs, rules, sessions: own, manual: mk?.get(date), holiday: holidays.get(date), joinDate: m.joiningDate, tracked, trackFrom }));
    cache.set(m.id, out); return out;
  }, [cache, days, tz, nowMs, sessions, marks, holidays, trackFrom]);
  const summaryOf = useCallback((m: TeamMember) => summarizeMonth(daysOf(m)), [daysOf]);
  const markOf = useCallback((staffId: string, date: string) => marks.get(staffId)?.get(date), [marks]);

  const fail = (msg: string): false => { toast.error(friendlyAttendanceError(msg)); return false; };
  const saveLocalMarks = (fn: (rows: MarkRow[]) => MarkRow[]) => { try { localStorage.setItem(LS_MARKS, JSON.stringify(fn(readLocal<MarkRow[]>(LS_MARKS, [])))); } catch { /* full */ } };
  const mark: AttendanceData["mark"] = async (o) => {
    if (useDb && supabase) {
      const { error } = await supabase.rpc("attendance_mark", { p: { staff_id: o.staffId, date: o.date, status: o.status, in_at: o.inAt ?? "", out_at: o.outAt ?? "", note: o.note ?? "" } });
      if (error) return fail(error.message);
    } else saveLocalMarks((rows) => [...rows.filter((r) => !(r.staffId === o.staffId && r.date === o.date)), { staffId: o.staffId, date: o.date, mark: { status: o.status, inAt: o.inAt ?? null, outAt: o.outAt ?? null, note: o.note ?? "", markedBy: currentUser?.name ?? "" } }]);
    await load(); return true;
  };
  const markMany: AttendanceData["markMany"] = async (o) => {
    if (useDb && supabase) {
      const { error } = await supabase.rpc("attendance_mark_many", { p: { date: o.date, status: o.status, staff_ids: o.staffIds, note: o.note ?? "" } });
      if (error) return fail(error.message);
    } else saveLocalMarks((rows) => [...rows.filter((r) => !(r.date === o.date && o.staffIds.includes(r.staffId))), ...o.staffIds.map((staffId) => ({ staffId, date: o.date, mark: { status: o.status, inAt: null, outAt: null, note: o.note ?? "", markedBy: currentUser?.name ?? "" } }))]);
    await load(); return true;
  };
  const clear: AttendanceData["clear"] = async (staffId, date) => {
    if (useDb && supabase) { const { error } = await supabase.rpc("attendance_clear", { p_staff: staffId, p_date: date }); if (error) return fail(error.message); }
    else saveLocalMarks((rows) => rows.filter((r) => !(r.staffId === staffId && r.date === date)));
    await load(); return true;
  };
  const addHoliday: AttendanceData["addHoliday"] = async (date, name) => {
    if (useDb && supabase) { const { error } = await supabase.rpc("holiday_set", { p_date: date, p_name: name }); if (error) return fail(error.message); }
    else { const hs = readLocal<[string, string][]>(LS_HOLIDAYS, []).filter(([d]) => d !== date); localStorage.setItem(LS_HOLIDAYS, JSON.stringify([...hs, [date, name]])); }
    await load(); return true;
  };
  const removeHoliday: AttendanceData["removeHoliday"] = async (date) => {
    if (useDb && supabase) { const { error } = await supabase.rpc("holiday_remove", { p_date: date }); if (error) return fail(error.message); }
    else localStorage.setItem(LS_HOLIDAYS, JSON.stringify(readLocal<[string, string][]>(LS_HOLIDAYS, []).filter(([d]) => d !== date)));
    await load(); return true;
  };
  return { loading, month, days, tz, today, trackFrom, holidays, daysOf, summaryOf, markOf, refresh: load, mark, markMany, clear, addHoliday, removeHoliday };
}
