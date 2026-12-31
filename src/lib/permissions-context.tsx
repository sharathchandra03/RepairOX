"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Permission-driven rendering + staff/auth context.

   Single integration point for the whole access system. It transparently
   runs in one of two modes:

     • Supabase mode  (when NEXT_PUBLIC_SUPABASE_* env vars are present):
         - real authentication via Supabase Auth
         - roles / permission grants read from Postgres
         - staff directory read from Postgres (RLS enforced)
         - all privileged writes go through server API routes (/api/*)

     • Local mode  (no env vars): the original localStorage prototype, so the
         app keeps working with zero configuration.

   Every consuming component uses `usePermissions()` and never needs to know
   which mode is active.
   ────────────────────────────────────────────────────────────────────────── */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ROLES,
  WORKSPACES,
  ALL_PERMISSIONS,
  CURRENT_USER,
  type PermissionKey,
  type RoleDef,
  type WorkspaceDef,
  type WorkspaceId,
} from "@/lib/permissions";
import { TEAM_SEED, type TeamMember } from "@/lib/mock-data";
import {
  hashPassword,
  verifyPassword,
  normalizeEmail,
  computeLandingHref,
  type SalaryType,
} from "@/lib/auth";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { rowToStaff, type StaffRow } from "@/lib/staff-map";
import { setCurrentActor } from "@/lib/activity-log";
import {
  type StoreFeatureVisibility,
  type VisibilityMode,
  resolveVisibility,
  resolveVisibilityByHref,
} from "@/lib/feature-visibility";
import {
  isDemoRole,
  getDemoRoleIds,
  addDemoRole,
  removeDemoRole,
  resetDemoData,
} from "@/lib/demo-mode";
import { DEMO_TEAM } from "@/lib/demo-seed-data";
import { indexOverrides, personCan, personWorkspaces, personPageMode, OWNER_ROLE_IDS, type AccessOverride, type PersonAccess } from "@/lib/access-overrides";
import { FEATURE_BY_HREF } from "@/lib/feature-visibility";
import { trackDemoVisit } from "@/lib/demo-tracking";

export type GrantMap = Record<string, PermissionKey[] | "all">;

function initialGrants(): GrantMap {
  const map: GrantMap = {};
  for (const r of ROLES) map[r.id] = r.permissions;
  return map;
}

function slugify(label: string): string {
  return (
    label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "role"
  );
}

function nextEmployeeId(team: TeamMember[]): string {
  let max = 0;
  for (const m of team) {
    const match = /^EMP-(\d+)$/.exec(m.id ?? "");
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return `EMP-${String(max + 1).padStart(3, "0")}`;
}

/* ── Local-mode persistence (only used when Supabase is NOT configured) ───── */
const ACCESS_KEY = "repairox-access";
const SESSION_KEY = "repairox-session";
const FEATURE_VISIBILITY_KEY = "repairox-feature-visibility";

interface PersistedAccess {
  grants: GrantMap;
  customRoles: RoleDef[];
  removedBuiltInRoles: string[];
  team: TeamMember[];
}

function migrateTeam(team: TeamMember[]): TeamMember[] {
  return team.map((m, i) => ({
    ...m,
    id: m.id ?? `EMP-${String(i + 1).padStart(3, "0")}`,
    loginEnabled: m.loginEnabled ?? m.status === "active",
    status: m.status ?? "active",
  }));
}

function loadAccess(): PersistedAccess | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACCESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedAccess>;
    return {
      grants: { ...initialGrants(), ...(parsed.grants ?? {}) },
      customRoles: parsed.customRoles ?? [],
      removedBuiltInRoles: parsed.removedBuiltInRoles ?? [],
      team: migrateTeam(parsed.team ?? TEAM_SEED),
    };
  } catch {
    return null;
  }
}

function loadSessionEmail(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function loadFeatureVisibility(): StoreFeatureVisibility | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(FEATURE_VISIBILITY_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoreFeatureVisibility;
  } catch {
    return null;
  }
}

export interface AddRoleInput {
  label: string;
  summary?: string;
  workspaces: WorkspaceId[];
  permissions?: PermissionKey[];
}

export interface AddStaffInput {
  name: string;
  phone?: string;
  email: string;
  hasLogin: boolean;
  password?: string;
  roleId: string;
  branch: string;
  /** Extra store ids (beyond the home branch) the user may also work in.
   *  Each becomes a non-default active user_stores grant. Multi-store access. */
  additionalStoreIds?: string[];
  salaryType?: SalaryType;
  salaryAmount?: number;
  department?: string;
  designation?: string;
  /** Home store id (a real branches.id): the robust binding. `branch` stays the display name. */
  storeId?: string;
  /** HR profile + attendance rules (see TeamMember). */
  employeeCode?: string; joiningDate?: string; shiftStart?: string; shiftEnd?: string; weekOff?: number[]; graceMinutes?: number;
  fullDayMinutes?: number; halfDayMinutes?: number; trackAttendance?: boolean; address?: string; emergencyContact?: string; dateOfBirth?: string;
}

export interface AddStaffResult {
  ok: boolean;
  reason?: "duplicate_email" | "duplicate_code" | "invalid_hr" | "missing_password" | "missing_email" | "server_error" | "plan_limit";
  /** Server-provided detail for generic failures. */
  error?: string;
  member?: TeamMember;
}

export type LoginResult =
  | { ok: true; account: TeamMember; landingHref: string }
  | { ok: false; reason: "not_found" | "bad_password" | "login_disabled" | "suspended" | "invited" };

export function resolveGrantedKeys(grants: GrantMap, roleId: string): Set<PermissionKey> {
  const g = grants[roleId];
  if (!g || g === "all") return new Set(ALL_PERMISSIONS.map((p) => p.key));
  return new Set(g);
}

function checkGrantedPermission(grants: GrantMap, roleId: string, key: PermissionKey): boolean {
  const set = resolveGrantedKeys(grants, roleId);
  return set.has(key) || set.has("full_access");
}

/** Store-SCOPE capability check that does NOT honour `full_access`.
 *  `full_access` = every ACTION; store scope (multi_store_access) is a SEPARATE
 *  axis, so a user with full_access to one store must not gain cross-store
 *  scope. Only the exact key or the platform wildcard `*` (which resolveGrantedKeys
 *  represents as "all") counts. Mirrors the DB's auth_has_store_capability
 *  (migration 0039). */
function checkStoreCapability(grants: GrantMap, roleId: string, key: PermissionKey): boolean {
  const g = grants[roleId];
  // "all" is the client representation of the platform wildcard '*' → cross-store.
  if (g === "all") return true;
  const set = resolveGrantedKeys(grants, roleId);
  return set.has(key); // NOTE: deliberately does NOT check full_access
}

export interface DeleteRoleResult {
  ok: boolean;
  reason?: "platform_owner" | "own_role" | "in_use";
  affectedMembers?: TeamMember[];
}

export interface DeleteMemberResult {
  ok: boolean;
  reason?: "self";
}

