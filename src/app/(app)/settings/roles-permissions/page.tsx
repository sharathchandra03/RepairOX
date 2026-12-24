"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RotateCcw, Eye, CheckCircle2, Trash2, Mail, UserCog, KeyRound, ShieldCheck, MoreHorizontal, Power, Ban, Phone, Sparkles, CircleUser, Users, UserPlus, LayoutGrid } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SettingsPage, SettingsNote } from "@/components/settings/settings-page";
import { FormSectionCard } from "@/components/common/form-section-card";
import { TableSearch } from "@/components/common/table-utility-bar";
import { Pagination } from "@/components/ui/pagination";
import { RoxTableCard, RoxTableHead, RoxHeadRow, RoxTableRow, RoxTableCell } from "@/components/ui/rox-table";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar } from "@/components/ui/avatar";
import { SegmentedTabs } from "@/components/ui/tabs";
import { Dropdown, MenuItem, MenuLabel } from "@/components/ui/dropdown";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Can } from "@/components/common/can";
import { RequireCapability } from "@/components/common/require-capability";
import { CAP } from "@/lib/capabilities";


import { ChangeRoleDrawer } from "@/components/settings/change-role-drawer";
import { ChangeStoreDrawer } from "@/components/settings/change-store-drawer";
import { useStoreContext } from "@/lib/store-context";
import { DeleteMemberDialog } from "@/components/settings/delete-member-dialog";
import { ResetPasswordDrawer } from "@/components/settings/reset-password-drawer";
import { UserDetailsDrawer } from "@/components/settings/user-details-drawer";
import { WORKSPACE_MAP, type PermissionKey, type RoleDef, type WorkspaceId } from "@/lib/permissions";
import { usePermissions } from "@/lib/permissions-context";

import type { TeamMember } from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { FEATURE_REGISTRY, featuresByWorkspace, type VisibilityMode, type FeatureEntry } from "@/lib/feature-visibility";
import { getDemoVisitCount } from "@/lib/demo-tracking";
import { RolesListTab } from "@/components/settings/roles/simple-roles";
import { AccessEditor } from "@/components/settings/roles/access-editor";


/* ─── User category — groups roles into the four People buckets ──────────
   Management · Sales Agent · Technicians · Accounts. A user's category is
   derived from their ROLE (never stored separately), so adding a user with
   any of these roles files them under the right bucket automatically. Custom
   roles fall back to their workspaces / permission shape. */
type UserCategory = "management" | "sales" | "technician" | "accounts";

const ROLE_CATEGORY: Record<string, UserCategory> = {
  platform_owner: "management",
  developer_admin: "management",
  master_shop_owner: "management",
  shop_owner_branch_manager: "management",
  reception: "management",
  read_only_user: "management",
  sales_agent: "sales",
  sales_executive: "sales",
  technician: "technician",
  senior_technician: "technician",
  field_manager: "technician",
  ninja: "technician",
  cashier_accounts: "accounts",
  inventory_manager: "accounts",
};

/** Resolve the bucket for a role. Known roles use the map above; unknown
 *  (custom) roles are classified from their permission shape so a newly
 *  created role still lands in a sensible bucket. */
function categoryForRole(role: RoleDef | undefined, roleId: string): UserCategory {
  if (ROLE_CATEGORY[roleId]) return ROLE_CATEGORY[roleId];
  const perms = role?.permissions;
  const has = (k: string) =>
    perms === "all" || (Array.isArray(perms) && perms.includes(k as PermissionKey));
  // Management: can administer users / roles / branches, or full access.
  if (perms === "all" || has("manage_users") || has("manage_roles") || has("add_user") || has("full_access"))
    return "management";
  // Accounts: billing / ledger / inventory ownership.
  if (has("post_to_ledger") || has("manage_payments") || has("view_ledger") || has("manage_inventory") || has("manage_refunds"))
    return "accounts";
  // Sales: lead / sales ownership.
  if (has("leads_sales_agent") || has("manage_sales") || has("route_leads") || has("leads_view"))
    return "sales";
  // Technician: repair / field work.
  if (has("update_repair_status") || has("assign_technician") || has("manage_field_jobs") || has("update_pickup") || has("view_field_jobs"))
    return "technician";
  return "management";
}

