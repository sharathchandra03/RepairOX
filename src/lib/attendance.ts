/* ──────────────────────────────────────────────────────────────────────────
   Attendance — what each employee was, day by day (PURE, no React, no network). Tested in attendance.test.ts.
   Two sources feed one answer:
     • CRM employees (they have a login): their WORK SESSIONS. Login starts the clock, logout stops it, breaks come off,
       and time with the app closed never counts (lib/work-session.ts is the one time engine; this file only reads it).
     • Everyone else, and any correction: a MANUAL mark (present / half day / absent / leave …) saved for that day.
   A manual mark always wins over the CRM record for that day.
   Day status, in this order:
     joined later → "not_joined"; manual mark → that status; CRM time ≥ full-day minutes → present; ≥ half-day → half_day;
     some time but less → short (counts as absent); no CRM time: holiday → holiday; weekly off → week_off; future → upcoming;
     today → today_pending; past → absent for a tracked CRM employee, "not_marked" for someone nobody marks.
   Paid weight of a day: present 1, half day 0.5, leave / holiday / week off 1, everything else 0.
   ────────────────────────────────────────────────────────────────────────── */
import { WEB_STALE_MS, aggregateDay, localDateKey, localDateStartMs, splitAcrossLocalDates, type WorkSessionRecord } from "@/lib/work-session";

export type AttStatus = "present" | "half_day" | "absent" | "leave" | "holiday" | "week_off";
export type DayKind = AttStatus | "short" | "not_marked" | "upcoming" | "today_pending" | "not_joined";
export const STATUS_LABEL: Record<DayKind, string> = {
  present: "Present", half_day: "Half day", absent: "Absent", leave: "Leave", holiday: "Holiday", week_off: "Week off",
  short: "Short hours", not_marked: "Not marked", upcoming: "—", today_pending: "Not in yet", not_joined: "—",
};
/** One-letter code for the month grid. */
export const STATUS_CODE: Record<DayKind, string> = { present: "P", half_day: "H", absent: "A", leave: "L", holiday: "HD", week_off: "W", short: "S", not_marked: "?", upcoming: "", today_pending: "·", not_joined: "" };
export const STATUS_TONE: Record<DayKind, "green" | "amber" | "red" | "blue" | "violet" | "gray"> = {
  present: "green", half_day: "amber", absent: "red", leave: "blue", holiday: "violet", week_off: "gray", short: "red", not_marked: "amber", upcoming: "gray", today_pending: "gray", not_joined: "gray",
};
export const PAID_WEIGHT: Record<DayKind, number> = { present: 1, half_day: 0.5, leave: 1, holiday: 1, week_off: 1, absent: 0, short: 0, not_marked: 0, upcoming: 0, today_pending: 0, not_joined: 0 };

export interface ShiftRules { start: string; end: string; weekOff: number[]; graceMin: number; fullDayMin: number; halfDayMin: number }
export const DEFAULT_SHIFT: ShiftRules = { start: "10:00", end: "19:00", weekOff: [0], graceMin: 15, fullDayMin: 480, halfDayMin: 240 };
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export interface ManualMark { status: AttStatus; inAt: string | null; outAt: string | null; note: string; markedBy: string }

const DAY_MS = 86_400_000;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const ms = (iso: string) => new Date(iso).getTime();
/** "HH:MM" or "HH:MM:SS" → minutes after midnight. */
export const hhmmToMin = (t: string): number => { const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ""); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
export const minToHhmm = (n: number): string => `${String(Math.floor(n / 60) % 24).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
export const addDays = (key: string, n: number): string => { const [y, m, d] = key.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`; };
export const weekdayOf = (key: string): number => { const [y, m, d] = key.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
/** Every date key (YYYY-MM-DD) of a month (YYYY-MM). */
export function monthDays(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}
/** Minutes after local midnight (in tz) of an instant. */
export function localMinutes(atMs: number, tz: string): number {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(atMs));
  return Number(p.find((x) => x.type === "hour")?.value ?? 0) * 60 + Number(p.find((x) => x.type === "minute")?.value ?? 0);
}