interface PermissionsContextValue {
  grants: GrantMap;
  saveGrants: (roleId: string, keys: PermissionKey[]) => Promise<{ ok: boolean; error?: string }>;

  allRoles: RoleDef[];
  getRoleById: (roleId: string) => RoleDef | undefined;
  isCustomRole: (roleId: string) => boolean;
  canDeleteRole: (roleId: string) => boolean;
  addRole: (input: AddRoleInput) => string;
  deleteRole: (roleId: string, reassignTo?: string) => DeleteRoleResult;
  updateRoleWorkspaces: (roleId: string, workspaces: WorkspaceId[]) => void;
  /** Rename a role / edit its description. The role id (the stable key every
   *  staff row + grant references) is NEVER changed — only the display label
   *  and summary. Platform Owner can't be renamed. */
  updateRoleMeta: (roleId: string, meta: { label?: string; summary?: string }) => void;

  team: TeamMember[];
  membersInRole: (roleId: string) => TeamMember[];
  getStaffById: (id: string) => TeamMember | undefined;
  setMemberRole: (email: string, roleId: string) => void;
  /** Relocate a member to a different HOME store (by store id). */
  setMemberStore: (id: string, storeId: string) => void;
  deleteMember: (email: string) => DeleteMemberResult;

  addStaff: (input: AddStaffInput) => Promise<AddStaffResult>;
  updateStaff: (id: string, updates: Partial<TeamMember>) => void;
  /** Self-service: the signed-in user edits their own name / phone / photo /
   *  language / access PIN. */
  updateProfile: (updates: {
    name?: string;
    phone?: string;
    avatarUrl?: string | null;
    language?: string;
    accessPin?: string | null;
  }) => Promise<{ ok: boolean; reason?: string }>;
  /** Re-read the team from the database (after an edit made through apiFetch). */
  refreshTeam: () => Promise<void>;
  /** Authenticated fetch to a server route (attaches the bearer token). */
  apiFetch: (path: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: any }>;
  resetPassword: (id: string, newPassword: string, opts?: { temporary?: boolean; email?: string }) => void;
  setStaffStatus: (id: string, status: TeamMember["status"]) => void;
  toggleLogin: (id: string, enabled: boolean, password?: string) => void;

  authReady: boolean;
  currentUser: TeamMember | null;
  login: (email: string, password: string) => Promise<LoginResult>;
  logout: () => void;
  landingForRole: (roleId: string) => string;

  adminRoleId: string;
  activeRoleId: string;
  role: RoleDef;
  can: (key: PermissionKey) => boolean;
  /** Store-scope capability check — does NOT treat full_access as multi-store.
   *  Use for cross-store / multi-store gates (see checkStoreCapability). */
  canStore: (key: PermissionKey) => boolean;
  allowedWorkspaces: WorkspaceDef[];

  isPreviewing: boolean;
  previewRoleId: string | null;
  enterPreview: (roleId: string) => void;
  exitPreview: () => void;

  /* ── Feature Visibility ── */
  featureVisibility: StoreFeatureVisibility;
  setFeatureVisibility: (roleId: string, featureId: string, mode: VisibilityMode) => void;
  setFeatureVisibilityBulk: (roleId: string, updates: Record<string, VisibilityMode>) => void;
  getVisibility: (featureId: string) => VisibilityMode;
  getVisibilityByHref: (href: string) => VisibilityMode;
  /* ── Per-person exceptions (0151) ── */
  /** The signed-in person's own exceptions on top of their role (null = none / previewing a role). */
  myAccess: PersonAccess | null;
  /** Read another person's exceptions (Roles & Permissions editor). */
  loadPersonAccess: (staffId: string) => Promise<{ ok: boolean; overrides: AccessOverride[]; error?: string }>;
  /** Replace another person's exceptions. */
  savePersonAccess: (staffId: string, overrides: AccessOverride[]) => Promise<{ ok: boolean; error?: string }>;
  /* ── Demo Mode ── */
  isDemoMode: boolean;
  demoRoleIds: string[];
  demoResetCounter: number;
  toggleDemoRole: (roleId: string, enabled: boolean) => void;
  resetDemo: () => void;
}

const PermissionsContext = createContext<PermissionsContextValue | null>(null);