const USER_CATEGORY_TABS: { value: UserCategory; label: string }[] = [
  { value: "management", label: "Management" },
  { value: "sales", label: "Sales Agent" },
  { value: "technician", label: "Technicians" },
  { value: "accounts", label: "Accounts" },
];

const STATUS_TONE: Record<TeamMember["status"], "success" | "warning" | "danger"> = {
  active: "success", invited: "warning", suspended: "danger",
};
const STATUS_LABEL: Record<TeamMember["status"], string> = {
  active: "Active", invited: "Invited", suspended: "Suspended",
};

type TabId = "roles" | "permissions" | "users" | "visibility";
const TABS: { id: TabId; label: string }[] = [
  { id: "roles", label: "Roles" },
  { id: "permissions", label: "Access & Permissions" },
  { id: "users", label: "Users" },
  { id: "visibility", label: "Coming Soon & Demo" },
];

export default function RolesPermissionsPage() {
  // Route-level guard: visible ONLY to users who can manage roles. The server
  // + RLS remain the real enforcement.
  return (
    <RequireCapability anyOf={CAP.admin.manageRoles}>
      <RolesPermissionsInner />
    </RequireCapability>
  );
}

function RolesPermissionsInner() {
  const {
    allRoles, getRoleById, team, setMemberRole, setMemberStore, deleteMember,
    resetPassword, setStaffStatus, toggleLogin,
    featureVisibility, setFeatureVisibility, setFeatureVisibilityBulk,
    adminRoleId, demoRoleIds, toggleDemoRole, resetDemo,
  } = usePermissions();

  const [tab, setTab] = useState<TabId>("roles");
  const [activeRoleId, setActiveRoleId] = useState(allRoles[0].id);
  // Set when "Edit this person's access" is chosen on the Users tab → opens the Access editor on that person.
  const [accessPersonId, setAccessPersonId] = useState("");
  const [createdToast, setCreatedToast] = useState(false);

  // Coming back from the Add Staff form — jump to the Users tab and confirm.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("created") === "1") {
      setTab("users");
      setCreatedToast(true);
      window.history.replaceState(null, "", "/settings/roles-permissions");
      const t = setTimeout(() => setCreatedToast(false), 3000);
      return () => clearTimeout(t);
    }
  }, []);

  const canSeeVisibility = adminRoleId === "platform_owner" || adminRoleId === "master_shop_owner";
  const tabs = TABS.filter((t) => t.id !== "visibility" || canSeeVisibility);

  const activeCount = team.filter((t) => t.status === "active").length;
  const pendingCount = team.filter((t) => t.status === "invited").length;
  const suspendedCount = team.filter((t) => t.status === "suspended").length;
  const noLogin = team.filter((t) => !t.loginEnabled).length;
  const TAB_HINT: Record<TabId, string> = {
    roles: "Job titles and what each one can do.",
    permissions: "Fine-tune access for a role or one person.",
    users: "Everyone who can sign in, and their role.",
    visibility: "Hide or tease pages per role.",
  };
  const TAB_ICON: Record<TabId, React.ComponentType<{ className?: string }>> = {
    roles: ShieldCheck, permissions: KeyRound, users: Users, visibility: Sparkles,
  };
  return (
    <SettingsPage
      breadcrumbs={[{ label: "Roles & Permissions", href: "/settings/roles-permissions" }, { label: TABS.find((t) => t.id === tab)?.label ?? "Roles" }]}
      title="Roles, Access & Permissions"
      description="Decide who works in RepairOX, what role they have and exactly which parts of the app they can open and change."
      lockControls={false}
      stats={[
        { label: "Staff", value: team.length },
        { label: "Active", value: activeCount, tone: "text-emerald-600" },
        { label: "Invited", value: pendingCount, tone: pendingCount ? "text-amber-600" : undefined },
        { label: "Suspended", value: suspendedCount, tone: suspendedCount ? "text-rose-600" : undefined },
        { label: "No login", value: noLogin },
        { label: "Roles", value: allRoles.length },
      ]}
      actions={
        <Can permission="manage_users">
          <Link href="/settings/roles-permissions/add-user">
            <Button size="sm" className="gap-1.5 rounded-full px-4"><UserPlus className="h-3.5 w-3.5" /> Add staff</Button>
          </Link>
        </Can>
      }
    >
      <div className="flex flex-col gap-2 border-b-2 border-[#DCE3FC] pb-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedTabs
          value={tab}
          onChange={(v) => setTab(v as TabId)}
          options={tabs.map((t) => {
            const Icon = TAB_ICON[t.id];
            return { value: t.id, label: <span className="inline-flex items-center gap-1.5"><Icon className="h-4 w-4" />{t.label}</span> };
          })}
        />
        <p className="text-[12px] font-medium text-muted-foreground">{TAB_HINT[tab]}</p>
      </div>

      <div className="min-w-0">
        {tab === "roles" && (
          <RolesListTab
            onEditPermissions={(id) => { setActiveRoleId(id); setTab("permissions"); }}
            onOpenUsers={() => setTab("users")}
          />
        )}
        {tab === "permissions" && (
          <AccessEditor key={`${activeRoleId}:${accessPersonId}`} initialRoleId={activeRoleId} initialPersonId={accessPersonId} />
        )}
        {tab === "users" && (
          <UsersTab
            team={team}
            allRoles={allRoles}
            getRoleById={getRoleById}
            setMemberRole={setMemberRole}
            setMemberStore={setMemberStore}
            deleteMember={deleteMember}
            resetPassword={resetPassword}
            setStaffStatus={setStaffStatus}
            toggleLogin={toggleLogin}
            onEditAccess={(id) => { setAccessPersonId(id); setTab("permissions"); }}
          />
        )}
        {tab === "visibility" && (
          <FeatureVisibilityTab
            allRoles={allRoles}
            featureVisibility={featureVisibility}
            setFeatureVisibility={setFeatureVisibility}
            setFeatureVisibilityBulk={setFeatureVisibilityBulk}
            activeRoleId={activeRoleId}
            setActiveRoleId={setActiveRoleId}
            demoRoleIds={demoRoleIds}
            toggleDemoRole={toggleDemoRole}
            resetDemo={resetDemo}
          />
        )}
      </div>
      {createdToast && (
        <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-emerald-200 bg-white px-4 py-2.5 text-[12.5px] font-medium text-emerald-700 shadow-[0_12px_40px_-12px_rgba(20,30,80,0.25)]">
          <CheckCircle2 className="h-4 w-4" />
          Staff member created and login account is ready.
        </div>
      )}
    </SettingsPage>
  );
}
/* ─────────────────────────────────────────────────────────────────────────
   TAB 3 — Users & Assignment
   Every login, their assigned role, workspace access and branch — with
   change-role and remove actions. Ported from the old settings/users page.
   ───────────────────────────────────────────────────────────────────────── */