export interface DayInput {
  date: string; tz: string; nowMs: number; rules: ShiftRules;
  /** The employee's work sessions (any dates; only this day's part counts). */
  sessions: WorkSessionRecord[];
  manual?: ManualMark;
  holiday?: string;
  /** First day on the books (joining date); earlier days are not_joined. */
  joinDate?: string;
  /** True for an employee whose CRM login is clocked (login + track_attendance). */
  tracked: boolean;
  /** First date the CRM started clocking anyone; CRM days before it are "not marked", not "absent". */
  trackFrom?: string;
}
export interface DayResult {
  date: string; kind: DayKind; source: "manual" | "crm" | "rule" | "none";
  /** Worked time (net of breaks). */
  netMs: number; firstInMs: number | null; lastOutMs: number | null;
  /** The session is still running right now. */
  live: boolean; late: boolean; lateMin: number; note: string; holidayName: string; weekOff: boolean; extra: boolean;
}
export function dayResult(i: DayInput): DayResult {
  const { date, tz, nowMs, rules } = i;
  const today = localDateKey(nowMs, tz);
  const weekOff = rules.weekOff.includes(weekdayOf(date));
  const base: DayResult = { date, kind: "upcoming", source: "none", netMs: 0, firstInMs: null, lastOutMs: null, live: false, late: false, lateMin: 0, note: "", holidayName: i.holiday ?? "", weekOff, extra: false };
  if (i.joinDate && date < i.joinDate) return { ...base, kind: "not_joined" };
  const lateOf = (firstMs: number | null) => {
    if (firstMs == null) return { late: false, lateMin: 0 };
    const over = localMinutes(firstMs, tz) - (hhmmToMin(rules.start) + rules.graceMin);
    return over > 0 ? { late: true, lateMin: over + rules.graceMin } : { late: false, lateMin: 0 };
  };
  // CRM time for this day (also shown beside a manual mark).
  const dayStart = localDateStartMs(date, tz), dayEnd = localDateStartMs(addDays(date, 1), tz);
  let firstIn: number | null = null, lastOut: number | null = null, live = false;
  for (const s of i.sessions) {
    if (!splitAcrossLocalDates(s, tz, nowMs, WEB_STALE_MS).some((p) => p.date === date)) continue;
    const st = Math.max(ms(s.startedAt), dayStart);
    const open = s.endedAt == null;
    const stale = open && nowMs - ms(s.lastSeenAt) > WEB_STALE_MS;
    const en = Math.min(s.endedAt ? ms(s.endedAt) : stale ? ms(s.lastSeenAt) : nowMs, dayEnd);
    if (firstIn == null || st < firstIn) firstIn = st;
    if (lastOut == null || en > lastOut) lastOut = en;
    if (open && !stale && nowMs >= dayStart && nowMs < dayEnd) live = true;
  }
  const crmNet = aggregateDay(i.sessions, date, tz, nowMs, WEB_STALE_MS).netMs;
  if (i.manual) {
    const m = i.manual;
    const inMs = m.inAt ? ms(m.inAt) : null, outMs = m.outAt ? ms(m.outAt) : null;
    return { ...base, kind: m.status, source: "manual", netMs: inMs != null && outMs != null ? Math.max(0, outMs - inMs) : crmNet, firstInMs: inMs ?? firstIn, lastOutMs: outMs ?? lastOut, live: false, ...lateOf(inMs ?? firstIn), note: m.note, extra: false };
  }
  if (i.tracked && crmNet > 0) {
    const minutes = crmNet / 60_000;
    const kind: DayKind = minutes >= rules.fullDayMin ? "present" : minutes >= rules.halfDayMin ? "half_day" : "short";
    // Today is still in progress: a person who has just logged in is not "short" yet.
    const inProgress = live && date === today && kind === "short";
    return { ...base, kind: inProgress ? "today_pending" : kind, source: "crm", netMs: crmNet, firstInMs: firstIn, lastOutMs: lastOut, live, ...lateOf(firstIn), extra: (weekOff || !!i.holiday) && kind !== "short" };
  }
  if (i.holiday) return { ...base, kind: "holiday", source: "rule" };
  if (weekOff) return { ...base, kind: "week_off", source: "rule" };
  if (date > today) return { ...base, kind: "upcoming" };
  if (date === today) return { ...base, kind: "today_pending" };
  if (!i.tracked) return { ...base, kind: "not_marked" };
  if (i.trackFrom && date < i.trackFrom) return { ...base, kind: "not_marked" };
  return { ...base, kind: "absent", source: "rule" };
}

