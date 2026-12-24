"use client";

/* ──────────────────────────────────────────────────────────────────────────
   Simple Roles & Permissions
   Two screens, one idea:
     • Roles tab        — a plain list of roles (search, create, edit, copy, …).
     • Permissions tab  — pick a role, then one row per module with three
                          checkboxes: View · Update · Manage. Expand a row to
                          fine-tune individual permissions.
   Persistence is unchanged: the draft is the same flat PermissionKey[] that
   `saveGrants` already stores. The checkboxes are just a friendlier face on the
   existing PERMISSION_MODULES tiers (view / work / manage / full):
     View   → tier "view"
     Update → tier "work"
     Manage → tier "manage"   (delete, approve, assign, configure)
     "full" tier keys (void, reconcile, …) are individual toggles in the
     expanded list only.
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Copy, Crown, Eye, MoreHorizontal, Pencil, Plus, RotateCcw, Save, Search, Trash2, Users, Lock, CheckCircle2, Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, Select, Label } from "@/components/ui/input";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Pagination } from "@/components/ui/pagination";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { SegmentedTabs } from "@/components/ui/tabs";
import { TableSearch } from "@/components/common/table-utility-bar";
import { Avatar } from "@/components/ui/avatar";
import { AddRoleDrawer } from "@/components/settings/add-role-drawer";
import { DeleteRoleDialog } from "@/components/settings/delete-role-dialog";
import { Can } from "@/components/common/can";
import { CAP, allow } from "@/lib/capabilities";
import { PERMISSION_GROUPS, WORKSPACES, WORKSPACE_MAP, type PermissionKey, type RoleDef, type WorkspaceId } from "@/lib/permissions";
import { usePermissions, resolveGrantedKeys } from "@/lib/permissions-context";
import { PERMISSION_MODULES, allModuleKeys, type ModuleDef } from "@/lib/permission-levels";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/ui/info-hint";

const KEY_LABEL: Record<string, string> = Object.fromEntries(
  PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.key, p.label]))
);

type Tier = "view" | "update" | "manage";
const TIERS: { id: Tier; label: string; hint: string }[] = [
  { id: "view", label: "View", hint: "See records and reports" },
  { id: "update", label: "Update", hint: "Create and edit records" },
  { id: "manage", label: "Manage", hint: "Delete, approve, assign and configure" },
];

function tierKeys(m: ModuleDef, t: Tier): PermissionKey[] {
  const lv = t === "view" ? m.levels.view : t === "update" ? m.levels.work : m.levels.manage;
  return lv ?? [];
}
function specialKeys(m: ModuleDef): PermissionKey[] {
  return m.levels.full ?? [];
}
/** Tier + everything below it (View ⊂ Update ⊂ Manage). */
function tiersAtOrBelow(t: Tier): Tier[] {
  return t === "view" ? ["view"] : t === "update" ? ["view", "update"] : ["view", "update", "manage"];
}
function tiersAtOrAbove(t: Tier): Tier[] {
  return t === "manage" ? ["manage"] : t === "update" ? ["update", "manage"] : ["view", "update", "manage"];
}
function tierState(m: ModuleDef, t: Tier, g: Set<PermissionKey>): "on" | "some" | "off" | "none" {
  const keys = tierKeys(m, t);
  if (keys.length === 0) return "none";
  const n = keys.filter((k) => g.has(k)).length;
  return n === 0 ? "off" : n === keys.length ? "on" : "some";
}
function tierOfKey(m: ModuleDef, k: PermissionKey): string {
  for (const t of TIERS) if (tierKeys(m, t.id).includes(k)) return t.label;
  return "Special";
}

/** Keys that never belong on a non-owner role (DB rejects them too). */
const OWNER_ONLY: PermissionKey[] = ["full_access"];
function isOwnerRoleId(id: string) {
  return id === "master_shop_owner" || id === "platform_owner";
}
function isSuperuser(granted: Set<PermissionKey>) {
  if (granted.has("full_access")) return true;
  return PERMISSION_MODULES.every((m) => {
    const ks = allModuleKeys(m);
    return ks.length > 0 && ks.every((k) => granted.has(k));
  });
}

