"use client";
/* Add / edit an employee: the HR profile in one form. Two kinds of employee:
     • CRM user      has a login. Clocked automatically: login starts the day, logout ends it (breaks off, closed app not counted).
     • Non-CRM       no login (counter staff, helpers, drivers). Their attendance is marked by hand.
   A non-CRM employee can be given a CRM login later from this same form. Everything saves through the staff API, which checks
   permission, store scope and role authority on the server (the dropdowns only offer what the server would accept). */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { TimePicker } from "@/components/ui/time-picker";
import { formatHHmm } from "@/lib/time-format";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { SwitchRow } from "@/components/inventory/choice-chips";
import { toast } from "@/components/ui/toaster";
import { dayToIso, isoToDay } from "@/lib/cash-bank";
import { isSupabaseConfigured } from "@/lib/supabase";
import { usePermissions, resolveGrantedKeys } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { SALARY_TYPES, validatePassword, type SalaryType } from "@/lib/auth";
import { DEFAULT_SHIFT, WEEKDAYS } from "@/lib/attendance";
import type { PermissionKey } from "@/lib/permissions";
import type { TeamMember } from "@/lib/mock-data";
import { cn } from "@/lib/utils";

const ORG_ADMIN_ROLE_IDS = new Set(["master_shop_owner", "platform_owner", "developer_admin"]);
const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <section className="space-y-3">
    <div className="flex items-center gap-3"><h3 className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-[#3347B8]">{title}</h3><span className="h-px flex-1 bg-gradient-to-r from-[#B3BFF6] to-transparent" /></div>
    {hint && <p className="-mt-1 text-[12.5px] text-muted-foreground">{hint}</p>}
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
  </section>
);
const toHours = (min: number) => String(Math.round((min / 60) * 100) / 100);