export interface MonthSummary {
  days: number; present: number; halfDays: number; absent: number; short: number; leave: number; holidays: number; weekOffs: number; notMarked: number;
  /** Days still to come (or today, not yet ended). */
  remaining: number; lateCount: number; netMs: number;
  /** Paid days so far (present + ½ half days + leave + holidays + week offs). */
  payableDays: number;
  /** Days the person had to turn up (not week off / holiday / before joining). */
  workingDays: number;
}
export function summarizeMonth(results: DayResult[]): MonthSummary {
  const s: MonthSummary = { days: results.length, present: 0, halfDays: 0, absent: 0, short: 0, leave: 0, holidays: 0, weekOffs: 0, notMarked: 0, remaining: 0, lateCount: 0, netMs: 0, payableDays: 0, workingDays: 0 };
  for (const r of results) {
    s.netMs += r.netMs; if (r.late) s.lateCount++;
    switch (r.kind) {
      case "present": s.present++; break; case "half_day": s.halfDays++; break; case "absent": s.absent++; break; case "short": s.short++; break;
      case "leave": s.leave++; break; case "holiday": s.holidays++; break; case "week_off": s.weekOffs++; break; case "not_marked": s.notMarked++; break;
      case "upcoming": case "today_pending": s.remaining++; break; default: break;
    }
    s.payableDays += PAID_WEIGHT[r.kind];
    if (r.kind !== "not_joined" && r.kind !== "week_off" && r.kind !== "holiday" && !(r.weekOff && r.kind === "upcoming")) s.workingDays++;
  }
  s.payableDays = r2(s.payableDays);
  return s;
}

/** What a month's pay comes to from attendance. Monthly: salary × paid days ÷ days in the month (future days assumed worked, so a
 *  mid-month figure is "if nothing else changes"). Daily wage: amount × days worked + paid leave + holidays. Hourly: amount × hours. Commission: none. Nothing while any day is still "not marked". */
export function suggestedPay(o: { type: string | undefined; amount: number; summary: MonthSummary }): { amount: number; basis: string } | null {
  const { summary: s, amount } = o;
  if (!(amount > 0)) return null;
  // Days nobody marked are unknown, not absent: no figure until they are marked, so pay is never cut by a gap in the records.
  if (s.notMarked > 0) return null;
  if (o.type === "daily") { const d = r2(s.present + s.halfDays * 0.5 + s.leave + s.holidays); return { amount: r2(amount * d), basis: `${d} paid day${d === 1 ? "" : "s"} × ${amount}` }; }
  if (o.type === "hourly") { const h = r2(s.netMs / 3_600_000); return { amount: r2(amount * h), basis: `${h} hours × ${amount}` }; }
  if (o.type === "commission") return null;
  const paid = r2(s.payableDays + s.remaining);
  return { amount: r2((amount * paid) / s.days), basis: `${paid} of ${s.days} days paid${s.remaining ? " (days to come counted as worked)" : ""}` };
}
export const DAY_LENGTH_MS = DAY_MS;
