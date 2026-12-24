import { NextResponse } from "next/server";
import { requirePermission, keysBeyondAuthority, callerCanDelegateAll } from "@/lib/api-auth";
import { hasCompanyKeys, withOrg } from "@/lib/tenancy-server";
import { ROLES } from "@/lib/permissions";

/* Owner-level roles: nobody below an owner may move people onto them. */
const ORG_ADMIN_ROLES = new Set(["master_shop_owner", "platform_owner", "developer_admin"]);
/* Platform-only keys a client company's role can never carry. */
const PLATFORM_ONLY_KEYS = new Set(["*", "platform_admin"]);
/* Built-in role ids that may be written as is_custom:false rows. */
const BUILTIN_ROLE_IDS = new Set(ROLES.map((r) => r.id));

async function companyIsInternal(admin: import("@supabase/supabase-js").SupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await admin.from("organizations").select("is_internal").eq("id", orgId).maybeSingle();
  // Before the billing columns existed every install was the single original company.
  if (error) return true;
  return !!data?.is_internal;
}

/* Built-in roles a company can never delete (its owner role). */
const UNDELETABLE_ROLES = new Set(["platform_owner", "master_shop_owner"]);

export const dynamic = "force-dynamic";

/* PATCH /api/roles/[id] — replace a role's permission grants (or workspaces).
   Gated on `manage_roles` and protected against privilege escalation: the
   editor can only grant keys within their own delegation authority. Every
   permission change is recorded in the audit log (who / role / old / new). */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const guard = await requirePermission(req, "manage_roles");
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user, roleId: callerRoleId, permissions: callerPerms, orgId } = guard;
  // Every read/write below is limited to the caller's own company.
  const perCompany = await hasCompanyKeys(admin);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const own = (q: any) => (perCompany ? q.eq("organization_id", orgId) : q);

  const body = await req.json();
  const { permissions, workspaces, label, summary } = body ?? {};

  // ── Metadata update (rename the role / edit its description) ──────────────
  // Renaming a role NEVER changes its permission grants or who is assigned to
  // it — the role id (the stable key every staff row / grant references) is
  // immutable; only the human-facing label/summary change. Platform Owner's
  // identity is protected so the always-full-access owner can't be disguised.
  //
  // This branch fires whenever a label/summary is present and we're NOT
  // changing permissions. It UPSERTS: a built-in role that was seeded before
  // this feature (or any row that doesn't exist yet) is inserted with its
  // base fields so the rename always lands — never a silent zero-row update.
  if (permissions === undefined && (label !== undefined || summary !== undefined)) {
    if (params.id === "platform_owner") {
      return NextResponse.json({ ok: false, error: "Platform Owner can't be renamed." }, { status: 400 });
    }

    const meta: Record<string, unknown> = {};
    if (label !== undefined) {
      const trimmed = String(label).trim();
      if (!trimmed) return NextResponse.json({ ok: false, error: "Role name can't be empty." }, { status: 400 });
      meta.label = trimmed;
    }
    if (summary !== undefined) meta.summary = String(summary).trim() || null;
    if (Array.isArray(workspaces)) meta.workspaces = workspaces;

    // Does the row already exist?
    const { data: existing } = await own(admin
      .from("roles").select("id").eq("id", params.id)).maybeSingle();

    if (existing) {
      const { error } = await own(admin.from("roles").update(meta).eq("id", params.id));
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    } else {
      // Only a real built-in role may be created this way (custom roles go
      // through POST /api/roles), and platform roles only in RepairOX's own company.
      if (!BUILTIN_ROLE_IDS.has(params.id)) {
        return NextResponse.json({ ok: false, error: "Role not found." }, { status: 404 });
      }
      if ((params.id === "platform_owner" || params.id === "developer_admin") && !(await companyIsInternal(admin, orgId))) {
        return NextResponse.json({ ok: false, error: "Role not found." }, { status: 404 });
      }
      // Insert the role row (built-in override that was never persisted). Mark
      // it is_custom:false so it keeps its built-in identity — only its
      // label/summary/workspaces override the hardcoded defaults.
      const { error } = await admin.from("roles").insert(withOrg({
        id: params.id,
        label: (meta.label as string) ?? params.id,
        summary: (meta.summary as string | null) ?? null,
        workspaces: Array.isArray(workspaces) ? workspaces : [],
        is_custom: false,
      }, orgId, perCompany));
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  // Workspaces-only update (no permission grant change).
  if (permissions === undefined && Array.isArray(workspaces)) {
    const { error } = await own(admin.from("roles").update({ workspaces }).eq("id", params.id));
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  // De-duplicate (the table's primary key is role_id + permission_key, so a duplicate would fail the insert).
  const keys: string[] = permissions === "all" ? ["*"] : Array.isArray(permissions) ? [...new Set(permissions.filter((k: unknown): k is string => typeof k === "string" && k.length > 0))] : [];

  // ── No privilege escalation: reject any key the editor can't delegate. We
  //    only validate keys being ADDED beyond the caller's authority; removing
  //    permissions is always allowed. ──
  const beyond = keysBeyondAuthority(keys, callerRoleId, callerPerms);
  if (beyond.length > 0) {
    return NextResponse.json(
      { ok: false, reason: "escalation", error: `You can't grant permissions you don't have: ${beyond.join(", ")}.`, keys: beyond },
      { status: 403 }
    );
  }
  // Platform-wide keys belong to RepairOX's own company only.
  if (keys.some((k) => PLATFORM_ONLY_KEYS.has(k)) && !(await companyIsInternal(admin, orgId))) {
    return NextResponse.json({ ok: false, reason: "escalation", error: "That permission is reserved for the RepairOX platform." }, { status: 403 });
  }
  // Snapshot the previous grants for the audit trail.
  const { data: beforeRows } = await own(admin
    .from("role_permissions")
    .select("permission_key")
    .eq("role_id", params.id));
  const before = ((beforeRows ?? []) as { permission_key: string }[]).map((r) => r.permission_key).sort();

  const { error: delErr } = await own(admin.from("role_permissions").delete().eq("role_id", params.id));
  if (delErr) return NextResponse.json({ ok: false, error: delErr.message }, { status: 400 });
  if (keys.length > 0) {
    const { error } = await admin
      .from("role_permissions")
      .insert(keys.map((k) => withOrg({ role_id: params.id, permission_key: k }, orgId, perCompany)));
    if (error) {
      // Never leave the role with no permissions: put the previous grants back.
      if (before.length) await admin.from("role_permissions").insert(before.map((k) => withOrg({ role_id: params.id, permission_key: k }, orgId, perCompany)));
      return NextResponse.json({ ok: false, error: `Could not save permissions: ${error.message}` }, { status: 400 });
    }
  }
  // Confirm what actually landed so the client never shows "Saved" for a partial write.
  const { count } = await own(admin.from("role_permissions").select("permission_key", { count: "exact", head: true }).eq("role_id", params.id));
  if ((count ?? 0) !== keys.length) {
    return NextResponse.json({ ok: false, error: `Saved ${count ?? 0} of ${keys.length} permissions. Please try again.` }, { status: 500 });
  }

  // ── Audit log: record the change so administrators can see who altered a
  //    role's permissions and how. Best-effort — never fail the save on it. ──
  await writePermissionAudit(admin, {
    orgId,
    authUserId: user.id,
    roleId: params.id,
    before,
    after: [...keys].sort(),
  });

  return NextResponse.json({ ok: true });
}

/* DELETE /api/roles/[id]?reassignTo=roleId — delete a role, moving any staff
   currently on it to `reassignTo` first. Gated on the granular `roles_delete`
   capability (coarse `manage_roles` is the backward-compatible fallback; owners
   hold it via full_access). Platform Owner is protected. */
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const guard = await requirePermission(req, ["roles_delete", "manage_roles"]);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, orgId, roleId: callerRoleId, permissions: callerPerms } = guard;
  const perCompany = await hasCompanyKeys(admin);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const own = (q: any) => (perCompany ? q.eq("organization_id", orgId) : q);

  if (UNDELETABLE_ROLES.has(params.id)) {
    return NextResponse.json({ ok: false, error: "The owner role can't be deleted." }, { status: 400 });
  }

  const { searchParams } = new URL(req.url);
  const reassignTo = searchParams.get("reassignTo");

  const { data: assigned } = await admin.from("staff").select("id").eq("role_id", params.id).eq("organization_id", orgId);
  if (assigned && assigned.length > 0) {
    if (!reassignTo) {
      return NextResponse.json({ ok: false, reason: "in_use", count: assigned.length }, { status: 409 });
    }
    // The target role must exist in this company, and the caller must be
    // allowed to give it: moving people is the same as assigning the role.
    const { data: target } = await own(admin.from("roles").select("id").eq("id", reassignTo)).maybeSingle();
    if (!target) return NextResponse.json({ ok: false, error: "The role to move people to was not found." }, { status: 400 });
    if (ORG_ADMIN_ROLES.has(reassignTo) && !ORG_ADMIN_ROLES.has(callerRoleId)) {
      return NextResponse.json({ ok: false, reason: "forbidden_role", error: "Only an owner can move people onto an owner role." }, { status: 403 });
    }
    if (!callerCanDelegateAll(callerRoleId, callerPerms)) {
      const { data: grantRows } = await own(admin.from("role_permissions").select("permission_key").eq("role_id", reassignTo));
      const beyondTarget = keysBeyondAuthority(((grantRows ?? []) as { permission_key: string }[]).map((r) => r.permission_key), callerRoleId, callerPerms);
      if (beyondTarget.length > 0) {
        return NextResponse.json({ ok: false, reason: "forbidden_role", error: "You can't move people onto a role with more access than yours." }, { status: 403 });
      }
    }
    const { error: moveErr } = await admin.from("staff").update({ role_id: reassignTo }).eq("role_id", params.id).eq("organization_id", orgId);
    if (moveErr) return NextResponse.json({ ok: false, error: moveErr.message }, { status: 400 });
  }

  const { error } = await own(admin.from("roles").delete().eq("id", params.id));
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/* ── Audit helper ─────────────────────────────────────────────────────────
   Writes a row to the existing audit_log table describing the permission
   change. Resolves the acting staff member + org for scoping. Any failure is
   swallowed so an audit hiccup never blocks a legitimate save. */
async function writePermissionAudit(
  admin: import("@supabase/supabase-js").SupabaseClient,
  args: { orgId: string; authUserId: string; roleId: string; before: string[]; after: string[] }
) {
  try {
    const { data: actor } = await admin
      .from("staff")
      .select("id, name, organization_id")
      .eq("auth_user_id", args.authUserId)
      .eq("organization_id", args.orgId)
      .maybeSingle();

    const added = args.after.filter((k) => !args.before.includes(k));
    const removed = args.before.filter((k) => !args.after.includes(k));
    if (added.length === 0 && removed.length === 0) return;

    await admin.from("audit_log").insert({
      organization_id: args.orgId,
      module: "roles_permissions",
      entity_type: "role",
      record_id: args.roleId,
      action_type: "update",
      action: "permissions_changed",
      severity: "info",
      description: `Permissions updated for role "${args.roleId}" by ${actor?.name ?? "an administrator"}.`,
      previous_value: { permissions: args.before },
      new_value: { permissions: args.after },
      changes: { added, removed },
    });
  } catch {
    /* audit is best-effort */
  }
}
