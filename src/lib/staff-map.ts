/* Pure mappers between the Supabase `staff` row (snake_case) and the app's
   TeamMember shape (camelCase). Shared by API routes and the browser reads. */

import type { TeamMember, StaffStatus } from "@/lib/mock-data";
import type { SalaryType } from "@/lib/auth";

export interface StaffRow {
  id: string;
  auth_user_id: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  role_id: string | null;
  branch: string | null;
  branch_id: string | null;
  status: string | null;
  login_enabled: boolean | null;
  salary_type: string | null;
  salary_amount: number | null;
  department: string | null;
  designation: string | null;
  joining_date: string | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  last_login: string | null;
  /* ── Credential lifecycle (migration 0043). Never the password itself. ── */
  last_password_changed_at?: string | null;
  password_reset_required?: boolean | null;
  disabled_at?: string | null;
  /* ── HR profile + attendance rules (migration 0172) ── */
  employee_code?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  week_off?: number[] | null;
  grace_minutes?: number | null;
  full_day_minutes?: number | null;
  half_day_minutes?: number | null;
  track_attendance?: boolean | null;
  address?: string | null;
  emergency_contact?: string | null;
  date_of_birth?: string | null;
}

export function rowToStaff(r: StaffRow): TeamMember {
  return {
    id: r.id,
    name: r.name,
    email: r.email ?? "",
    phone: r.phone ?? undefined,
    avatarUrl: r.avatar_url ?? undefined,
    roleId: r.role_id ?? "",
    branch: r.branch ?? "",
    branchId: r.branch_id ?? null,
    status: (r.status as StaffStatus) ?? "active",
    loginEnabled: Boolean(r.login_enabled),
    salaryType: (r.salary_type as SalaryType) ?? undefined,
    salaryAmount: r.salary_amount ?? 0,
    department: r.department ?? undefined,
    designation: r.designation ?? undefined,
    joiningDate: r.joining_date ?? undefined,
    createdBy: r.created_by ?? undefined,
    createdAt: r.created_at ?? undefined,
    updatedAt: r.updated_at ?? undefined,
    lastLogin: r.last_login ?? undefined,
    lastPasswordChangedAt: r.last_password_changed_at ?? undefined,
    passwordResetRequired: Boolean(r.password_reset_required),
    disabledAt: r.disabled_at ?? undefined,
    employeeCode: r.employee_code ?? undefined,
    shiftStart: r.shift_start ? r.shift_start.slice(0, 5) : undefined,
    shiftEnd: r.shift_end ? r.shift_end.slice(0, 5) : undefined,
    weekOff: Array.isArray(r.week_off) ? r.week_off.map(Number) : undefined,
    graceMinutes: r.grace_minutes ?? undefined,
    fullDayMinutes: r.full_day_minutes ?? undefined,
    halfDayMinutes: r.half_day_minutes ?? undefined,
    trackAttendance: r.track_attendance ?? undefined,
    address: r.address ?? undefined,
    emergencyContact: r.emergency_contact ?? undefined,
    dateOfBirth: r.date_of_birth ?? undefined,
  };
}
