/* Server-side validation of the HR / attendance fields an employee form sends (POST /api/staff, PATCH /api/staff/[id]).
   Returns only the columns that were present, in snake_case, or an error message. Pure. */
type Body = Record<string, unknown>;
const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function hrColumnsFromBody(b: Body): { ok: true; cols: Record<string, unknown> } | { ok: false; error: string } {
  const cols: Record<string, unknown> = {};
  const str = (k: string, col: string, max: number) => { if (b[k] !== undefined) { const v = String(b[k] ?? "").trim(); if (v.length > max) return `${k} is too long.`; cols[col] = v || null; } return ""; };
  let err = str("employeeCode", "employee_code", 30) || str("address", "address", 300) || str("emergencyContact", "emergency_contact", 120);
  if (err) return { ok: false, error: err };
  for (const [k, col] of [["shiftStart", "shift_start"], ["shiftEnd", "shift_end"]] as const) {
    if (b[k] !== undefined) { const v = String(b[k] ?? ""); if (!HHMM.test(v)) return { ok: false, error: `${k} must be a time like 10:00.` }; cols[col] = v; }
  }
  for (const [k, col] of [["joiningDate", "joining_date"], ["dateOfBirth", "date_of_birth"]] as const) {
    if (b[k] !== undefined) { const v = String(b[k] ?? ""); if (v && !DATE.test(v)) return { ok: false, error: `${k} must be a date.` }; cols[col] = v || null; }
  }
  if (b.weekOff !== undefined) {
    const a = Array.isArray(b.weekOff) ? b.weekOff.map(Number) : [];
    if (a.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) return { ok: false, error: "Week off days must be 0 (Sunday) to 6 (Saturday)." };
    cols.week_off = [...new Set(a)].sort();
  }
  const int = (k: string, col: string, lo: number, hi: number) => { if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isInteger(n) || n < lo || n > hi) return `${k} must be a whole number from ${lo} to ${hi}.`; cols[col] = n; } return ""; };
  err = int("graceMinutes", "grace_minutes", 0, 180) || int("fullDayMinutes", "full_day_minutes", 60, 1440) || int("halfDayMinutes", "half_day_minutes", 30, 1440);
  if (err) return { ok: false, error: err };
  if (cols.full_day_minutes !== undefined && cols.half_day_minutes !== undefined && (cols.half_day_minutes as number) >= (cols.full_day_minutes as number)) return { ok: false, error: "A half day must be shorter than a full day." };
  if (b.trackAttendance !== undefined) cols.track_attendance = Boolean(b.trackAttendance);
  return { ok: true, cols };
}