export function PermissionsProvider({ children }: { children: ReactNode }) {
  const [grants, setGrants] = useState<GrantMap>(initialGrants);
  const [customRoles, setCustomRoles] = useState<RoleDef[]>([]);
  const [removedBuiltInRoles, setRemovedBuiltInRoles] = useState<string[]>([]);
  const [team, setTeam] = useState<TeamMember[]>(TEAM_SEED);
  const [previewRoleId, setPreviewRoleId] = useState<string | null>(null);
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [featureVisibility, setFeatureVisibilityState] = useState<StoreFeatureVisibility>({});
  const [demoRoleIds, setDemoRoleIdsState] = useState<string[]>(getDemoRoleIds);
  const [demoResetCounter, setDemoResetCounter] = useState(0);

  /* ── Authed API helper (browser → server routes) ── */
  const apiFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    let token: string | undefined;
    if (supabase) token = (await supabase.auth.getSession()).data.session?.access_token;
    const send = (t: string | undefined) => fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(t ? { Authorization: `Bearer ${t}` } : {}),
        ...(init.headers ?? {}),
      },
    });
    let res = await send(token);
    let json: any = null;
    try { json = await res.json(); } catch { /* no body */ }
    // A stored access token can be stale (expired while the tab slept, or the
    // session was ended elsewhere). Refresh once and retry before failing.
    if (res.status === 401 && supabase && token) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      const fresh = refreshed.session?.access_token;
      if (fresh && fresh !== token) {
        res = await send(fresh);
        json = null;
        try { json = await res.json(); } catch { /* no body */ }
      }
    }
    return { ok: res.ok, status: res.status, json };
  }, []);

  /* ── Supabase read helpers ── */
  const refreshTeamFromDb = useCallback(async () => {
    if (!supabase) return;
    // Prefer the SERVICE-ROLE server route: it returns every member of the
    // caller's organization, so a just-created user always shows up here. The
    // direct browser query is bound by the staff_read RLS policy
    // (organization_id = auth_org_id()), which can hide a newly-created row when
    // an org-bootstrap mismatch lands it in a different org. We fall back to the
    // RLS query only if the server route is unavailable.
    try {
      const res = await apiFetch("/api/staff");
      if (res.ok && res.json?.ok && Array.isArray(res.json.members)) {
        setTeam(res.json.members as TeamMember[]);
        return;
      }
    } catch { /* fall through to the direct query */ }
    const { data, error } = await supabase.from("staff").select("*").order("created_at", { ascending: true });
    if (error || !data) return;
    setTeam(data.map((r) => rowToStaff(r as StaffRow)));
  }, [apiFetch]);

  const loadAccessFromDb = useCallback(async () => {
    if (!supabase) return;
    // role_permissions easily passes Supabase's default 1000-row response cap (one row per
    // role × key), and a truncated read silently drops grants (e.g. Superuser shows off and
    // modules look empty even though the DB has them). Page through ALL rows.
    const loadAllGrants = async () => {
      const PAGE = 1000;
      const out: { role_id: string; permission_key: string }[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase!.from("role_permissions").select("role_id, permission_key").order("role_id").order("permission_key").range(from, from + PAGE - 1);
        if (error || !data) return from === 0 ? null : out;
        out.push(...(data as { role_id: string; permission_key: string }[]));
        if (data.length < PAGE) return out;
      }
    };
    const [{ data: dbRoles }, dbGrants, { data: dbFv }] = await Promise.all([
      supabase.from("roles").select("*"),
      loadAllGrants(),
      supabase.from("feature_visibility").select("*"),
    ]);
    if (!dbRoles || dbRoles.length === 0) return; // not seeded yet — keep static defaults

    // Grants map from role_permissions ('*' means all).
    const gmap: GrantMap = {};
    for (const r of dbRoles) gmap[r.id] = [];
    for (const g of (dbGrants ?? [])) {
      if (g.permission_key === "*") gmap[g.role_id] = "all";
      else if (gmap[g.role_id] !== "all") (gmap[g.role_id] as PermissionKey[]).push(g.permission_key as PermissionKey);
    }

    const builtinById = new Map(ROLES.map((r) => [r.id, r]));
    const presentIds = new Set(dbRoles.map((r) => r.id));
    // A role becomes an "override" (surfaced via customRoles) when it is a true
    // custom role, OR when a built-in role's DB row differs from the hardcoded
    // default — including a RENAMED label/summary or changed workspaces. Without
    // this, a rename of a built-in role (e.g. "Shop Owner / Branch Manager")
    // would be read back from the DB but then discarded in favour of the static
    // default, making the new name "snap back".
    const custom: RoleDef[] = dbRoles
      .filter((r) => {
        const builtIn = builtinById.get(r.id);
        if (!r.is_custom && !builtIn) return true; // unknown id → treat as custom
        if (r.is_custom) return true;
        if (!builtIn) return true;
        // Built-in: keep the DB row only when it overrides label/summary/workspaces.
        const dbWs = JSON.stringify((r.workspaces ?? []) as WorkspaceId[]);
        const defWs = JSON.stringify(builtIn.workspaces);
        const labelChanged = typeof r.label === "string" && r.label.trim() !== "" && r.label !== builtIn.label;
        const summaryChanged = (r.summary ?? "") !== (builtIn.summary ?? "");
        return labelChanged || summaryChanged || dbWs !== defWs;
      })
      .map((r) => {
        const builtIn = builtinById.get(r.id);
        return {
          id: r.id,
          // Fall back to the built-in default for an empty DB value.
          label: (typeof r.label === "string" && r.label.trim() !== "") ? r.label : (builtIn?.label ?? r.id),
          summary: r.summary ?? builtIn?.summary ?? "",
          workspaces: ((r.workspaces ?? builtIn?.workspaces ?? []) as WorkspaceId[]),
          permissions: gmap[r.id] === "all" ? "all" : ((gmap[r.id] as PermissionKey[]) ?? []),
        };
      });
    const removed = ROLES.filter((r) => !presentIds.has(r.id)).map((r) => r.id);

    setGrants({ ...initialGrants(), ...gmap });
    setCustomRoles(custom);
    setRemovedBuiltInRoles(removed);

    // Feature visibility from DB: rows have role_id, feature_id, mode
    if (dbFv && dbFv.length > 0) {
      const fvMap: StoreFeatureVisibility = {};
      for (const row of dbFv) {
        if (!fvMap[row.role_id]) fvMap[row.role_id] = {};
        fvMap[row.role_id][row.feature_id] = row.mode as VisibilityMode;
      }
      setFeatureVisibilityState(fvMap);
    }
  }, []);

  /* ── Hydration ── */
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      // Local prototype mode.
      const access = loadAccess();
      if (access) {
        setGrants(access.grants);
        setCustomRoles(access.customRoles);
        setRemovedBuiltInRoles(access.removedBuiltInRoles);
        setTeam(access.team);
      }
      const fv = loadFeatureVisibility();
      if (fv) setFeatureVisibilityState(fv);
      const sessionEmail = loadSessionEmail();
      setCurrentUserEmail(sessionEmail);
      // Auto-reset for demo users on session restore
      if (sessionEmail) {
        const member = (access?.team ?? TEAM_SEED).find((m) => normalizeEmail(m.email) === normalizeEmail(sessionEmail));
        if (member && isDemoRole(member.roleId)) {
          resetDemoData();
        }
      }
      setHydrated(true);
      return;
    }

    // Supabase mode.
    let active = true;
    (async () => {
      await loadAccessFromDb();
      // Also load feature visibility from localStorage (works as local cache
      // and ensures visibility config set by the owner applies to demo users
      // on the same device).
      const fv = loadFeatureVisibility();
      if (fv) setFeatureVisibilityState((prev) => {
        // Merge: DB takes priority, localStorage fills gaps
        return Object.keys(fv).length > 0 || Object.keys(prev).length === 0 ? { ...prev, ...fv } : prev;
      });
      const { data } = await supabase.auth.getSession();
      const email = data.session?.user?.email ?? null;
      if (email) {
        await refreshTeamFromDb();
        if (active) setCurrentUserEmail(email);
      }
      // If this is a demo user, auto-reset demo data on every session restore
      if (active && email) {
        // Find their role from the team loaded above
        const staffList = await supabase.from("staff").select("role_id").ilike("email", email).limit(1);
        const roleId = staffList.data?.[0]?.role_id;
        if (roleId && isDemoRole(roleId)) {
          resetDemoData();
        }
      }
      if (active) setHydrated(true);
    })();

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
      const email = session?.user?.email ?? null;
      setCurrentUserEmail(email);
      if (email) {
        // Re-read BOTH the staff directory AND the role→permission grants on
        // every auth event (login / token refresh / user switch) so a session
        // that was signed in before an admin changed a role picks up the new
        // effective permissions without a hard reload.
        await Promise.all([refreshTeamFromDb(), loadAccessFromDb()]);
      }
    });

    /* ── Live permission propagation ──────────────────────────────────────
       An admin changing a role writes to `roles` / `role_permissions` in
       Postgres. Every OTHER signed-in session must converge on that change
       without a manual reload. We subscribe to Postgres changes on both
       tables and re-read the authoritative grants map whenever they change.
       Realtime must be enabled for these tables in Supabase; if it isn't,
       the focus/visibility revalidation below is the guaranteed fallback. */
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleGrantsRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      // Debounce: a single role save fires several row events (DELETE + INSERTs).
      refreshTimer = setTimeout(() => { if (active) loadAccessFromDb(); }, 250);
    };

    // Local non-null handle (this branch only runs when supabase is configured)
    // so the cleanup closure can call removeChannel without a null check.
    const sb = supabase;
    const channel = sb
      .channel("repairox-access-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "role_permissions" }, scheduleGrantsRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "roles" }, scheduleGrantsRefresh)
      .subscribe();

    /* ── Revalidate on focus / tab visibility ─────────────────────────────
       Guaranteed fallback that does NOT depend on realtime being enabled:
       whenever the user returns to the tab, re-pull the grants so a stale
       snapshot can never survive a context switch. Cheap (two small selects)
       and only runs on focus, not on a timer. */
    const revalidate = () => { if (active && document.visibilityState === "visible") loadAccessFromDb(); };
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);

    return () => {
      active = false;
      sub.subscription.unsubscribe();
      if (refreshTimer) clearTimeout(refreshTimer);
      sb.removeChannel(channel);
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [loadAccessFromDb, refreshTeamFromDb]);

  // Persist local-mode state only (Supabase mode is authoritative in the DB).
  useEffect(() => {
    if (isSupabaseConfigured || !hydrated || typeof window === "undefined") return;
    try {
      const payload: PersistedAccess = { grants, customRoles, removedBuiltInRoles, team };
      localStorage.setItem(ACCESS_KEY, JSON.stringify(payload));
    } catch { /* ignore */ }
  }, [grants, customRoles, removedBuiltInRoles, team, hydrated]);

  useEffect(() => {
    if (isSupabaseConfigured || !hydrated || typeof window === "undefined") return;
    try {
      if (currentUserEmail) localStorage.setItem(SESSION_KEY, currentUserEmail);
      else localStorage.removeItem(SESSION_KEY);
    } catch { /* ignore */ }
  }, [currentUserEmail, hydrated]);

  // Persist feature visibility — always use localStorage (shared across all users on this device).
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      localStorage.setItem(FEATURE_VISIBILITY_KEY, JSON.stringify(featureVisibility));
    } catch { /* ignore */ }
  }, [featureVisibility, hydrated]);

  const allRoles = useMemo(
    () => {
      const customById = new Map(customRoles.map((r) => [r.id, r]));
      const builtinIds = new Set(ROLES.map((r) => r.id));
      // Built-in roles keep their original ORDER and slot — but if a built-in
      // has been overridden (e.g. RENAMED), use the override so the new name
      // shows in place rather than jumping to the end of the list.
      const builtIn = ROLES
        .filter((r) => !removedBuiltInRoles.includes(r.id))
        .map((r) => customById.get(r.id) ?? r);
      // Purely custom roles (new ids) append after the built-ins.
      const purelyCustom = customRoles.filter(
        (r) => !builtinIds.has(r.id) && !removedBuiltInRoles.includes(r.id)
      );
      return [...builtIn, ...purelyCustom];
    },
    [customRoles, removedBuiltInRoles]
  );
  const roleMap = useMemo(() => Object.fromEntries(allRoles.map((r) => [r.id, r])), [allRoles]);
  const getRoleById = useCallback((roleId: string) => roleMap[roleId], [roleMap]);

  const allowedWorkspacesForRole = useCallback(
    (roleId: string): WorkspaceDef[] => {
      const r = roleMap[roleId];
      if (!r) return [];
      return WORKSPACES.filter((w) => r.workspaces.includes(w.id));
    },
    [roleMap]
  );

  const isCustomRole = useCallback(
    (roleId: string) => customRoles.some((r) => r.id === roleId),
    [customRoles]
  );

  const currentUser = useMemo<TeamMember | null>(() => {
    if (!currentUserEmail) return null;
    const norm = normalizeEmail(currentUserEmail);
    return team.find((m) => normalizeEmail(m.email) === norm) ?? null;
  }, [currentUserEmail, team]);

  // Keep the activity-log actor in sync with the real signed-in user.
  useEffect(() => {
    setCurrentActor(
      currentUser?.name ?? null,
      currentUser?.branch ?? CURRENT_USER.branch,
      currentUser?.id ?? null
    );
  }, [currentUser?.name, currentUser?.branch, currentUser?.id]);

  const adminRoleId = currentUser?.roleId ?? CURRENT_USER.roleId;
  const activeRoleId = previewRoleId ?? adminRoleId;
  /* ── The signed-in person's own exceptions (RLS: own rows readable). ── */
  const [myOverrides, setMyOverrides] = useState<AccessOverride[]>([]);
  const myStaffId = currentUser?.id ?? null;
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !myStaffId) { setMyOverrides([]); return; }
    let alive = true;
    const load = async () => {
      const { data, error } = await supabase!.from("staff_access_overrides").select("kind, key, effect").eq("staff_id", myStaffId);
      if (alive) setMyOverrides(error ? [] : ((data ?? []) as AccessOverride[]));
    };
    void load();
    const ch = supabase!.channel(`sao-${myStaffId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "staff_access_overrides", filter: `staff_id=eq.${myStaffId}` }, () => void load())
      .subscribe();
    return () => { alive = false; void supabase!.removeChannel(ch); };
  }, [myStaffId]);
  // Exceptions apply to the REAL user only — never while previewing a role, never to owners.
  const myAccess = useMemo<PersonAccess | null>(() => {
    if (previewRoleId || OWNER_ROLE_IDS.has(adminRoleId) || myOverrides.length === 0) return null;
    return indexOverrides(myOverrides);
  }, [previewRoleId, adminRoleId, myOverrides]);

  /** True when the current user is in a demo-flagged role. */
  const isDemoMode = useMemo(() => isDemoRole(adminRoleId), [adminRoleId, demoRoleIds]);

  const canDeleteRole = useCallback(
    (roleId: string) => roleId !== "platform_owner" && roleId !== adminRoleId,
    [adminRoleId]
  );

  /* ── Grant edits ── */
  const saveGrants = useCallback(async (roleId: string, keys: PermissionKey[]): Promise<{ ok: boolean; error?: string }> => {
    // Guarantee: the wildcard god-keys (`full_access` / `*`) that BYPASS the
    // matrix may only ever belong to owner roles. For every other role we strip
    // them before saving, so the role is governed strictly by its explicit
    // matrix capabilities. The DB enforces the same rule (migration 0036); this
    // client strip just avoids a needless save error and keeps intent clear.
    const OWNER_WILDCARD_ROLES = new Set(["master_shop_owner", "platform_owner"]);
    if (!OWNER_WILDCARD_ROLES.has(roleId)) {
      keys = keys.filter((k) => (k as string) !== "full_access" && (k as string) !== "*");
    }
    // Optimistically reflect the change locally (also the source of truth in
    // local/demo mode, where it's persisted to localStorage by an effect).
    setGrants((prev) => ({ ...prev, [roleId]: keys }));
    if (!isSupabaseConfigured) return { ok: true };
    // Supabase mode: the DB is authoritative — await the write and report the
    // real result so the UI never shows "Saved" for a write that didn't land.
    const res = await apiFetch(`/api/roles/${roleId}`, {
      method: "PATCH",
      body: JSON.stringify({ permissions: keys }),
    });
    if (!res.ok || res.json?.ok === false) {
      return { ok: false, error: res.json?.error ?? `Save failed (status ${res.status}).` };
    }
    // The DB is now authoritative — re-read the full grants map so the editing
    // admin's in-memory state matches exactly what landed (and so any derived
    // state converges on the persisted truth rather than the optimistic array).
    // Other signed-in sessions converge via the realtime subscription + focus
    // revalidation wired in the hydration effect below.
    await loadAccessFromDb();
    return { ok: true };
  }, [apiFetch, loadAccessFromDb]);

  const addRole = useCallback(({ label, summary, workspaces, permissions = [] }: AddRoleInput) => {
    const base = slugify(label);
    let id = base;
    let n = 2;
    while (ROLES.some((r) => r.id === id) || customRoles.some((r) => r.id === id)) id = `${base}_${n++}`;
    const newRole: RoleDef = {
      id,
      label: label.trim(),
      summary: summary?.trim() || `Custom role created by an administrator.`,
      workspaces: workspaces.length > 0 ? workspaces : WORKSPACES.map((w) => w.id),
      permissions,
    };
    setCustomRoles((prev) => [...prev, newRole]);
    setGrants((prev) => ({ ...prev, [id]: permissions }));
    if (isSupabaseConfigured) {
      apiFetch("/api/roles", {
        method: "POST",
        body: JSON.stringify({ id, label: newRole.label, summary: newRole.summary, workspaces: newRole.workspaces, permissions }),
      }).then(() => loadAccessFromDb());
    }
    return id;
  }, [customRoles, apiFetch, loadAccessFromDb]);

  const updateRoleWorkspaces = useCallback((roleId: string, workspaces: WorkspaceId[]) => {
    // Update built-in roles by moving them to custom (override) or update existing custom role.
    setCustomRoles((prev) => {
      const existing = prev.find((r) => r.id === roleId);
      if (existing) {
        return prev.map((r) => (r.id === roleId ? { ...r, workspaces } : r));
      }
      // Built-in role — clone it into customRoles with the new workspaces.
      const builtIn = ROLES.find((r) => r.id === roleId);
      if (builtIn) {
        return [...prev, { ...builtIn, workspaces }];
      }
      return prev;
    });
    if (isSupabaseConfigured) {
      apiFetch(`/api/roles/${roleId}`, { method: "PATCH", body: JSON.stringify({ workspaces }) })
        .then(() => loadAccessFromDb());
    }
  }, [apiFetch, loadAccessFromDb]);

  /* Rename a role / edit its description. Mirrors updateRoleWorkspaces: a
     built-in role is cloned into customRoles (an override) so the new name
     shows immediately; a custom role is updated in place. The role id is
     immutable — assignments and grants (which reference the id) are untouched.
     Platform Owner's identity is protected (server also rejects). */
  const updateRoleMeta = useCallback((roleId: string, meta: { label?: string; summary?: string }) => {
    if (roleId === "platform_owner") return;
    const label = meta.label?.trim();
    const summary = meta.summary?.trim();
    if (meta.label !== undefined && !label) return; // never blank the name

    setCustomRoles((prev) => {
      const apply = (r: RoleDef): RoleDef => ({
        ...r,
        ...(meta.label !== undefined ? { label: label! } : {}),
        ...(meta.summary !== undefined ? { summary: summary ?? "" } : {}),
      });
      const existing = prev.find((r) => r.id === roleId);
      if (existing) return prev.map((r) => (r.id === roleId ? apply(r) : r));
      const builtIn = ROLES.find((r) => r.id === roleId);
      if (builtIn) return [...prev, apply(builtIn)];
      return prev;
    });

    if (isSupabaseConfigured) {
      // Send the role's full base shape so the server can UPSERT when a
      // built-in role has no row yet (older seeds). The server ignores the
      // extra fields when the row already exists.
      const base = ROLES.find((r) => r.id === roleId);
      const payload: { label?: string; summary?: string; workspaces?: WorkspaceId[] } = {};
      if (meta.label !== undefined) payload.label = label!;
      if (meta.summary !== undefined) payload.summary = summary ?? "";
      if (base) payload.workspaces = base.workspaces;
      apiFetch(`/api/roles/${roleId}`, { method: "PATCH", body: JSON.stringify(payload) })
        .then(() => loadAccessFromDb());
    }
  }, [apiFetch, loadAccessFromDb]);

  const membersInRole = useCallback((roleId: string) => team.filter((m) => m.roleId === roleId), [team]);
  const getStaffById = useCallback((id: string) => team.find((m) => m.id === id), [team]);

  const setMemberRole = useCallback((email: string, roleId: string) => {
    const now = new Date().toISOString();
    const member = team.find((m) => m.email === email);
    setTeam((prev) => prev.map((m) => (m.email === email ? { ...m, roleId, updatedAt: now } : m)));
    if (isSupabaseConfigured && member) {
      apiFetch(`/api/staff/${member.id}`, { method: "PATCH", body: JSON.stringify({ roleId }) })
        .then(() => refreshTeamFromDb());
    }
  }, [team, apiFetch, refreshTeamFromDb]);

  /* Relocate a member to a new HOME store. Optimistically updates the local
     branchId; the server re-scopes user_stores, writes the store-change audit,
     and returns the resolved branch NAME, which refreshTeamFromDb brings back. */
  const setMemberStore = useCallback((id: string, storeId: string) => {
    const now = new Date().toISOString();
    setTeam((prev) => prev.map((m) => (m.id === id ? { ...m, branchId: storeId, updatedAt: now } : m)));
    if (isSupabaseConfigured) {
      apiFetch(`/api/staff/${id}`, { method: "PATCH", body: JSON.stringify({ storeId }) })
        .then(() => refreshTeamFromDb());
    }
  }, [apiFetch, refreshTeamFromDb]);

  const deleteRole = useCallback((roleId: string, reassignTo?: string): DeleteRoleResult => {
    if (roleId === "platform_owner") return { ok: false, reason: "platform_owner" };
    if (roleId === adminRoleId) return { ok: false, reason: "own_role" };
    const affected = team.filter((m) => m.roleId === roleId);
    if (affected.length > 0 && !reassignTo) return { ok: false, reason: "in_use", affectedMembers: affected };
    if (affected.length > 0 && reassignTo) {
      setTeam((prev) => prev.map((m) => (m.roleId === roleId ? { ...m, roleId: reassignTo } : m)));
    }
    setCustomRoles((prev) => prev.filter((r) => r.id !== roleId));
    setRemovedBuiltInRoles((prev) => (prev.includes(roleId) ? prev : [...prev, roleId]));
    setGrants((prev) => { const next = { ...prev }; delete next[roleId]; return next; });
    setPreviewRoleId((prev) => (prev === roleId ? null : prev));
    if (isSupabaseConfigured) {
      const q = reassignTo ? `?reassignTo=${encodeURIComponent(reassignTo)}` : "";
      apiFetch(`/api/roles/${roleId}${q}`, { method: "DELETE" }).then(() => {
        // Re-read staff (reassignment) AND grants (the deleted role's rows are
        // gone) so no session keeps resolving against a removed role.
        refreshTeamFromDb();
        loadAccessFromDb();
      });
    }
    return { ok: true };
  }, [adminRoleId, team, apiFetch, refreshTeamFromDb, loadAccessFromDb]);

  const deleteMember = useCallback((email: string): DeleteMemberResult => {
    const selfEmail = currentUser?.email ?? CURRENT_USER.email;
    if (normalizeEmail(email) === normalizeEmail(selfEmail)) return { ok: false, reason: "self" };
    const member = team.find((m) => m.email === email);
    setTeam((prev) => prev.filter((m) => m.email !== email));
    if (isSupabaseConfigured && member) {
      apiFetch(`/api/staff/${member.id}`, { method: "DELETE" }).then(() => refreshTeamFromDb());
    }
    return { ok: true };
  }, [currentUser, team, apiFetch, refreshTeamFromDb]);

  /* ── Staff creation ── */
  const addStaff = useCallback(async (input: AddStaffInput): Promise<AddStaffResult> => {
    const email = normalizeEmail(input.email);
    if (input.hasLogin && !email) return { ok: false, reason: "missing_email" };
    if (input.hasLogin && !input.password) return { ok: false, reason: "missing_password" };

    if (isSupabaseConfigured) {
      const res = await apiFetch("/api/staff", {
        method: "POST",
        body: JSON.stringify({ ...input, email: input.email, createdBy: currentUser?.name }),
      });
      if (!res.ok || !res.json?.ok) {
        return { ok: false, reason: res.json?.reason ?? "server_error", error: res.json?.error ?? (res.json ? undefined : `Request failed (HTTP ${res.status})`) };
      }
      await refreshTeamFromDb();
      return { ok: true, member: res.json.member };
    }

    // Local mode
    if (email && team.some((m) => normalizeEmail(m.email) === email)) return { ok: false, reason: "duplicate_email" };
    const id = nextEmployeeId(team);
    const now = new Date().toISOString();
    const member: TeamMember = {
      id,
      name: input.name.trim(),
      email: input.email.trim(),
      phone: input.phone?.trim() || undefined,
      roleId: input.roleId,
      branch: input.branch,
      status: "active",
      loginEnabled: input.hasLogin,
      passwordHash: input.hasLogin && input.password ? hashPassword(input.password, id) : undefined,
      department: input.department,
      designation: input.designation ?? roleMap[input.roleId]?.label,
      joiningDate: input.joiningDate || now.slice(0, 10),
      salaryType: input.salaryType,
      salaryAmount: input.salaryAmount,
      employeeCode: input.employeeCode, shiftStart: input.shiftStart, shiftEnd: input.shiftEnd, weekOff: input.weekOff, graceMinutes: input.graceMinutes,
      fullDayMinutes: input.fullDayMinutes, halfDayMinutes: input.halfDayMinutes, trackAttendance: input.trackAttendance ?? true,
      address: input.address, emergencyContact: input.emergencyContact, dateOfBirth: input.dateOfBirth,
      createdBy: currentUser?.name ?? CURRENT_USER.name,
      createdAt: now,
      updatedAt: now,
    };
    setTeam((prev) => [member, ...prev]);
    return { ok: true, member };
  }, [team, currentUser, roleMap, apiFetch, refreshTeamFromDb]);

  const updateStaff = useCallback((id: string, updates: Partial<TeamMember>) => {
    const now = new Date().toISOString();
    setTeam((prev) => prev.map((m) => (m.id === id ? { ...m, ...updates, updatedAt: now } : m)));
    if (isSupabaseConfigured) {
      apiFetch(`/api/staff/${id}`, { method: "PATCH", body: JSON.stringify(updates) }).then(() => refreshTeamFromDb());
    }
  }, [apiFetch, refreshTeamFromDb]);

  /* Self-service profile update — works for every signed-in user (not just
     admins). Applies an optimistic local change, then persists.

     Persistence strategy (Supabase mode):
       1) Write the user's OWN staff row straight from the browser under RLS.
          This needs no server-only service-role key, so profile saving works
          even if that key isn't configured on the deployment. (Admins are
          allowed by the staff_write policy; other staff by staff_self_update.)
       2) If that direct write is blocked (policy not applied yet), fall back to
          the privileged /api/profile route (service-role key).
     Either way the DB is the source of truth, so the change survives refresh
     and logout/login. */
  const updateProfile = useCallback(async (
    updates: { name?: string; phone?: string; avatarUrl?: string | null; language?: string; accessPin?: string | null }
  ): Promise<{ ok: boolean; reason?: string }> => {
    const id = currentUser?.id;
    if (!id) return { ok: false, reason: "no_user" };
    const now = new Date().toISOString();
    setTeam((prev) => prev.map((m) => {
      if (m.id !== id) return m;
      const next: TeamMember = { ...m, updatedAt: now };
      if (updates.name !== undefined) next.name = updates.name;
      if (updates.phone !== undefined) next.phone = updates.phone;
      if (updates.avatarUrl !== undefined) next.avatarUrl = updates.avatarUrl ?? undefined;
      return next;
    }));

    // The Access PIN must be hashed server-side, so any request that touches it
    // skips the direct browser write and goes straight to the privileged route.
    const needsServer = updates.accessPin !== undefined;

    if (isSupabaseConfigured && supabase && !needsServer) {
      // 1) Direct, RLS-protected write of the caller's own row.
      const payload: Record<string, unknown> = {};
      if (updates.name !== undefined) payload.name = updates.name;
      if (updates.phone !== undefined) payload.phone = updates.phone || null;
      if (updates.avatarUrl !== undefined) payload.avatar_url = updates.avatarUrl ?? null;
      if (updates.language !== undefined) payload.language = updates.language;

      const direct = await supabase.from("staff").update(payload).eq("id", id).select("*").maybeSingle();
      if (!direct.error && direct.data) {
        const saved = rowToStaff(direct.data as StaffRow);
        setTeam((prev) => prev.map((m) => (m.id === id ? saved : m)));
        return { ok: true };
      }
    }

    if (isSupabaseConfigured && supabase) {
      // 2) Privileged server route — handles PIN hashing and is the fallback
      //    when the direct RLS write above is blocked.
      const res = await apiFetch("/api/profile", { method: "PATCH", body: JSON.stringify(updates) });
      if (!res.ok || !res.json?.ok) {
        // Nothing persisted — discard the optimistic change so the form shows
        // the real DB state instead of falsely appearing saved until a refresh.
        await refreshTeamFromDb();
        return { ok: false, reason: res.json?.reason ?? (res.status === 401 ? "unauthorized" : "server_error") };
      }
      const saved = res.json.member as TeamMember | undefined;
      if (saved) setTeam((prev) => prev.map((m) => (m.id === saved.id ? saved : m)));
      await refreshTeamFromDb();
    }
    return { ok: true };
  }, [currentUser, apiFetch, refreshTeamFromDb]);

  const resetPassword = useCallback((id: string, newPassword: string, opts?: { temporary?: boolean; email?: string }) => {
    const now = new Date().toISOString();
    const temporary = Boolean(opts?.temporary);
    const email = opts?.email?.trim() || undefined;
    setTeam((prev) => prev.map((m) => (m.id === id
      ? {
          ...m,
          passwordHash: hashPassword(newPassword, id),
          loginEnabled: true,
          lastPasswordChangedAt: now,
          passwordResetRequired: temporary,
          ...(email ? { email } : {}),
          updatedAt: now,
        }
      : m)));
    if (isSupabaseConfigured) {
      apiFetch(`/api/staff/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ password: newPassword, loginEnabled: true, temporary, ...(email ? { email } : {}) }),
      }).then(() => refreshTeamFromDb());
    }
  }, [apiFetch, refreshTeamFromDb]);

  const setStaffStatus = useCallback((id: string, status: TeamMember["status"]) => {
    const now = new Date().toISOString();
    setTeam((prev) => prev.map((m) => (m.id === id ? { ...m, status, updatedAt: now } : m)));
    if (isSupabaseConfigured) {
      apiFetch(`/api/staff/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }).then(() => refreshTeamFromDb());
    }
  }, [apiFetch, refreshTeamFromDb]);

  const toggleLogin = useCallback((id: string, enabled: boolean, password?: string) => {
    const now = new Date().toISOString();
    setTeam((prev) => prev.map((m) => {
      if (m.id !== id) return m;
      return {
        ...m,
        loginEnabled: enabled,
        passwordHash: enabled && password ? hashPassword(password, id) : m.passwordHash,
        updatedAt: now,
      };
    }));
    if (isSupabaseConfigured) {
      apiFetch(`/api/staff/${id}`, { method: "PATCH", body: JSON.stringify({ loginEnabled: enabled, ...(password ? { password } : {}) }) })
        .then(() => refreshTeamFromDb());
    }
  }, [apiFetch, refreshTeamFromDb]);

  /* ── Session ── */
  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const norm = normalizeEmail(email);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: norm, password });
      if (error || !data.user) {
        const msg = error?.message?.toLowerCase() ?? "";
        if (msg.includes("ban")) return { ok: false, reason: "suspended" };
        return { ok: false, reason: "bad_password" };
      }
      // Load the linked profile to drive permissions + landing.
      // Load the profile AND the role grants together, so the app opens with
      // the signed-in user's real permissions (no reload needed to see data).
      const [{ data: rows }] = await Promise.all([
        supabase.from("staff").select("*").ilike("email", norm).limit(1),
        loadAccessFromDb(),
      ]);
      const account = rows && rows[0] ? rowToStaff(rows[0] as StaffRow) : null;
      if (!account) { await supabase.auth.signOut({ scope: "local" }); return { ok: false, reason: "not_found" }; }
      if (!account.loginEnabled) { await supabase.auth.signOut({ scope: "local" }); return { ok: false, reason: "login_disabled" }; }
      if (account.status === "suspended") { await supabase.auth.signOut({ scope: "local" }); return { ok: false, reason: "suspended" }; }
      // Don't block the redirect on the full team fetch: seed the signed-in
      // account right away (so currentUser resolves instantly) and refresh the
      // whole directory in the background.
      setTeam((prev) => (prev.some((m) => m.id === account.id) ? prev : [...prev, account]));
      void refreshTeamFromDb();
      // Every fresh sign-in registers a NEW device handle. A stale handle left in
      // localStorage (revoked by another sign-in, or never cleared on expiry)
      // would get HTTP 410 on the first heartbeat and bounce the user to /login.
      try { if (typeof window !== "undefined") localStorage.removeItem("repairox-session-token"); } catch { /* ignore */ }
      setCurrentUserEmail(account.email);
      setPreviewRoleId(null);
      // Auto-reset demo data on every login for demo users
      if (isDemoRole(account.roleId)) {
        resetDemoData();
        // Set flag so app-shell does a hard refresh after navigation completes
        if (typeof window !== "undefined") localStorage.setItem("repairox-demo-needs-reload", "1");
        trackDemoVisit();
      }
      return { ok: true, account, landingHref: account.roleId === "ninja" ? "/ninja" : computeLandingHref(allowedWorkspacesForRole(account.roleId)) };
    }

    // Local mode
    const acc = team.find((m) => normalizeEmail(m.email) === norm);
    if (!acc) return { ok: false, reason: "not_found" };
    if (!acc.loginEnabled || !acc.passwordHash) return { ok: false, reason: "login_disabled" };
    if (acc.status === "suspended") return { ok: false, reason: "suspended" };
    if (acc.status === "invited") return { ok: false, reason: "invited" };
    if (!verifyPassword(password, acc.id, acc.passwordHash)) return { ok: false, reason: "bad_password" };
    const now = new Date().toISOString();
    setTeam((prev) => prev.map((m) => (m.id === acc.id ? { ...m, lastLogin: now } : m)));
    setCurrentUserEmail(acc.email);
    setPreviewRoleId(null);
    // Auto-reset demo data on every login for demo users
    if (isDemoRole(acc.roleId)) {
      resetDemoData();
      if (typeof window !== "undefined") localStorage.setItem("repairox-demo-needs-reload", "1");
      trackDemoVisit();
    }
    return { ok: true, account: { ...acc, lastLogin: now }, landingHref: acc.roleId === "ninja" ? "/ninja" : computeLandingHref(allowedWorkspacesForRole(acc.roleId)) };
  }, [team, allowedWorkspacesForRole, refreshTeamFromDb, loadAccessFromDb]);

  const logout = useCallback(() => {
    // A new sign-in on this device must register a fresh session handle.
    try { if (typeof window !== "undefined") localStorage.removeItem("repairox-session-token"); } catch { /* ignore */ }
    if (isSupabaseConfigured && supabase) supabase.auth.signOut({ scope: "local" });
    setCurrentUserEmail(null);
    setPreviewRoleId(null);
  }, []);

  const landingForRole = useCallback(
    (roleId: string) => (roleId === "ninja" ? "/ninja" : computeLandingHref(allowedWorkspacesForRole(roleId))),
    [allowedWorkspacesForRole]
  );

  const enterPreview = useCallback((roleId: string) => setPreviewRoleId(roleId), []);
  const exitPreview = useCallback(() => setPreviewRoleId(null), []);

  /* ── Feature Visibility ── */
  const setFeatureVisibility = useCallback((roleId: string, featureId: string, mode: VisibilityMode) => {
    setFeatureVisibilityState((prev) => {
      const roleMap = { ...(prev[roleId] ?? {}) };
      if (mode === "visible") {
        delete roleMap[featureId]; // Only store overrides; "visible" is the default
      } else {
        roleMap[featureId] = mode;
      }
      const next = { ...prev, [roleId]: roleMap };
      // Clean up empty role maps
      if (Object.keys(next[roleId]).length === 0) delete next[roleId];
      return next;
    });
    if (isSupabaseConfigured) {
      if (mode === "visible") {
        apiFetch("/api/feature-visibility", { method: "DELETE", body: JSON.stringify({ roleId, featureId }) });
      } else {
        apiFetch("/api/feature-visibility", { method: "PUT", body: JSON.stringify({ roleId, featureId, mode }) });
      }
    }
  }, [apiFetch]);

  const setFeatureVisibilityBulk = useCallback((roleId: string, updates: Record<string, VisibilityMode>) => {
    setFeatureVisibilityState((prev) => {
      const roleMap = { ...(prev[roleId] ?? {}) };
      for (const [featureId, mode] of Object.entries(updates)) {
        if (mode === "visible") {
          delete roleMap[featureId];
        } else {
          roleMap[featureId] = mode;
        }
      }
      const next = { ...prev, [roleId]: roleMap };
      if (Object.keys(next[roleId]).length === 0) delete next[roleId];
      return next;
    });
    if (isSupabaseConfigured) {
      apiFetch("/api/feature-visibility", { method: "PUT", body: JSON.stringify({ roleId, bulk: updates }) });
    }
  }, [apiFetch]);

  /** Resolve visibility for the ACTIVE role (respects preview mode). */
  const getVisibility = useCallback(
    (featureId: string): VisibilityMode => personPageMode(myAccess, featureId, resolveVisibility(featureVisibility, activeRoleId, featureId)),
    [featureVisibility, activeRoleId, myAccess]
  );

  /** Resolve visibility by href for the ACTIVE role (respects preview mode). */
  const getVisibilityByHref = useCallback(
    (href: string): VisibilityMode => personPageMode(myAccess, FEATURE_BY_HREF[href]?.id, resolveVisibilityByHref(featureVisibility, activeRoleId, href)),
    [featureVisibility, activeRoleId, myAccess]
  );

  /* ── Demo Mode controls ── */
  const toggleDemoRole = useCallback((roleId: string, enabled: boolean) => {
    if (enabled) {
      addDemoRole(roleId);
    } else {
      removeDemoRole(roleId);
    }
    setDemoRoleIdsState(getDemoRoleIds());
  }, []);

  const resetDemo = useCallback(() => {
    resetDemoData();
    if (typeof window !== "undefined") window.location.reload();
  }, []);

  const role = useMemo(
    () => getRoleById(activeRoleId) ?? allRoles[allRoles.length - 1],
    [getRoleById, activeRoleId, allRoles]
  );

  const can = useCallback(
    (key: PermissionKey) => personCan(myAccess, key, (k) => checkGrantedPermission(grants, activeRoleId, k)),
    [grants, activeRoleId, myAccess]
  );

  /** Store-SCOPE capability (does not honour full_access — see
   *  checkStoreCapability). Use this for multi-store / cross-store gates so
   *  "all actions" never implies "all stores". */
  const canStore = useCallback(
    (key: PermissionKey) => personCan(myAccess, key, (k) => checkStoreCapability(grants, activeRoleId, k)),
    [grants, activeRoleId, myAccess]
  );
  const allowedWorkspaces = useMemo(() => {
    const base = allowedWorkspacesForRole(activeRoleId);
    if (!myAccess) return base;
    const ids = personWorkspaces(myAccess, base.map((w) => w.id));
    return WORKSPACES.filter((w) => ids.includes(w.id));
  }, [allowedWorkspacesForRole, activeRoleId, myAccess]);
  const loadPersonAccess = useCallback(async (staffId: string) => {
    if (!isSupabaseConfigured) return { ok: true, overrides: [] as AccessOverride[] };
    const r = await apiFetch(`/api/staff-access/${staffId}`);
    return r.ok ? { ok: true, overrides: (r.json?.overrides ?? []) as AccessOverride[] } : { ok: false, overrides: [], error: r.json?.error ?? "Could not load." };
  }, [apiFetch]);
  const savePersonAccess = useCallback(async (staffId: string, overrides: AccessOverride[]) => {
    if (!isSupabaseConfigured) return { ok: false, error: "Per-person access needs the database." };
    const r = await apiFetch(`/api/staff-access/${staffId}`, { method: "PUT", body: JSON.stringify({ overrides }) });
    if (r.ok && staffId === myStaffId) setMyOverrides(overrides);
    return r.ok ? { ok: true } : { ok: false, error: r.json?.error ?? "Could not save." };
  }, [apiFetch, myStaffId]);

  const value = useMemo<PermissionsContextValue>(
    () => {
      // In demo mode, expose demo team instead of real staff
      const exposedTeam = isDemoMode ? DEMO_TEAM : team;
      return {
        grants, saveGrants, allRoles, getRoleById, isCustomRole, canDeleteRole, addRole, deleteRole, updateRoleWorkspaces, updateRoleMeta,
        team: exposedTeam, membersInRole: isDemoMode ? ((roleId: string) => DEMO_TEAM.filter((m) => m.roleId === roleId)) : membersInRole, getStaffById, setMemberRole, setMemberStore, deleteMember,
        addStaff, updateStaff, updateProfile, apiFetch, refreshTeam: refreshTeamFromDb, resetPassword, setStaffStatus, toggleLogin,
        authReady: hydrated, currentUser, login, logout, landingForRole,
        adminRoleId, activeRoleId, role, can, canStore, allowedWorkspaces,
        isPreviewing: previewRoleId !== null, previewRoleId, enterPreview, exitPreview,
        featureVisibility, setFeatureVisibility, setFeatureVisibilityBulk, getVisibility, getVisibilityByHref,
        myAccess, loadPersonAccess, savePersonAccess,
        isDemoMode, demoRoleIds, toggleDemoRole, resetDemo, demoResetCounter,
      };
    },
    [
      grants, saveGrants, allRoles, getRoleById, isCustomRole, canDeleteRole, addRole, deleteRole, updateRoleWorkspaces, updateRoleMeta,
      team, membersInRole, getStaffById, setMemberRole, setMemberStore, deleteMember,
      addStaff, updateStaff, updateProfile, apiFetch, refreshTeamFromDb, resetPassword, setStaffStatus, toggleLogin,
      hydrated, currentUser, login, logout, landingForRole,
      adminRoleId, activeRoleId, role, can, canStore, allowedWorkspaces, previewRoleId, enterPreview, exitPreview,
      featureVisibility, setFeatureVisibility, setFeatureVisibilityBulk, getVisibility, getVisibilityByHref,
      myAccess, loadPersonAccess, savePersonAccess,
      isDemoMode, demoRoleIds, toggleDemoRole, resetDemo, demoResetCounter,
    ]
  );

  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>;
}

export function usePermissions(): PermissionsContextValue {
  const ctx = useContext(PermissionsContext);
  if (!ctx) throw new Error("usePermissions() must be used within a <PermissionsProvider>");
  return ctx;
}