function UsersTab({
  team, allRoles, getRoleById, setMemberRole, setMemberStore, deleteMember,
  resetPassword, setStaffStatus, toggleLogin, onEditAccess,
}: {
  onEditAccess: (staffId: string) => void;
  team: TeamMember[];
  allRoles: RoleDef[];
  getRoleById: ReturnType<typeof usePermissions>["getRoleById"];
  setMemberRole: ReturnType<typeof usePermissions>["setMemberRole"];
  setMemberStore: ReturnType<typeof usePermissions>["setMemberStore"];
  deleteMember: ReturnType<typeof usePermissions>["deleteMember"];
  resetPassword: ReturnType<typeof usePermissions>["resetPassword"];
  setStaffStatus: ReturnType<typeof usePermissions>["setStaffStatus"];
  toggleLogin: ReturnType<typeof usePermissions>["toggleLogin"];
}) {
  const { currentUser } = usePermissions();
  const { stores } = useStoreContext();
  const selfEmail = currentUser?.email ?? "";

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | UserCategory>("all");
  const [viewing, setViewing] = useState<TeamMember | null>(null);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [changingStore, setChangingStore] = useState<TeamMember | null>(null);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [resetting, setResetting] = useState<TeamMember | null>(null);
  const [resettingMode, setResettingMode] = useState<"reset" | "enable">("reset");
  const [suspending, setSuspending] = useState<TeamMember | null>(null);

  // Each user's category is DERIVED from their role (never stored). Adding a
  // user with any role files them under the matching bucket automatically.
  const categoryOf = useMemo(() => {
    const m = new Map<string, UserCategory>();
    for (const t of team) m.set(t.email, categoryForRole(getRoleById(t.roleId), t.roleId));
    return m;
  }, [team, getRoleById]);

  const categoryCounts = useMemo(() => {
    const c: Record<UserCategory, number> = { management: 0, sales: 0, technician: 0, accounts: 0 };
    for (const t of team) c[categoryOf.get(t.email) ?? "management"]++;
    return c;
  }, [team, categoryOf]);

  const rows = team.filter((t) => {
    const okQuery = (t.name + t.email + t.roleId).toLowerCase().includes(query.toLowerCase());
    const okCategory = category === "all" || categoryOf.get(t.email) === category;
    return okQuery && okCategory;
  });

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = rows.slice((safePage - 1) * pageSize, safePage * pageSize);
  function changeRole(email: string, roleId: string) {
    setMemberRole(email, roleId);
    setEditing(null);
  }

  function confirmRemove() {
    if (!removing) return;
    deleteMember(removing.email);
    setRemoving(null);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedTabs
          size="sm"
          value={category}
          onChange={(v) => { setCategory(v as "all" | UserCategory); setPage(1); }}
          options={[
            { label: `All (${team.length})`, value: "all" },
            ...USER_CATEGORY_TABS.map((c) => ({ label: `${c.label} (${categoryCounts[c.value]})`, value: c.value })),
          ]}
        />
        <TableSearch
          value={query}
          onChange={(v) => { setQuery(v); setPage(1); }}
          placeholder="Search staff by name, email or role…"
          animatedPrefix="Search by "
          animatedWords={["name", "email", "role"]}
          className="lg:w-[320px]"
        />
      </div>

      <RoxTableCard>
        <colgroup>
          <col className="w-[30%]" />
          <col className="w-[19%]" />
          <col className="w-[15%]" />
          <col className="w-[15%]" />
          <col className="w-[13%]" />
          <col className="w-[8%]" />
        </colgroup>
        <RoxTableHead top={0}>
          <RoxHeadRow>
            <th className="px-5 py-4">Member</th>
            <th className="px-3 py-4">Role &amp; Access</th>
            <th className="px-3 py-4">Modules</th>
            <th className="px-3 py-4">Store</th>
            <th className="px-3 py-4">Status</th>
            <th className="px-3 py-4 pr-5 text-right">Actions</th>
          </RoxHeadRow>
        </RoxTableHead>
        <tbody>
          {paged.length === 0 && (
            <tr className="border-t border-zinc-500">
              <td colSpan={6} className="px-5 py-12 text-center text-[13px] text-muted-foreground">
                {team.length === 0 ? "No staff yet. Add your first staff member." : "No staff match this search."}
              </td>
            </tr>
          )}
          {paged.map((t) => {
            const role = getRoleById(t.roleId);
            const isSelf = t.email === selfEmail;
            const moduleCount = role?.workspaces.length ?? 0;
            return (
              <RoxTableRow key={t.email} className="border-t border-zinc-500">
                <RoxTableCell className="px-5">
                  <button type="button" onClick={() => setViewing(t)} title="View full user details" className="group flex w-full min-w-0 items-center gap-3 text-left">
                    <Avatar name={t.name} size={38} className="shrink-0 ring-2 ring-[#4361EE]/15" />
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-semibold text-[#2B3A9E] group-hover:underline">
                        {t.name}
                        {isSelf && <span className="ml-1.5 align-middle text-[11px] font-medium text-muted-foreground">(you)</span>}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-muted-foreground" title={t.email}>
                        <Mail className="h-3.5 w-3.5 shrink-0 opacity-70" /> <span className="truncate">{t.email}</span>
                      </p>
                      {t.phone && (
                        <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-muted-foreground">
                          <Phone className="h-3.5 w-3.5 shrink-0 opacity-70" /> {t.phone}
                        </p>
                      )}
                    </div>
                  </button>
                </RoxTableCell>
                <RoxTableCell>
                  <p className="truncate text-[13.5px] font-semibold text-foreground" title={role?.label ?? t.roleId}>{role?.label ?? t.roleId}</p>
                  <p className="mt-0.5 text-[12px] text-muted-foreground">{moduleCount === 0 ? "No modules" : `${moduleCount} module${moduleCount === 1 ? "" : "s"}`}</p>
                </RoxTableCell>
                <RoxTableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    {role?.workspaces.length ? role.workspaces.map((w) => {
                      const wd = WORKSPACE_MAP[w as WorkspaceId];
                      return (
                        <span key={w} title={wd.label} className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset ring-current/15", wd.bg, wd.color)}>
                          {wd.short}
                        </span>
                      );
                    }) : <span className="text-[13px] text-zinc-400">—</span>}
                  </div>
                </RoxTableCell>
                <RoxTableCell>
                  <span className="block truncate text-[13px] font-semibold text-foreground" title={t.branch}>{t.branch || "—"}</span>
                </RoxTableCell>
                <RoxTableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={STATUS_TONE[t.status]} dot={t.status === "active"}>{STATUS_LABEL[t.status]}</Badge>
                    {!t.loginEnabled && <Badge tone="neutral">No login</Badge>}
                  </div>
                </RoxTableCell>
                <RoxTableCell className="pr-5 text-right">
                  <Can permission="manage_users">
                    <div className="flex justify-end">
                      <Dropdown
                        align="right"
                        width="w-52"
                        trigger={({ toggle }) => (
                          <button onClick={toggle} aria-label={`Manage ${t.name}`}
                            className="grid h-9 w-9 place-items-center rounded-xl border border-input bg-card text-foreground/70 transition hover:border-[#4361EE]/50 hover:bg-[#EEF1FD] hover:text-[#3347D6]">
                            <MoreHorizontal className="h-[18px] w-[18px]" />
                          </button>
                        )}
                      >
                        {(close) => (
                          <>
                            <MenuLabel>Manage access</MenuLabel>
                            <MenuItem icon={CircleUser} onClick={() => { setViewing(t); close(); }}>View details</MenuItem>
                            <MenuItem icon={ShieldCheck} onClick={() => { onEditAccess(t.id); close(); }}>Edit this person&apos;s access</MenuItem>
                            <MenuItem icon={UserCog} onClick={() => { setEditing(t); close(); }}>Change role</MenuItem>
                            <MenuItem icon={KeyRound} onClick={() => { setResettingMode("reset"); setResetting(t); close(); }}>Reset password</MenuItem>
                            {t.loginEnabled ? (
                              <MenuItem icon={Power} onClick={() => { toggleLogin(t.id, false); close(); }}>Disable login</MenuItem>
                            ) : (
                              <MenuItem icon={Power} onClick={() => { setResettingMode("enable"); setResetting(t); close(); }}>Enable login…</MenuItem>
                            )}
                            {t.status === "suspended" ? (
                              <MenuItem icon={CheckCircle2} onClick={() => { setStaffStatus(t.id, "active"); close(); }}>Activate access</MenuItem>
                            ) : (
                              <MenuItem icon={Ban} onClick={() => { setSuspending(t); close(); }}>Suspend access</MenuItem>
                            )}
                            {!isSelf && (
                              <>
                                <div className="my-1 h-px bg-border" />
                                <MenuItem icon={Trash2} danger onClick={() => { setRemoving(t); close(); }}>Remove account</MenuItem>
                              </>
                            )}
                          </>
                        )}
                      </Dropdown>
                    </div>
                  </Can>
                </RoxTableCell>
              </RoxTableRow>
            );
          })}
        </tbody>
      </RoxTableCard>
      <Pagination
        page={safePage}
        totalPages={totalPages}
        onPageChange={setPage}
        totalItems={rows.length}
        pageSize={pageSize}
        onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
        itemLabel="staff member"
      />
      <UserDetailsDrawer
        open={!!viewing}
        member={viewing}
        roles={allRoles}
        onClose={() => setViewing(null)}
        onChangeRole={(m) => { setViewing(null); setEditing(m); }}
        onChangeStore={(m) => { setViewing(null); setChangingStore(m); }}
        onResetPassword={(m, mode) => { setViewing(null); setResettingMode(mode ?? "reset"); setResetting(m); }}
        onToggleLogin={(id, enabled) => toggleLogin(id, enabled)}
        onSuspend={(m) => { setViewing(null); setSuspending(m); }}
        onActivate={(id) => setStaffStatus(id, "active")}
      />

      <ChangeRoleDrawer
        open={!!editing}
        onClose={() => setEditing(null)}
        memberName={editing?.name ?? ""}
        currentRoleId={editing?.roleId ?? allRoles[0].id}
        roles={allRoles}
        onConfirm={(roleId) => editing && changeRole(editing.email, roleId)}
      />

      <ChangeStoreDrawer
        open={!!changingStore}
        onClose={() => setChangingStore(null)}
        memberName={changingStore?.name ?? ""}
        currentStoreId={changingStore?.branchId ?? null}
        currentStoreName={changingStore?.branch ?? null}
        stores={stores}
        onConfirm={(storeId) => { if (changingStore) setMemberStore(changingStore.id, storeId); setChangingStore(null); }}
      />

      <ResetPasswordDrawer
        open={!!resetting}
        onClose={() => setResetting(null)}
        memberName={resetting?.name ?? ""}
        mode={resettingMode}
        email={resetting?.email}
        onConfirm={(password, opts) => {
          if (resetting) resetPassword(resetting.id, password, opts);
          setResetting(null);
        }}
      />

      <ConfirmDialog
        open={!!suspending}
        onClose={() => setSuspending(null)}
        title="Suspend this staff member?"
        description={`${suspending?.name ?? "They"} will lose access immediately and won't be able to log in until reactivated.`}
        confirmLabel="Suspend"
        onConfirm={() => {
          if (suspending) setStaffStatus(suspending.id, "suspended");
          setSuspending(null);
        }}
      />

      <DeleteMemberDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        member={removing}
        onConfirm={confirmRemove}
      />
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────
   TAB 4 — Feature Visibility
   Control which modules/pages are visible, shown as "Coming Soon", or
   completely hidden for each role. Only accessible to Platform Owner and
   Master Shop Owner.
   ───────────────────────────────────────────────────────────────────────── */

const VISIBILITY_OPTIONS: { mode: VisibilityMode; label: string; emoji: string; color: string; bg: string }[] = [
  { mode: "visible", label: "Visible", emoji: "✓", color: "text-emerald-700", bg: "bg-emerald-50 border-emerald-200 ring-emerald-200" },
  { mode: "coming_soon", label: "Coming Soon", emoji: "🚀", color: "text-amber-700", bg: "bg-amber-50 border-amber-200 ring-amber-200" },
  { mode: "hidden", label: "Hidden", emoji: "🔒", color: "text-zinc-500", bg: "bg-zinc-50 border-zinc-200 ring-zinc-200" },
];

function FeatureVisibilityTab({
  allRoles, featureVisibility, setFeatureVisibility, setFeatureVisibilityBulk,
  activeRoleId, setActiveRoleId, demoRoleIds, toggleDemoRole, resetDemo,
}: {
  allRoles: RoleDef[];
  featureVisibility: ReturnType<typeof usePermissions>["featureVisibility"];
  setFeatureVisibility: ReturnType<typeof usePermissions>["setFeatureVisibility"];
  setFeatureVisibilityBulk: ReturnType<typeof usePermissions>["setFeatureVisibilityBulk"];
  activeRoleId: string;
  setActiveRoleId: (id: string) => void;
  demoRoleIds: string[];
  toggleDemoRole: (roleId: string, enabled: boolean) => void;
  resetDemo: () => void;
}) {
  const [query, setQuery] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const [visitCount, setVisitCount] = useState<number | null>(null);

  // Load demo visit count
  useEffect(() => {
    getDemoVisitCount().then(setVisitCount);
  }, []);

  const activeRole = allRoles.find((r) => r.id === activeRoleId) ?? allRoles[0];
  const grouped = featuresByWorkspace();
  const roleVisibility = featureVisibility[activeRoleId] ?? {};

  // Don't allow modifying platform_owner visibility (they always see everything)
  const isPlatformOwner = activeRoleId === "platform_owner";

  function getMode(featureId: string): VisibilityMode {
    return roleVisibility[featureId] ?? "visible";
  }

  function handleSetMode(featureId: string, mode: VisibilityMode) {
    if (isPlatformOwner) return;
    setFeatureVisibility(activeRoleId, featureId, mode);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1600);
  }

  function setAllInWorkspace(workspace: WorkspaceId, mode: VisibilityMode) {
    if (isPlatformOwner) return;
    const features = grouped[workspace];
    const updates: Record<string, VisibilityMode> = {};
    for (const f of features) updates[f.id] = mode;
    setFeatureVisibilityBulk(activeRoleId, updates);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1600);
  }

  const filteredGrouped = useMemo(() => {
    if (!query.trim()) return grouped;
    const q = query.toLowerCase();
    const result: Record<WorkspaceId, FeatureEntry[]> = { shop: [], leads: [], operations: [] };
    for (const [ws, features] of Object.entries(grouped) as [WorkspaceId, FeatureEntry[]][]) {
      result[ws] = features.filter((f) => f.label.toLowerCase().includes(q) || f.href.toLowerCase().includes(q));
    }
    return result;
  }, [query, grouped]);

  // Stats
  const totalFeatures = FEATURE_REGISTRY.length;
  const hiddenCount = Object.values(roleVisibility).filter((m) => m === "hidden").length;
  const comingSoonCount = Object.values(roleVisibility).filter((m) => m === "coming_soon").length;
  const visibleCount = totalFeatures - hiddenCount - comingSoonCount;

  const pct = (n: number) => `${totalFeatures ? (n / totalFeatures) * 100 : 0}%`;
  return (
    <div className="space-y-5">
      <SettingsNote>
        Choose, for each role, which pages open normally, show a &quot;Coming Soon&quot; screen, or are hidden from the menu.
        Changes apply at once to everyone with that role.
      </SettingsNote>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedTabs size="sm" value={activeRoleId} onChange={setActiveRoleId}
          options={allRoles.map((r) => ({ label: r.label, value: r.id }))} className="max-w-full" />
        <TableSearch value={query} onChange={setQuery} placeholder="Search pages by name or link…" className="lg:w-[280px]" />
      </div>

      {justSaved && (
        <SettingsNote tone="success">Feature visibility updated. Changes are active immediately.</SettingsNote>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-5">
          {isPlatformOwner && (
            <SettingsNote tone="warn">Platform Owner always has full access to every feature. Pick another role to change visibility.</SettingsNote>
          )}
          {(["shop", "leads", "operations"] as const).map((wsId) => {
            const features = filteredGrouped[wsId];
            if (features.length === 0) return null;
            const ws = WORKSPACE_MAP[wsId];
            const wsHidden = features.filter((f) => getMode(f.id) === "hidden").length;
            const wsComingSoon = features.filter((f) => getMode(f.id) === "coming_soon").length;
            const wsVisible = features.length - wsHidden - wsComingSoon;
            return (
              <FormSectionCard
                key={wsId}
                title={ws.label}
                subtitle={`${features.length} pages · ${wsVisible} visible · ${wsComingSoon} coming soon · ${wsHidden} hidden`}
                icon={LayoutGrid}
                tone={wsId === "shop" ? "blue" : wsId === "leads" ? "violet" : "teal"}
                uppercase={false}
                bodyClassName="p-0"
                action={!isPlatformOwner ? (
                  <div className="hidden items-center gap-1 sm:flex">
                    <span className="mr-1 text-[11px] font-semibold text-foreground/70">Set all:</span>
                    {VISIBILITY_OPTIONS.map((opt) => (
                      <button key={opt.mode} type="button" onClick={() => setAllInWorkspace(wsId, opt.mode)} title={`Set every page to ${opt.label}`}
                        className={cn("inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset transition hover:brightness-95", opt.bg, opt.color)}>
                        <span>{opt.emoji}</span>{opt.label}
                      </button>
                    ))}
                  </div>
                ) : undefined}
              >
                <ul className="divide-y divide-border">
                  {features.map((feature) => {
                    const mode = getMode(feature.id);
                    return (
                      <li key={feature.id} className="flex items-center justify-between gap-3 px-5 py-2.5 transition-colors hover:bg-[#F7F9FF]">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold text-foreground">{feature.label}</p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">{feature.href}</p>
                        </div>
                        <div role="radiogroup" aria-label={`${feature.label} visibility`} className="inline-flex shrink-0 items-center rounded-full border border-[#4361EE]/60 bg-muted p-0.5">
                          {VISIBILITY_OPTIONS.map((opt) => {
                            const isActive = mode === opt.mode;
                            return (
                              <button key={opt.mode} type="button" role="radio" aria-checked={isActive} data-active={isActive}
                                onClick={() => handleSetMode(feature.id, opt.mode)} disabled={isPlatformOwner}
                                className={cn(
                                  "rox-strip-tab inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50",
                                  isActive
                                    ? opt.mode === "visible" ? "bg-emerald-600 text-white" : opt.mode === "coming_soon" ? "bg-amber-500 text-white" : "bg-zinc-600 text-white"
                                    : "text-foreground",
                                )}
                              >
                                <span className="text-[10px]">{opt.emoji}</span>{opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </FormSectionCard>
            );
          })}
        </div>

        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <FormSectionCard title={activeRole.label} subtitle="Page visibility for this role" icon={Sparkles} uppercase={false}>
            <div className="space-y-2">
              {[
                { label: "Visible", n: visibleCount, dot: "bg-emerald-500" },
                { label: "Coming Soon", n: comingSoonCount, dot: "bg-amber-500" },
                { label: "Hidden", n: hiddenCount, dot: "bg-zinc-400" },
              ].map((r) => (
                <div key={r.label} className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-1.5 font-medium text-foreground/80"><span className={cn("h-2 w-2 rounded-full", r.dot)} />{r.label}</span>
                  <span className="font-bold tabular-nums">{r.n}</span>
                </div>
              ))}
            </div>
            <div className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-muted">
              <div className="bg-emerald-500 transition-all duration-300" style={{ width: pct(visibleCount) }} />
              <div className="bg-amber-400 transition-all duration-300" style={{ width: pct(comingSoonCount) }} />
              <div className="bg-zinc-300 transition-all duration-300" style={{ width: pct(hiddenCount) }} />
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">{totalFeatures} pages in total</p>
          </FormSectionCard>

          <SettingsNote>
            <p className="font-semibold">How it works</p>
            <p className="mt-1">✓ Visible: the page opens normally.</p>
            <p>🚀 Coming Soon: the menu shows it, but it opens a &quot;Coming Soon&quot; screen.</p>
            <p>🔒 Hidden: removed from the menu and navigation.</p>
          </SettingsNote>

          <FormSectionCard title="Demo Workspace" subtitle="Sandbox data for demo accounts" icon={Eye} tone="violet" uppercase={false}>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              A demo role gets full access with its own sample data that never touches your real records.
            </p>
            {visitCount !== null && visitCount > 0 && (
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 ring-1 ring-inset ring-violet-200">
                <span className="text-[18px] font-bold text-violet-700">{visitCount}</span>
                <span className="text-[11.5px] font-medium text-violet-700">unique device{visitCount !== 1 ? "s" : ""} opened the demo</span>
              </div>
            )}
            <div className="mt-3 space-y-1.5">
              {allRoles.filter((r) => r.id !== "platform_owner").map((r) => {
                const isDemo = demoRoleIds.includes(r.id);
                return (
                  <div key={r.id} role="button" tabIndex={0} onClick={() => toggleDemoRole(r.id, !isDemo)}
                    onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggleDemoRole(r.id, !isDemo); } }}
                    className={cn("flex cursor-pointer items-center gap-2.5 rounded-xl border-[1.5px] px-3 py-2 text-[12.5px] font-semibold transition",
                      isDemo ? "border-violet-300 bg-violet-50 text-violet-800" : "border-border text-foreground hover:border-violet-200")}>
                    <Checkbox checked={isDemo} onChange={(next) => toggleDemoRole(r.id, next)} aria-label={`Mark ${r.label} as demo role`} />
                    <span className="flex-1 truncate">{r.label}</span>
                    {isDemo && <span className="rounded-full bg-violet-200 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-violet-700">Demo</span>}
                  </div>
                );
              })}
            </div>
            {demoRoleIds.length > 0 && (
              <>
                <p className="mt-3 flex items-center gap-1 text-[11px] font-medium text-emerald-600"><CheckCircle2 className="h-3 w-3" /> Demo roles save automatically</p>
                <Button variant="outline" size="sm" onClick={resetDemo} className="mt-2 w-full rounded-full border-rose-200 text-rose-700 hover:bg-rose-50">
                  <RotateCcw className="h-3.5 w-3.5" /> Reset demo data
                </Button>
              </>
            )}
          </FormSectionCard>
        </div>
      </div>
    </div>
  );
}