export function EmployeeForm({ open, onClose, member, onSaved }: { open: boolean; onClose: () => void; member?: TeamMember | null; onSaved?: (id: string) => void }) {
  const router = useRouter();
  const { allRoles, addStaff, updateStaff, apiFetch, refreshTeam, can, grants, adminRoleId, team } = usePermissions();
  const { stores, canViewAllShops } = useStoreContext();
  const editing = !!member;
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);

  // A creator without full authority may only assign roles within their own authority (the server enforces the same rule).
  const delegateAll = can("full_access") || ORG_ADMIN_ROLE_IDS.has(adminRoleId);
  const myKeys = useMemo(() => resolveGrantedKeys(grants, adminRoleId), [grants, adminRoleId]);
  const roles = useMemo(() => {
    const list = delegateAll ? allRoles : allRoles.filter((r) => {
      if (ORG_ADMIN_ROLE_IDS.has(r.id)) return false;
      for (const k of resolveGrantedKeys(grants, r.id)) { if (k === ("full_access" as PermissionKey) || k === ("*" as PermissionKey) || !myKeys.has(k as PermissionKey)) return false; }
      return true;
    });
    // Editing someone whose current role is outside the list: keep it visible so the form doesn't silently change it.
    return member && !list.some((r) => r.id === member.roleId) ? [...list, ...allRoles.filter((r) => r.id === member.roleId)] : list;
  }, [allRoles, grants, myKeys, delegateAll, member]);

  const [crm, setCrm] = useState(true);
  const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [email, setEmail] = useState("");
  const [dob, setDob] = useState(""); const [address, setAddress] = useState(""); const [emergency, setEmergency] = useState("");
  const [code, setCode] = useState(""); const [roleId, setRoleId] = useState(""); const [storeId, setStoreId] = useState("");
  const [department, setDepartment] = useState(""); const [designation, setDesignation] = useState(""); const [joined, setJoined] = useState("");
  const [salaryType, setSalaryType] = useState<SalaryType>("monthly"); const [salary, setSalary] = useState("");
  const [track, setTrack] = useState(true); const [start, setStart] = useState(DEFAULT_SHIFT.start); const [end, setEnd] = useState(DEFAULT_SHIFT.end);
  const [weekOff, setWeekOff] = useState<number[]>(DEFAULT_SHIFT.weekOff); const [grace, setGrace] = useState(String(DEFAULT_SHIFT.graceMin));
  const [fullH, setFullH] = useState(toHours(DEFAULT_SHIFT.fullDayMin)); const [halfH, setHalfH] = useState(toHours(DEFAULT_SHIFT.halfDayMin));
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false); const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError(""); setPassword(""); setConfirm("");
    const m = member;
    setCrm(m ? !!m.loginEnabled : true);
    setName(m?.name ?? ""); setPhone(m?.phone ?? ""); setEmail(m?.email ?? ""); setDob(m?.dateOfBirth ?? ""); setAddress(m?.address ?? ""); setEmergency(m?.emergencyContact ?? "");
    setCode(m?.employeeCode ?? ""); setRoleId(m?.roleId ?? roles.find((r) => r.id === "technician")?.id ?? roles[0]?.id ?? "");
    setStoreId(m?.branchId ?? (liveStores.length === 1 ? liveStores[0].id : liveStores.find((s) => s.name === m?.branch)?.id ?? ""));
    setDepartment(m?.department ?? ""); setDesignation(m?.designation ?? ""); setJoined(m?.joiningDate ?? new Date().toISOString().slice(0, 10));
    setSalaryType((m?.salaryType as SalaryType) ?? "monthly"); setSalary(m?.salaryAmount ? String(m.salaryAmount) : "");
    setTrack(m ? m.trackAttendance !== false : true);
    setStart(m?.shiftStart ?? DEFAULT_SHIFT.start); setEnd(m?.shiftEnd ?? DEFAULT_SHIFT.end); setWeekOff(m?.weekOff ?? DEFAULT_SHIFT.weekOff); setGrace(String(m?.graceMinutes ?? DEFAULT_SHIFT.graceMin));
    setFullH(toHours(m?.fullDayMinutes ?? DEFAULT_SHIFT.fullDayMin)); setHalfH(toHours(m?.halfDayMinutes ?? DEFAULT_SHIFT.halfDayMin));
  }, [open, member]); // eslint-disable-line react-hooks/exhaustive-deps

  const wasCrm = !!member?.loginEnabled;
  const givingLogin = crm && !wasCrm; // new CRM user, or a non-CRM employee being given a login
  async function save() {
    setError("");
    const fail = (m: string) => { setError(m); return false; };
    if (!name.trim()) return fail("Enter the employee's full name.");
    if (!roleId) return fail("Choose a job role.");
    if (liveStores.length > 0 && !storeId) return fail("Choose the store this employee works in.");
    if (givingLogin) {
      if (!email.trim()) return fail("An email is needed for a CRM login.");
      const pw = validatePassword(password, confirm); if (!pw.ok) return fail(pw.message ?? "Check the password.");
    }
    const fullMin = Math.round(Number(fullH) * 60), halfMin = Math.round(Number(halfH) * 60);
    if (!(fullMin >= 60) || !(halfMin >= 30) || halfMin >= fullMin) return fail("Full day and half day hours: a half day must be shorter than a full day.");
    if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) return fail("Set the shift start and end time.");
    const store = liveStores.find((s) => s.id === storeId);
    const hr = {
      employeeCode: code.trim(), joiningDate: joined, dateOfBirth: dob, address: address.trim(), emergencyContact: emergency.trim(),
      shiftStart: start, shiftEnd: end, weekOff, graceMinutes: Math.max(0, Math.round(Number(grace) || 0)), fullDayMinutes: fullMin, halfDayMinutes: halfMin, trackAttendance: track,
    };
    setSaving(true);
    try {
      if (!editing) {
        const res = await addStaff({
          name: name.trim(), phone: phone.trim(), email: email.trim(), hasLogin: crm, password: crm ? password : undefined, roleId, branch: store?.name ?? "", storeId: storeId || undefined,
          department: department.trim() || undefined, designation: designation.trim() || undefined, salaryType, salaryAmount: Number(salary) || 0, ...hr,
        });
        if (!res.ok) return fail(res.reason === "duplicate_email" ? "Someone with this email already exists." : res.reason === "plan_limit" ? "Your plan's user limit is reached." : res.reason === "duplicate_code" ? "That employee code is already used." : res.error || "Could not add the employee.");
        toast.success("Employee added", { description: name.trim() });
        const id = res.member?.id ?? team.find((m) => m.name === name.trim())?.id ?? "";
        onSaved?.(id); onClose();
        if (id) router.push(`/employees/directory/${encodeURIComponent(id)}`);
        return;
      }
      const patch: Record<string, unknown> = {
        name: name.trim(), phone: phone.trim(), email: email.trim(), roleId, department: department.trim(), designation: designation.trim(),
        salaryType, salaryAmount: Number(salary) || 0, ...hr,
      };
      if (storeId && storeId !== member!.branchId) patch.storeId = storeId;
      if (givingLogin) { patch.loginEnabled = true; patch.password = password; }
      if (isSupabaseConfigured) {
        const r = await apiFetch(`/api/staff/${member!.id}`, { method: "PATCH", body: JSON.stringify(patch) });
        if (!r.ok || !r.json?.ok) return fail(r.json?.reason === "duplicate_code" ? "That employee code is already used." : r.json?.reason === "missing_email" ? "An email is needed for a CRM login." : r.json?.error || "Could not save the changes.");
        await refreshTeam();
      } else updateStaff(member!.id, { ...hr, name: name.trim(), phone: phone.trim(), email: email.trim(), roleId, department: department.trim(), designation: designation.trim(), salaryType, salaryAmount: Number(salary) || 0, branch: store?.name ?? member!.branch, branchId: storeId || member!.branchId });
      toast.success("Employee updated", { description: name.trim() });
      onSaved?.(member!.id); onClose();
    } finally { setSaving(false); }
  }

  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={editing ? UserCog : UserPlus} width="max-w-3xl" title={editing ? "Edit employee" : "Add employee"}
      subtitle={editing ? `${member!.name}${member!.employeeCode ? ` · ${member!.employeeCode}` : ""}` : "Profile, pay and attendance rules in one place."} canEdit={can("manage_users") || can("edit_users") || can("add_user")}
      footer={<div className="flex items-center justify-between gap-3"><p role="alert" className="min-w-0 truncate text-[12.5px] font-semibold text-rose-600">{error}</p><div className="flex shrink-0 gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>{editing ? "Save changes" : "Add employee"}</Button></div></div>}>
      <div className="space-y-6">
        <div>
          <Label>Employee type</Label>
          <div className="mt-1.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[{ v: true, t: "CRM user", s: "Has a login. Attendance is clocked from login to logout." }, { v: false, t: "Non-CRM employee", s: "No login. Attendance is marked by hand." }].map((o) => (
              <button key={String(o.v)} type="button" aria-pressed={crm === o.v} disabled={wasCrm && !o.v} onClick={() => setCrm(o.v)}
                className={cn("rounded-xl border px-3.5 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-50", crm === o.v ? "border-[#4361EE] bg-[#EEF1FD] ring-2 ring-[#4361EE]/15" : "border-input bg-card hover:border-[#4361EE]/40")}>
                <span className="block text-[13px] font-semibold text-foreground">{o.t}</span><span className="block text-[12px] text-muted-foreground">{o.s}</span>
              </button>
            ))}
          </div>
          {wasCrm && <p className="mt-1.5 text-[12px] text-muted-foreground">To switch a CRM user off, disable their login in Roles &amp; Permissions.</p>}
        </div>

        <Section title="Personal">
          <div><Label>Full name *</Label><Input className="mt-1.5" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ravi Kumar" /></div>
          <div><Label>Phone</Label><Input className="mt-1.5" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" /></div>
          <div><Label>Email{crm ? " *" : ""}</Label><Input className="mt-1.5" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={crm ? "Used to sign in" : "Optional"} disabled={editing && wasCrm} /></div>
          <div><Label>Date of birth</Label><div className="mt-1.5"><DateTimeField value={dob ? dayToIso(dob) : ""} onChange={(iso) => setDob(isoToDay(iso))} title="Date of birth" /></div></div>
          <div className="sm:col-span-2"><Label>Address</Label><Textarea className="mt-1.5 min-h-[56px]" value={address} onChange={(e) => setAddress(e.target.value)} /></div>
          <div className="sm:col-span-2"><Label>Emergency contact</Label><Input className="mt-1.5" value={emergency} onChange={(e) => setEmergency(e.target.value)} placeholder="Name and phone number" /></div>
        </Section>

        <Section title="Employment">
          <div><Label>Employee code</Label><Input className="mt-1.5" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. EMP-014" /></div>
          <div><Label>Joining date</Label><div className="mt-1.5"><DateTimeField value={joined ? dayToIso(joined) : ""} onChange={(iso) => setJoined(isoToDay(iso))} title="Joining date" /></div></div>
          <div><Label>Store *</Label><Select className="mt-1.5 h-[38px]" value={storeId} onChange={(e) => setStoreId(e.target.value)} options={liveStores.map((s) => ({ label: s.name, value: s.id }))} placeholder="Select store" disabled={!canViewAllShops && liveStores.length <= 1 && !!storeId} /></div>
          <div><Label>Job role *</Label><Select className="mt-1.5 h-[38px]" value={roleId} onChange={(e) => { setRoleId(e.target.value); if (!editing) setTrack(!ORG_ADMIN_ROLE_IDS.has(e.target.value)); }} options={roles.map((r) => ({ label: r.label, value: r.id }))} placeholder="Select role" /></div>
          <div><Label>Department</Label><Input className="mt-1.5" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="e.g. Service, Sales, Accounts" /></div>
          <div><Label>Designation</Label><Input className="mt-1.5" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="e.g. Senior Technician" /></div>
        </Section>

        <Section title="Salary">
          <div><Label>Pay type</Label><Select className="mt-1.5 h-[38px]" value={salaryType} onChange={(e) => setSalaryType(e.target.value as SalaryType)} options={SALARY_TYPES.map((t) => ({ label: t.label, value: t.value }))} /></div>
          <div><Label>{salaryType === "monthly" ? "Monthly salary (₹)" : salaryType === "daily" ? "Daily wage (₹)" : salaryType === "hourly" ? "Hourly rate (₹)" : "Amount (₹)"}</Label><Input className="mt-1.5 tabular-nums" inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" /></div>
        </Section>

        <Section title="Attendance" hint={crm ? "Login time is the attendance. A day counts as full or half by the hours worked, breaks excluded." : "Nobody is logged in for this employee, so mark them present or absent on the Attendance page each day."}>
          <div className="sm:col-span-2"><SwitchRow checked={track} onChange={setTrack} title="Include in attendance" description={crm ? "Off for owners and anyone who should not be clocked." : "Off to leave this employee out of the attendance sheet."} /></div>
          {track && (<>
            <div><Label>Shift starts</Label><div className="mt-1.5"><TimePicker value={start} onChange={setStart} className="h-[38px]" /></div></div>
            <div><Label>Shift ends</Label><div className="mt-1.5"><TimePicker value={end} onChange={setEnd} className="h-[38px]" /></div></div>
            <div className="sm:col-span-2">
              <Label>Weekly off</Label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {WEEKDAYS.map((d, i) => { const on = weekOff.includes(i); return (
                  <button key={d} type="button" aria-pressed={on} onClick={() => setWeekOff((w) => (on ? w.filter((x) => x !== i) : [...w, i].sort()))}
                    className={cn("h-[34px] min-w-[52px] rounded-full border px-3 text-[12.5px] font-semibold transition", on ? "border-[#4361EE] bg-[#EEF1FD] text-[#3347B8]" : "border-input bg-card text-muted-foreground hover:border-[#4361EE]/40")}>{d}</button>
                ); })}
              </div>
            </div>
            <div><Label>Late after (grace minutes)</Label><Input className="mt-1.5 tabular-nums" inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value.replace(/\D/g, ""))} /><p className="mt-1 text-[12px] text-muted-foreground">Late means signing in more than {grace || 0} min after {formatHHmm(start)}.</p></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Full day (hours)</Label><Input className="mt-1.5 tabular-nums" inputMode="decimal" value={fullH} onChange={(e) => setFullH(e.target.value.replace(/[^0-9.]/g, ""))} /></div>
              <div><Label>Half day (hours)</Label><Input className="mt-1.5 tabular-nums" inputMode="decimal" value={halfH} onChange={(e) => setHalfH(e.target.value.replace(/[^0-9.]/g, ""))} /></div>
            </div>
            <p className="text-[12px] text-muted-foreground sm:col-span-2">Shift {formatHHmm(start)} to {formatHHmm(end)}. Worked time of at least {fullH || 0} h is a full day, {halfH || 0} h a half day, anything less is short hours (counts as absent).</p>
          </>)}
        </Section>

        {(givingLogin || (editing && !wasCrm && crm)) && (
          <Section title="CRM login" hint={editing ? "Giving this employee a login switches their attendance to automatic." : "They sign in with this email and password."}>
            <div><Label>Password *</Label><Input className="mt-1.5" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            <div><Label>Confirm password *</Label><Input className="mt-1.5" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
          </Section>
        )}
      </div>
    </RoxCenteredForm>
  );
}
