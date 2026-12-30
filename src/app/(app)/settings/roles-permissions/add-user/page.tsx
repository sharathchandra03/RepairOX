"use client";

import { BackPill } from "@/components/common/back-pill";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Mail, Phone, ShieldCheck, Building2, UserPlus, Check,
  Lock, Eye, EyeOff, KeyRound, Wallet, AlertCircle, MapPin,
} from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { InfoHint } from "@/components/ui/info-hint";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, NumericInput } from "@/components/ui/input";
import { WORKSPACE_MAP, type PermissionKey } from "@/lib/permissions";
import { usePermissions, resolveGrantedKeys } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { RequireCapability } from "@/components/common/require-capability";
import { CAP } from "@/lib/capabilities";
import {
  BRANCHES, SALARY_TYPES, validatePassword, PASSWORD_MIN_LENGTH,
} from "@/lib/auth";
import { cn } from "@/lib/utils";

/* Org-admin roles a non-org-admin may never assign (mirrors the server guard). */
const ORG_ADMIN_ROLE_IDS = new Set(["master_shop_owner", "platform_owner", "developer_admin"]);

export default function AddStaffPage() {
  // Route guard: only users with the ADD USER capability may open this page.
  return (
    <RequireCapability
      anyOf={CAP.admin.addUser}
      title="You can't add users"
      description="Your role doesn't include the Add User permission. Ask an administrator to grant it in Settings → Roles & Permissions."
    >
      <AddStaffInner />
    </RequireCapability>
  );
}