/* ═════════════════════════════ ROLES TAB ═════════════════════════════════ */
export function RolesListTab({
  onEditPermissions, onOpenUsers,
}: {
  onEditPermissions: (roleId: string) => void;
  onOpenUsers: () => void;
}) {
  const {
    allRoles, grants, addRole, membersInRole, can, enterPreview,
    isCustomRole, canDeleteRole, deleteRole, updateRoleMeta,
  } = usePermissions();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [createOpen, setCreateOpen] = useState(false);
  const [renaming, setRenaming] = useState<RoleDef | null>(null);
  const [renameDraft, setRenameDraft] = useState({ label: "", summary: "" });
  const [deleting, setDeleting] = useState<RoleDef | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  }

  const [kind, setKind] = useState<"all" | "builtin" | "custom">("all");
  const customCount = allRoles.filter((r) => isCustomRole(r.id)).length;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRoles.filter((r) =>
      (!q || r.label.toLowerCase().includes(q) || r.summary.toLowerCase().includes(q)) &&
      (kind === "all" || (kind === "custom") === isCustomRole(r.id)));
  }, [allRoles, query, kind, isCustomRole]);
  useEffect(() => { setPage(1); }, [query, pageSize, kind]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  function duplicate(r: RoleDef) {
    const keys = Array.from(resolveGrantedKeys(grants, r.id)).filter((k) => !OWNER_ONLY.includes(k) && (k as string) !== "*");
    addRole({ label: `${r.label} (copy)`, summary: r.summary, workspaces: r.workspaces, permissions: keys });
    flash(`"${r.label}" duplicated.`);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-2xl border-[1.5px] border-border bg-card p-2.5 shadow-[0_1px_2px_rgba(20,30,80,0.04)] lg:flex-row lg:items-center">
        <SegmentedTabs size="sm" value={kind} onChange={(v) => setKind(v as typeof kind)}
          options={[
            { label: `All roles (${allRoles.length})`, value: "all" },
            { label: `Built-in (${allRoles.length - customCount})`, value: "builtin" },
            { label: `Custom (${customCount})`, value: "custom" },
          ]} />
        <div className="flex flex-1 items-center gap-2 lg:justify-end">
          <TableSearch value={query} onChange={setQuery} placeholder="Search roles by name or description…" className="w-full lg:w-[300px]" />
          <Can permission={CAP.admin.manageRoles}>
            <Button size="sm" className="h-[34px] shrink-0 gap-1.5 rounded-full px-4" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Create role
            </Button>
          </Can>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {paged.map((r) => {
          const members = membersInRole(r.id);
          const sup = isSuperuser(resolveGrantedKeys(grants, r.id));
          const custom = isCustomRole(r.id);
          return (
            <div
              key={r.id}
              onClick={() => onEditPermissions(r.id)}
              className="group relative flex cursor-pointer flex-col gap-3.5 overflow-hidden rounded-2xl border-2 border-border bg-card p-4 pt-5 shadow-[0_1px_2px_rgba(20,30,80,0.05),0_12px_28px_-18px_rgba(20,30,80,0.3)] transition hover:-translate-y-0.5 hover:border-[#B3BFF6] hover:shadow-[0_2px_4px_rgba(20,30,80,0.06),0_18px_38px_-20px_rgba(67,97,238,0.45)]"
            >
              <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1", sup ? "bg-gradient-to-r from-amber-400 to-orange-500" : custom ? "bg-gradient-to-r from-violet-500 to-fuchsia-500" : "bg-gradient-to-r from-[#2B3FA8] to-[#4361EE]")} />
              <div className="flex items-start gap-3">
                <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-sm",
                  sup ? "bg-gradient-to-br from-amber-400 to-orange-500" : custom ? "bg-gradient-to-br from-violet-500 to-violet-700" : "bg-gradient-to-br from-[#4361EE] to-[#2B3FA8]")}>
                  {sup ? <Crown className="h-5 w-5" /> : custom ? <Pencil className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-[15.5px] font-bold leading-tight" title={r.label}>{r.label}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset", custom ? "bg-violet-50 text-violet-700 ring-violet-200" : "bg-[#EEF1FD] text-[#3A4DBB] ring-[#4361EE]/25")}>
                      {custom ? "Custom" : "Built-in"}
                    </span>
                    {sup && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                        <Crown className="h-3 w-3" /> Full access
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <p className="line-clamp-2 min-h-[2.6em] text-[12.5px] leading-snug text-foreground/70" title={r.summary}>{r.summary || "No description yet."}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {r.workspaces.length ? r.workspaces.map((w) => {
                  const wd = WORKSPACE_MAP[w as WorkspaceId];
                  return (
                    <span key={w} title={wd.label} className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset ring-current/15", wd.bg, wd.color)}>
                      {wd.label}
                    </span>
                  );
                }) : <span className="text-[12px] text-zinc-400">No modules</span>}
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F5F7FF] px-3 py-2">
                <div className="flex -space-x-2">
                  {members.slice(0, 4).map((m) => (
                    <Avatar key={m.email} name={m.name} size={26} className="ring-2 ring-white" />
                  ))}
                  {members.length === 0 && <span className="text-[12px] text-muted-foreground">Nobody yet</span>}
                  {members.length > 4 && (
                    <span className="grid h-[26px] min-w-[26px] place-items-center rounded-full bg-[#4361EE] px-1 text-[10px] font-bold text-white ring-2 ring-white">+{members.length - 4}</span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 text-[12px] font-semibold tabular-nums text-[#3347B8]">
                  <Users className="h-3.5 w-3.5" /> {members.length} {members.length === 1 ? "person" : "people"}
                </span>
              </div>
              <div className="mt-auto flex items-center gap-2 border-t border-border pt-3" onClick={(e) => e.stopPropagation()}>
                <Button size="sm" className="gap-1.5 rounded-full" onClick={() => onEditPermissions(r.id)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit permissions
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5 rounded-full" onClick={onOpenUsers}>
                  <Users className="h-3.5 w-3.5" /> Users
                </Button>
                <div className="ml-auto flex items-center gap-1">
                  <Can permission={CAP.admin.manageRoles}>
                    <IconBtn label="Duplicate role" onClick={() => duplicate(r)}><Copy className="h-4 w-4" /></IconBtn>
                  </Can>
                  <Dropdown
                    width="w-52"
                    trigger={({ toggle }) => (
                      <IconBtn label="More actions" onClick={toggle}><MoreHorizontal className="h-4 w-4" /></IconBtn>
                    )}
                  >
                    {(close) => (
                      <div className="p-1">
                        {r.id !== "platform_owner" && (
                          <MenuItem icon={Pencil} onClick={() => { close(); setRenameDraft({ label: r.label, summary: r.summary }); setRenaming(r); }}>Rename</MenuItem>
                        )}
                        <MenuItem icon={Users} onClick={() => { close(); onOpenUsers(); }}>View users</MenuItem>
                        {allow(can, ["roles_preview", "manage_roles"]) && (
                          <MenuItem icon={Eye} onClick={() => { close(); enterPreview(r.id); }}>Preview as this role</MenuItem>
                        )}
                        {canDeleteRole(r.id) && allow(can, CAP.admin.deleteRole) && (
                          <MenuItem icon={Trash2} danger onClick={() => { close(); setDeleting(r); }}>Delete role</MenuItem>
                        )}
                      </div>
                    )}
                  </Dropdown>
                </div>
              </div>
            </div>
          );
        })}
        {paged.length === 0 && (
          <div className="col-span-full rounded-2xl border-2 border-dashed border-border px-4 py-12 text-center text-[13px] text-muted-foreground">No roles match this search.</div>
        )}
      </div>

      <Pagination
        page={page}
        totalPages={totalPages}
        onPageChange={setPage}
        totalItems={filtered.length}
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        itemLabel="role"
      />

      <AddRoleDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={(input: { label: string; summary: string; workspaces: WorkspaceId[] }) => {
          const id = addRole({ ...input, permissions: [] });
          setCreateOpen(false);
          onEditPermissions(id);
        }}
      />

      <RoxCenteredForm
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title="Rename role"
        subtitle="Change the name or description. Permissions stay the same."
        icon={Pencil}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button
              disabled={!renameDraft.label.trim()}
              onClick={() => {
                if (renaming) updateRoleMeta(renaming.id, { label: renameDraft.label.trim(), summary: renameDraft.summary.trim() });
                setRenaming(null);
              }}
            >Save</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Role name *</Label>
            <Input value={renameDraft.label} onChange={(e) => setRenameDraft((p) => ({ ...p, label: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label>Description</Label>
            <Input value={renameDraft.summary} onChange={(e) => setRenameDraft((p) => ({ ...p, summary: e.target.value }))} />
          </div>
        </div>
      </RoxCenteredForm>

      {deleting && (
        <DeleteRoleDialog
          open
          onClose={() => setDeleting(null)}
          role={deleting}
          isBuiltIn={!isCustomRole(deleting.id)}
          affectedMembers={membersInRole(deleting.id)}
          otherRoles={allRoles.filter((r) => r.id !== deleting.id)}
          onConfirm={(reassignTo?: string) => {
            const res = deleteRole(deleting.id, reassignTo);
            if (res.ok) flash(`"${deleting.label}" was deleted.`);
            setDeleting(null);
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-zinc-200 bg-white px-4 py-2.5 text-[12.5px] font-medium text-zinc-700 shadow-[0_12px_40px_-12px_rgba(20,30,80,0.25)]">
          {toast}
        </div>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="grid h-8 w-8 place-items-center rounded-lg text-foreground/70 transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"
    >
      {children}
    </button>
  );
}

/* ═══════════════════════════ PERMISSIONS TAB ═════════════════════════════ */
/* Plain-language help for each level, shown in the column tooltips and as the
   group headings inside an expanded module. */
const TIER_HELP: Record<Tier | "special", { title: string; text: string }> = {
  view: { title: "View", text: "See only. They can open and read these screens but can't change anything." },
  update: { title: "Update", text: "Day-to-day work: create and edit records. Also includes everything in View." },
  manage: { title: "Manage", text: "Control: delete, approve, assign and configure. Also includes View and Update." },
  special: { title: "Special", text: "High-risk, owner-level actions. Not part of any column — tick them one by one." },
};
/* Keys that expose money/cost data or can't easily be undone get a flag so the
   admin notices them before granting. Label-based on purpose (labels are the
   human meaning of each key). */
const SENSITIVE_RE = /delete|void|reset|destructive|impersonate|backdate|cost|salary|payroll|profit|margin|revenue|merge|reverse|override|above limit|deactivate|settle|reconcile|bank transfer|reopen/i;
/* key → every module that lists it, so we can say "also in Deals". */
const KEY_MODULES: Record<string, string[]> = (() => {
  const map: Record<string, string[]> = {};
  for (const m of PERMISSION_MODULES) for (const k of allModuleKeys(m)) (map[k] ??= []).push(m.label);
  return map;
})();
const ALL_MODULE_KEYS: PermissionKey[] = Array.from(new Set(PERMISSION_MODULES.flatMap((m) => allModuleKeys(m))));
/** Short plain summary of what a role gets in one module. */
function moduleSummary(m: ModuleDef, g: Set<PermissionKey>): { label: string; tone: string } {
  const keys = allModuleKeys(m);
  const on = keys.filter((k) => g.has(k)).length;
  if (on === 0) return { label: "No access", tone: "bg-zinc-100 text-zinc-500 ring-zinc-200" };
  if (on === keys.length) return { label: "Full control", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" };
  const full = (t: Tier) => { const st = tierState(m, t, g); return st === "on" || st === "none"; };
  const extra = specialKeys(m).filter((k) => g.has(k)).length;
  const lower = keys.filter((k) => !specialKeys(m).includes(k));
  const lowerOn = lower.filter((k) => g.has(k)).length;
  if (lowerOn === lower.length) return { label: extra ? `Manage + ${extra} special` : "Manage", tone: "bg-[#EEF1FD] text-[#3A4DBB] ring-[#4361EE]/25" };
  const only = (ts: Tier[]) => lower.every((k) => ts.some((t) => tierKeys(m, t).includes(k)) ? g.has(k) : !g.has(k));
  if (extra === 0 && full("view") && only(["view", "update"])) return { label: "View + Update", tone: "bg-sky-50 text-sky-700 ring-sky-200" };
  if (extra === 0 && full("view") && only(["view"])) return { label: "View only", tone: "bg-sky-50 text-sky-700 ring-sky-200" };
  return { label: `Custom · ${on} of ${keys.length}`, tone: "bg-amber-50 text-amber-700 ring-amber-200" };
}
export function PermissionsTab({
  roleId, onRoleChange,
}: {
  roleId: string;
  onRoleChange: (id: string) => void;
}) {
  const { allRoles, grants: saved, saveGrants, updateRoleWorkspaces } = usePermissions();
  const role = allRoles.find((r) => r.id === roleId) ?? allRoles[0];
  const locked = role.id === "platform_owner";
  const ownerRole = isOwnerRoleId(role.id);
  const [draft, setDraft] = useState<Set<PermissionKey>>(() => resolveGrantedKeys(saved, role.id));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pendingRole, setPendingRole] = useState<string | null>(null);
  // Non-owner roles have no full_access key: "Superuser" there means "every
  // permission ticked". Turning it off keeps the ticks but unlocks the list so
  // the admin can untick what they don't want (instead of wiping everything).
  const [superOff, setSuperOff] = useState(false);
  // Re-seed whenever the role changes, or saved grants change while clean.
  useEffect(() => {
    if (!dirty) setDraft(resolveGrantedKeys(saved, role.id));
  }, [saved, role.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setDraft(resolveGrantedKeys(saved, role.id));
    setDirty(false);
    setError(null);
    setSuperOff(false);
  }, [role.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasAllKeys = ALL_MODULE_KEYS.every((k) => draft.has(k));
  // Owner roles: Superuser = the full_access key. Others: every key ticked.
  const superuser = locked || (ownerRole ? draft.has("full_access") : hasAllKeys && !superOff);
  // While Superuser is on, every module shows fully ticked and can't be edited
  // one by one — so the screen can never show "Superuser" next to empty rows.
  const view = useMemo(() => (superuser ? new Set<PermissionKey>([...draft, ...ALL_MODULE_KEYS]) : draft), [superuser, draft]);
  const editLocked = locked || superuser;
  function mutate(fn: (s: Set<PermissionKey>) => void) {
    if (editLocked) return;
    setDraft((prev) => { const n = new Set(prev); fn(n); return n; });
    setDirty(true);
    setJustSaved(false);
  }
  function setTier(m: ModuleDef, t: Tier, on: boolean) {
    mutate((s) => {
      if (on) {
        for (const x of tiersAtOrBelow(t)) tierKeys(m, x).forEach((k) => s.add(k));
      } else {
        for (const x of tiersAtOrAbove(t)) tierKeys(m, x).forEach((k) => s.delete(k));
        // Turning View off removes the whole module, special keys included.
        if (t === "view") specialKeys(m).forEach((k) => s.delete(k));
      }
    });
  }
  function setTierAll(t: Tier, on: boolean) {
    for (const m of PERMISSION_MODULES) setTier(m, t, on);
  }
  function setKeys(keys: PermissionKey[], on: boolean) {
    mutate((s) => keys.forEach((k) => (on ? s.add(k) : s.delete(k))));
  }
  function toggleKey(k: PermissionKey) {
    mutate((s) => { if (s.has(k)) s.delete(k); else s.add(k); });
  }
  function setSuperuser(on: boolean) {
    if (locked) return;
    setDraft((prev) => {
      const n = new Set(prev);
      if (on) {
        ALL_MODULE_KEYS.forEach((k) => n.add(k));
        if (ownerRole) n.add("full_access");
      } else {
        // Keep every tick; only drop the all-access switch.
        n.delete("full_access");
        ALL_MODULE_KEYS.forEach((k) => n.add(k));
      }
      return n;
    });
    setSuperOff(!on);
    setDirty(true);
    setJustSaved(false);
  }
  function reset() {
    setDraft(resolveGrantedKeys(saved, role.id));
    setDirty(false);
    setError(null);
    setSuperOff(false);
  }
  async function save() {
    setSaving(true);
    setError(null);
    // Superuser on → save it as exactly that: every key (+ full_access for owners).
    const keys = new Set(draft);
    if (superuser) { ALL_MODULE_KEYS.forEach((k) => keys.add(k)); if (ownerRole) keys.add("full_access"); }
    const res = await saveGrants(role.id, Array.from(keys));
    setSaving(false);
    if (!res.ok) { setError(res.error ?? "Could not save. Please try again."); return; }
    setDraft(keys);
    setDirty(false);
    setSuperOff(false);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2200);
  }
  function requestRole(id: string) {
    if (id === role.id) return;
    if (dirty) setPendingRole(id);
    else onRoleChange(id);
  }
  const q = query.trim().toLowerCase();
  const rows = useMemo(() => {
    return PERMISSION_MODULES.map((m) => {
      const keys = allModuleKeys(m);
      if (!q) return { m, keys, matched: null as PermissionKey[] | null };
      if (m.label.toLowerCase().includes(q) || m.blurb.toLowerCase().includes(q)) return { m, keys, matched: null };
      const matched = keys.filter((k) => (KEY_LABEL[k] ?? k).toLowerCase().includes(q));
      return matched.length ? { m, keys, matched } : null;
    }).filter(Boolean) as { m: ModuleDef; keys: PermissionKey[]; matched: PermissionKey[] | null }[];
  }, [q]);
  const headerState = (t: Tier) => {
    const states = PERMISSION_MODULES.map((m) => tierState(m, t, view)).filter((s) => s !== "none");
    if (states.length === 0) return { checked: false, indeterminate: false };
    const all = states.every((s) => s === "on");
    const any = states.some((s) => s !== "off");
    return { checked: all, indeterminate: any && !all };
  };
  const GRID = "grid grid-cols-[1fr_repeat(3,96px)_32px] items-center gap-x-2";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold">Select a role to assign permissions</p>
          <p className="text-[12.5px] text-muted-foreground">Control what each role can access. Protect sensitive data and limit access to the right tools.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            className="h-[38px] w-60"
            value={role.id}
            onChange={(e) => requestRole(e.target.value)}
            options={allRoles.map((r) => ({ label: r.label, value: r.id }))}
          />
          <Can permission={CAP.admin.manageRoles}>
            <Button variant="outline" size="md" className="gap-1.5 rounded-full" disabled={!dirty || saving} onClick={reset}>
              <RotateCcw className="h-4 w-4" /> Reset
            </Button>
            <Button size="md" className="gap-1.5 rounded-full" disabled={!dirty || saving || locked} loading={saving} onClick={save}>
              <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save Changes"}
            </Button>
          </Can>
        </div>
      </div>
      {justSaved && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[12.5px] font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> Saved. Changes apply to everyone with the {role.label} role.
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[12.5px] font-medium text-rose-700">
          <Ban className="mt-0.5 h-4 w-4 shrink-0" /> Couldn&apos;t save changes: {error}
        </div>
      )}
      {locked && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] font-medium text-amber-700">
          <Lock className="h-4 w-4" /> Platform Owner always has full access and can&apos;t be edited.
        </div>
      )}
      {/* Where this role can go */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-border bg-card px-4 py-3">
        <span className="flex items-center gap-1 text-[12.5px] font-semibold text-zinc-700">
          Can open
          <InfoHint label="What is Can open?">Which parts of RepairOX this role sees in the menu. Permissions below decide what they can do inside.</InfoHint>
        </span>
        {WORKSPACES.map((w) => {
          const checked = role.workspaces.includes(w.id);
          return (
            <label key={w.id} className={cn("flex items-center gap-2 text-[13px]", locked ? "opacity-60" : "cursor-pointer")}>
              <Checkbox
                checked={checked}
                disabled={locked}
                aria-label={w.label}
                onChange={() => {
                  const next = checked ? role.workspaces.filter((id) => id !== w.id) : [...role.workspaces, w.id];
                  if (next.length === 0) return;
                  updateRoleWorkspaces(role.id, next);
                }}
              />
              {w.label}
            </label>
          );
        })}
        <label className={cn("ml-auto flex items-center gap-2 text-[13px]", !locked && "cursor-pointer")}>
          <Checkbox checked={superuser} disabled={locked} aria-label="Superuser" onChange={setSuperuser} />
          <span className="flex items-center gap-1 font-semibold"><Crown className="h-3.5 w-3.5 text-amber-500" /> Superuser</span>
          <InfoHint label="What is Superuser?">
            {ownerRole
              ? "Gives this role access to everything, including any permission added in future. Turn it off to choose permissions one by one."
              : "Ticks every permission below. Turn it off to untick the ones this role shouldn't have."}
          </InfoHint>
        </label>
      </div>
      {superuser && !locked && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] font-medium text-amber-800">
          <Crown className="h-4 w-4" /> Superuser is on — {role.label} can do everything. Turn Superuser off to choose permissions one by one.
        </div>
      )}
      {/* How the columns work */}
      <div className="grid gap-2 rounded-xl border border-[#4361EE]/15 bg-[#F5F7FF] px-4 py-3 text-[12px] text-zinc-600 sm:grid-cols-3">
        {(["view", "update", "manage"] as Tier[]).map((t) => (
          <p key={t}><span className="font-semibold text-[#3A4DBB]">{TIER_HELP[t].title}</span> — {TIER_HELP[t].text}</p>
        ))}
        <p className="sm:col-span-3 text-[11.5px] text-muted-foreground">Click any row to see exactly what each level allows, and tick or untick single permissions.</p>
      </div>
      {/* Search + master checkboxes */}
      <div className={cn(GRID, "px-4")}>
        <Input
          iconLeft={<Search className="h-4 w-4" />}
          placeholder="Search permissions (e.g. inventory, discount, refund)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-10 max-w-md"
        />
        {TIERS.map((t) => {
          const st = headerState(t.id);
          return (
            <label key={t.id} className="flex cursor-pointer items-center justify-center gap-1.5 text-[13px] font-semibold">
              <Checkbox checked={st.checked} indeterminate={st.indeterminate} disabled={editLocked} aria-label={`${t.label} all modules`} onChange={(v) => setTierAll(t.id, v)} />
              {t.label}
            </label>
          );
        })}
        <span />
      </div>
      <div className="space-y-2">
        {rows.map(({ m, keys, matched }) => {
          const expanded = open.has(m.id) || !!matched;
          const shown = new Set(matched ?? keys);
          const summary = moduleSummary(m, view);
          const groups: { id: Tier | "special"; keys: PermissionKey[] }[] = [
            ...TIERS.map((t) => ({ id: t.id as Tier | "special", keys: tierKeys(m, t.id) })),
            { id: "special" as const, keys: specialKeys(m) },
          ].map((gr) => ({ ...gr, keys: gr.keys.filter((k) => shown.has(k)) })).filter((gr) => gr.keys.length > 0);
          return (
            <div key={m.id} className="rounded-xl border border-border bg-card shadow-sm">
              <div
                className={cn(GRID, "cursor-pointer px-4 py-3")}
                onClick={() => setOpen((p) => { const n = new Set(p); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-[14px] font-medium">{m.label}</p>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset", summary.tone)}>{summary.label}</span>
                  </div>
                  <p className="truncate text-[12px] text-muted-foreground" title={m.blurb}>{m.blurb}</p>
                </div>
                {TIERS.map((t) => {
                  const st = tierState(m, t.id, view);
                  const inc = tierKeys(m, t.id).map((k) => KEY_LABEL[k] ?? k);
                  return (
                    <div key={t.id} className="flex justify-center" onClick={(e) => e.stopPropagation()} title={inc.length ? `${t.label} gives: ${inc.join(", ")}` : undefined}>
                      {st !== "none" && (
                        <Checkbox
                          checked={st === "on"}
                          indeterminate={st === "some"}
                          disabled={editLocked}
                          aria-label={`${m.label} ${t.label}`}
                          onChange={(v) => setTier(m, t.id, v)}
                        />
                      )}
                    </div>
                  );
                })}
                <ChevronDown className={cn("h-4 w-4 justify-self-center text-zinc-400 transition-transform", expanded && "rotate-180")} />
              </div>
              {expanded && (
                <div className="space-y-3 border-t border-border px-4 py-3">
                  {groups.map((gr) => {
                    const onCount = gr.keys.filter((k) => view.has(k)).length;
                    const allOn = onCount === gr.keys.length;
                    return (
                      <div key={gr.id} className="rounded-lg border border-border/80">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-muted/30 px-3 py-2">
                          <p className="text-[12.5px]">
                            <span className={cn("font-semibold", gr.id === "special" ? "text-amber-700" : "text-[#3A4DBB]")}>{TIER_HELP[gr.id].title}</span>
                            <span className="text-muted-foreground"> — {TIER_HELP[gr.id].text}</span>
                          </p>
                          <span className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
                            {onCount} of {gr.keys.length} on
                            {!editLocked && (
                              <button type="button" className="font-medium text-[#4361EE] hover:underline" onClick={() => setKeys(gr.keys, !allOn)}>
                                {allOn ? "Turn all off" : "Turn all on"}
                              </button>
                            )}
                          </span>
                        </div>
                        <ul className="grid gap-x-4 py-1 sm:grid-cols-2">
                          {gr.keys.map((k) => {
                            const label = KEY_LABEL[k] ?? k;
                            const others = (KEY_MODULES[k] ?? []).filter((x) => x !== m.label);
                            return (
                              <li key={k} className="flex items-center gap-2 px-3 py-2 hover:bg-muted/40">
                                <label className={cn("flex min-w-0 flex-1 items-center gap-3 text-[13px]", !editLocked && "cursor-pointer")}>
                                  <Checkbox checked={view.has(k)} disabled={editLocked} aria-label={label} onChange={() => toggleKey(k)} />
                                  <span className="truncate" title={label}>{label}</span>
                                </label>
                                {SENSITIVE_RE.test(label) && (
                                  <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200" title="Money, cost or hard-to-undo action — grant carefully">Sensitive</span>
                                )}
                                {others.length > 0 && (
                                  <span className="shrink-0 text-[10.5px] text-muted-foreground" title={`The same permission also appears under ${others.join(", ")} — changing it here changes it there too.`}>
                                    also in {others[0]}{others.length > 1 ? ` +${others.length - 1}` : ""}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="rounded-xl border-2 border-dashed border-zinc-300 bg-card px-5 py-10 text-center text-[13px] text-muted-foreground">
            Nothing matches &ldquo;{query}&rdquo;.
          </div>
        )}
      </div>
      <ConfirmDialog
        open={!!pendingRole}
        onClose={() => setPendingRole(null)}
        title="Discard unsaved changes?"
        description={`You changed permissions for ${role.label} but haven't saved. Switching role will discard them.`}
        confirmLabel="Discard & switch"
        onConfirm={() => { if (pendingRole) onRoleChange(pendingRole); setPendingRole(null); }}
      />
    </div>
  );
}
