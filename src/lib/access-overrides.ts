/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Per-person access exceptions (pure logic, shared by the app and
   the Roles & Permissions editor). Mirrors DB auth_has_any() (0151):
     effective = role keys − denied + granted
     full_access = every action except the ones denied for this person
   Owners (master_shop_owner / platform_owner / developer_admin) are never restricted.
   ────────────────────────────────────────────────────────────────────────── */
import type { PermissionKey, WorkspaceId } from "@/lib/permissions";
import type { VisibilityMode } from "@/lib/feature-visibility";

export type OverrideKind = "permission" | "page" | "area";
export type OverrideEffect = "grant" | "deny" | "hidden" | "visible";
export interface AccessOverride { kind: OverrideKind; key: string; effect: OverrideEffect }

export const OWNER_ROLE_IDS = new Set(["master_shop_owner", "platform_owner", "developer_admin"]);

export interface PersonAccess {
  grant: Set<string>;
  deny: Set<string>;
  pages: Map<string, "hidden" | "visible">;
  areaGrant: Set<string>;
  areaDeny: Set<string>;
}

export function indexOverrides(list: AccessOverride[] | null | undefined): PersonAccess {
  const pa: PersonAccess = { grant: new Set(), deny: new Set(), pages: new Map(), areaGrant: new Set(), areaDeny: new Set() };
  for (const o of list ?? []) {
    if (o.kind === "permission") (o.effect === "grant" ? pa.grant : o.effect === "deny" ? pa.deny : null)?.add(o.key);
    else if (o.kind === "area") (o.effect === "grant" ? pa.areaGrant : o.effect === "deny" ? pa.areaDeny : null)?.add(o.key);
    else if (o.kind === "page" && (o.effect === "hidden" || o.effect === "visible")) pa.pages.set(o.key, o.effect);
  }
  return pa;
}

export function isEmptyAccess(pa: PersonAccess): boolean {
  return !pa.grant.size && !pa.deny.size && !pa.pages.size && !pa.areaGrant.size && !pa.areaDeny.size;
}

/** Effective permission check for a person. `roleHas` = the plain role check (incl. full_access). */
export function personCan(pa: PersonAccess | null, key: PermissionKey, roleHas: (k: PermissionKey) => boolean): boolean {
  if (!pa) return roleHas(key);
  if (pa.deny.has(key)) return false;
  if (pa.grant.has(key)) return true;
  return roleHas(key);
}

export function personWorkspaces(pa: PersonAccess | null, roleWs: WorkspaceId[]): WorkspaceId[] {
  if (!pa) return roleWs;
  const out = new Set<WorkspaceId>(roleWs.filter((w) => !pa.areaDeny.has(w)));
  pa.areaGrant.forEach((w) => out.add(w as WorkspaceId));
  return [...out];
}

export function personPageMode(pa: PersonAccess | null, featureId: string | undefined, roleMode: VisibilityMode): VisibilityMode {
  if (!pa || !featureId) return roleMode;
  const o = pa.pages.get(featureId);
  return o ?? roleMode;
}

/** Diff a desired person state against their role → the minimal exception list. */
export function diffToOverrides(args: {
  roleKeys: Set<string>; roleHasAll: boolean; wantKeys: Set<string>; consideredKeys: string[];
  roleWs: string[]; wantWs: string[]; allWs: string[];
  rolePageHidden: (featureId: string) => boolean; wantPageHidden: Map<string, boolean>;
}): AccessOverride[] {
  const out: AccessOverride[] = [];
  for (const k of args.consideredKeys) {
    const roleHas = args.roleHasAll || args.roleKeys.has(k);
    const want = args.wantKeys.has(k);
    if (want && !roleHas) out.push({ kind: "permission", key: k, effect: "grant" });
    if (!want && roleHas) out.push({ kind: "permission", key: k, effect: "deny" });
  }
  for (const w of args.allWs) {
    const r = args.roleWs.includes(w), want = args.wantWs.includes(w);
    if (want && !r) out.push({ kind: "area", key: w, effect: "grant" });
    if (!want && r) out.push({ kind: "area", key: w, effect: "deny" });
  }
  args.wantPageHidden.forEach((hidden, fid) => {
    const roleHidden = args.rolePageHidden(fid);
    if (hidden !== roleHidden) out.push({ kind: "page", key: fid, effect: hidden ? "hidden" : "visible" });
  });
  return out;
}