function AddStaffInner() {
  const router = useRouter();
  const { allRoles, addStaff, landingForRole, grants, can, adminRoleId } = usePermissions();

  // ── Delegation-aware role list: a creator without full authority may only
  //    assign a role whose permission set is a SUBSET of their own (and never
  //    an org-admin role). This mirrors the server-side escalation guard so the
  //    dropdown never even offers a role the server would reject. ──
  const callerCanDelegateAll = can("full_access") || ORG_ADMIN_ROLE_IDS.has(adminRoleId);
  const myKeys = useMemo(() => resolveGrantedKeys(grants, adminRoleId), [grants, adminRoleId]);
  const assignableRoles = useMemo(() => {
    if (callerCanDelegateAll) return allRoles;
    return allRoles.filter((r) => {
      if (ORG_ADMIN_ROLE_IDS.has(r.id)) return false;
      const roleKeys = resolveGrantedKeys(grants, r.id);
      // Every key the target role carries must be one the caller can delegate.
      for (const k of roleKeys) {
        const key = k as string;
        if (key === "full_access" || key === "*") return false;
        if (!myKeys.has(k as PermissionKey)) return false;
      }
      return true;
    });
  }, [allRoles, grants, myKeys, callerCanDelegateAll]);
  // Real stores from the organization (falls back to the legacy static list in
  // local/demo mode). The chosen store NAME is sent to /api/staff, which
  // resolves it to the store's branch_id — so the new employee is truly scoped
  // to that store's data.
  const { stores, canViewAllShops } = useStoreContext();
  const storeOptions = stores.length > 0
    ? stores.map((s) => ({ label: s.name, value: s.name }))
    : BRANCHES.map((b) => ({ label: b, value: b }));
  // Multi-store assignment is only meaningful when the org has >1 store AND the
  // creator can place users across stores (owner / multi-store authority).
  const canAssignMultipleStores = canViewAllShops && stores.length > 1;

  // Branch Manager / Store Manager is the default for a new hire. Prefer a
  // store-manager id, then a branch-manager id, then the canonical
  // "shop_owner_branch_manager" (RepairOX's Branch Manager role), and finally
  // fall back to the first role the caller is actually allowed to assign.
  // Only ever default to a role within assignableRoles (never one the server
  // would reject).
  const defaultRole =
    assignableRoles.find((r) => r.id === "store_manager")?.id
    ?? assignableRoles.find((r) => r.id === "branch_manager")?.id
    ?? assignableRoles.find((r) => r.id === "shop_owner_branch_manager")?.id
    ?? assignableRoles[0]?.id ?? allRoles[0].id;

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [hasLogin, setHasLogin] = useState(true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [roleId, setRoleId] = useState(defaultRole);
  const [branch, setBranch] = useState<string>(BRANCHES[0]);
  // Extra stores (beyond the home branch) this user may also work in. Stored as
  // branches.id. The home store is excluded (it's granted automatically).
  const [additionalStoreIds, setAdditionalStoreIds] = useState<string[]>([]);
  const [salaryType, setSalaryType] = useState<string>("monthly");
  const [salaryAmount, setSalaryAmount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Default the store once the list loads (so we never submit a stale
  // placeholder that doesn't match an actual store). Prefer "Indiranagar"
  // (case-insensitive) when it exists, otherwise fall back to the first store.
  useEffect(() => {
    if (stores.length > 0 && !stores.some((s) => s.name === branch)) {
      const indiranagar = stores.find((s) => s.name.trim().toLowerCase() === "indiranagar");
      setBranch((indiranagar ?? stores[0]).name);
    }
  }, [stores]); // eslint-disable-line react-hooks/exhaustive-deps

  const role = allRoles.find((r) => r.id === roleId) ?? allRoles[0];
  const landingLabel = useMemo(() => {
    const dest = landingForRole(roleId);
    if (dest === "/workspaces") return "Welcome screen, then their first permitted module";
    const w = Object.values(WORKSPACE_MAP).find((x) => x.homeHref === dest);
    return w ? `Straight to ${w.label}` : "Their permitted dashboard";
  }, [roleId, landingForRole]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError("Please enter the staff member's full name.");
      return;
    }
    if (hasLogin) {
      if (!email.trim()) {
        setError("Email is required to create a login account.");
        return;
      }
      const pw = validatePassword(password, confirm);
      if (!pw.ok) {
        setError(pw.message!);
        return;
      }
    }

    setLoading(true);
    // Exclude the home store from the additional grants (it's granted anyway).
    const homeStoreId = stores.find((s) => s.name === branch)?.id;
    const extraStoreIds = additionalStoreIds.filter((id) => id !== homeStoreId);
    const result = await addStaff({
      name,
      phone,
      email,
      hasLogin,
      password: hasLogin ? password : undefined,
      roleId,
      branch,
      additionalStoreIds: canAssignMultipleStores ? extraStoreIds : undefined,
      salaryType: salaryType as any,
      salaryAmount,
    });

    if (!result.ok) {
      setLoading(false);
      if (result.reason === "plan_limit") setError("Your plan's user limit is reached. Upgrade in Settings > Store > Billing & Plan to add more users.");
      else if (result.reason === "duplicate_email") setError("A staff member with this email already exists.");
      else if (result.reason === "missing_password") setError("A password is required for login access.");
      else if (result.reason === "missing_email") setError("Email is required to create a login account.");
      else setError(result.error ? `Could not create the staff member: ${result.error}` : "Something went wrong creating the staff member. Please try again.");
      return;
    }

    router.push("/settings/roles-permissions?created=1");
  }

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Roles & Permissions", href: "/settings/roles-permissions" }, { label: "Add User" }]}
      title="Add staff member"
      description="Create the employee's profile and their RepairOX login in one step. You choose their role — they never choose it themselves."
      icon={UserPlus}
      actions={<BackPill href="/settings/roles-permissions" />}
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
        <form onSubmit={onSubmit} className="space-y-5">
          {/* ── Profile ── */}
          <SettingsSection title="Personal details" icon={UserPlus} tone="blue" bodyClassName="space-y-4 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="name">Full name *</Label>
                <Input id="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya Menon" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="phone">Phone number</Label>
                <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" iconLeft={<Phone className="h-4 w-4" />} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email" className="flex items-center gap-1">
                Email address {hasLogin && <span className="rox-req text-rose-500">*</span>}
                {hasLogin && <InfoHint>This email becomes their login username.</InfoHint>}
              </Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" iconLeft={<Mail className="h-4 w-4" />} />
            </div>
          </SettingsSection>
          {/* ── Login credentials ── */}
          <SettingsSection title="Login access" icon={KeyRound} tone="indigo" bodyClassName="space-y-4 p-5">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1">
                Staff member need login credentials?
                <InfoHint>
                  {hasLogin
                    ? "A real login account will be created. They can sign in with the email and password below."
                    : "Only a staff profile is created — no login account, no dashboard access."}
                </InfoHint>
              </Label>
              <div className="ml-[3px] inline-flex items-center gap-1 rounded-full border border-border bg-muted p-1">
                {[
                  { v: true, label: "Yes" },
                  { v: false, label: "No" },
                ].map((opt) => (
                  <button
                    key={String(opt.v)}
                    type="button"
                    onClick={() => setHasLogin(opt.v)}
                    data-active={hasLogin === opt.v}
                    className={cn(
                      "rox-strip-tab rounded-full px-3.5 py-1 text-xs font-semibold",
                      hasLogin === opt.v ? "bg-[#4361EE] text-white shadow-sm" : "text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            {hasLogin && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="password">Login password *</Label>
                  <Input
                    id="password"
                    type={showPw ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                    iconLeft={<Lock className="h-4 w-4" />}
                    iconRight={
                      <button type="button" onClick={() => setShowPw(!showPw)} aria-label="Toggle password" className="text-muted-foreground hover:text-foreground">
                        {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirm">Confirm password *</Label>
                  <Input
                    id="confirm"
                    type={showPw ? "text" : "password"}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Re-enter password"
                    iconLeft={<Lock className="h-4 w-4" />}
                  />
                </div>
              </div>
            )}
          </SettingsSection>
          {/* ── Role & access ── */}
          <SettingsSection title="Role & access" icon={ShieldCheck} tone="violet" bodyClassName="space-y-4 p-5">
            <div className="space-y-1.5">
              <Label htmlFor="role">Assign role</Label>
              <Select
                id="role"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                options={assignableRoles.map((r) => ({ label: r.label, value: r.id }))}
              />
            </div>
          </SettingsSection>
          {/* ── Store assignment ── */}
          <SettingsSection title="Store assignment" icon={Building2} tone="teal" bodyClassName="space-y-4 p-5">
            <div className="space-y-1.5">
              <Label htmlFor="branch" className="flex items-center gap-1">
                Home store
                {canAssignMultipleStores && <InfoHint>Their primary store. Grant access to more stores below.</InfoHint>}
              </Label>
              <Select
                id="branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                options={storeOptions}
              />
            </div>
            {/* Additional store access (multi-store) — only when the org has
                more than one store and the creator can assign across stores. */}
            {canAssignMultipleStores && (
              <div className="space-y-2">
                <Label className="flex items-center gap-1">
                  Additional store access
                  <InfoHint>
                    Let this user work records (including leads in Multi-Store mode) in these stores too. Their home store is always included.
                  </InfoHint>
                </Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {stores.map((s) => {
                    const isHome = s.name === branch;
                    const checked = isHome || additionalStoreIds.includes(s.id);
                    return (
                      <div
                        key={s.id}
                        className={cn(
                          "flex items-center gap-2.5 rounded-xl border-[1.5px] px-3 py-2.5 text-[13px] transition",
                          isHome
                            ? "cursor-default border-[#4361EE] bg-[#F5F7FF]"
                            : checked
                            ? "cursor-pointer border-[#4361EE] bg-[#F5F7FF]"
                            : "cursor-pointer border-border bg-card hover:border-[#4361EE]/40",
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={isHome}
                          aria-label={`Allow access to ${s.name}`}
                          onChange={(next) => {
                            setAdditionalStoreIds((prev) =>
                              next ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                            );
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                        {isHome && (
                          <span className="shrink-0 rounded-full bg-[#4361EE]/10 px-2 py-0.5 text-[10px] font-semibold text-[#4361EE]">Home</span>
                        )}
                        {!s.isActive && !isHome && (
                          <span className="shrink-0 text-[10px] text-amber-600">Inactive</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                  <Building2 className="mt-0.5 h-3 w-3 shrink-0 text-[#4361EE]" />
                  To give access to every store, grant the <span className="font-medium">Multi-Store Access</span> permission in the user's role instead.
                </p>
              </div>
            )}
          </SettingsSection>
          {/* ── Salary ── */}
          <SettingsSection title="Salary" icon={Wallet} tone="emerald" bodyClassName="space-y-4 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="salary-type">Salary type</Label>
                <Select
                  id="salary-type"
                  value={salaryType}
                  onChange={(e) => setSalaryType(e.target.value)}
                  options={SALARY_TYPES.map((s) => ({ label: s.label, value: s.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salary-amount" className="flex items-center gap-1">
                  {salaryType === "monthly" ? "Monthly salary amount" : "Salary amount"} (₹)
                  <InfoHint>Saved to the staff profile and made available to Payroll &amp; Accounts.</InfoHint>
                </Label>
                <NumericInput id="salary-amount" value={salaryAmount} onChange={setSalaryAmount} min={0} placeholder="0" />
              </div>
            </div>
          </SettingsSection>
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 rounded-2xl border border-border bg-[#EEF1FD]/60 px-5 py-3">
            <Button type="button" variant="outline" size="lg" className="rounded-full" onClick={() => router.push("/settings/roles-permissions")}>
              Cancel
            </Button>
            <Button type="submit" size="lg" loading={loading} className="gap-1.5 rounded-full">
              <Check className="h-4 w-4" /> Create staff member
            </Button>
          </div>
        </form>
        {/* Live role preview */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-lg brand-gradient text-white shadow-glow">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-bold leading-tight">{role.label}</p>
                <p className="text-[11px] text-muted-foreground">What this role can access</p>
              </div>
            </div>
            <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-600">{role.summary}</p>

            <p className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Module access</p>
            <div className="flex flex-wrap gap-1.5">
              {role.workspaces.map((w) => {
                const wd = WORKSPACE_MAP[w];
                return (
                  <span key={w} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${wd.bg} ${wd.color}`}>
                    {wd.label}
                  </span>
                );
              })}
            </div>

            <div className="mt-4 flex items-start gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4361EE]" />
              <p className="text-[11.5px] leading-relaxed text-zinc-600">
                After login: <span className="font-semibold text-zinc-800">{landingLabel}</span>
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl border border-dashed border-[#B3BFF6] bg-[#EEF1FD] p-4">
            <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4361EE]" />
            <p className="text-[12px] leading-relaxed text-[#3347D6]">
              Fine-tune exactly what this role can do any time from the Permission Matrix tab — every login picks up the change on refresh.
            </p>
          </div>
        </div>
      </div>
    </SettingsPage>
  );
}
