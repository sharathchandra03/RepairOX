import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requirePermission, keysBeyondAuthority, callerCanDelegateAll } from "@/lib/api-auth";
import { rowToStaff } from "@/lib/staff-map";
import { normalizeEmail } from "@/lib/auth";
import { orgIdForAuthUser, resolveBranchId, HQ_BRANCH } from "@/lib/tenant";
import { authUserIdByEmail, escapeLike, hasCompanyKeys } from "@/lib/tenancy-server";
import { checkPlanLimit, planLimitFromDbError } from "@/lib/billing";
import { hrColumnsFromBody } from "@/lib/hr-fields";

export const dynamic = "force-dynamic";

/* Roles that carry organization-wide administration and therefore MUST NOT be
   assignable by anyone other than a true org/platform administrator. This is
   the backend guard against privilege escalation: a Store Manager assigning
   users to their store can never mint another Owner / org-admin, no matter what
   roleId the browser sends (the client dropdown hides these, but we never trust
   the client). */
const ORG_ADMIN_ROLES = new Set([
  "master_shop_owner",
  "platform_owner",
  "developer_admin",
]);

/* The roles that may GRANT an org-admin role. Only a true org/platform admin
   may create another org-admin-level user. A branch-scoped Store Manager
   (shop_owner_branch_manager) is intentionally excluded. */
const CAN_GRANT_ORG_ADMIN = new Set([
  "master_shop_owner",
  "platform_owner",
  "developer_admin",
]);

/* POST /api/staff — create a staff member and (optionally) their login account.
   Gated on the ADD USER capability (`add_user`, with coarse `create_users` /
   `manage_users` fallbacks) — NOT a hardcoded admin-role check. This lets an
   administrator delegate user creation WITHOUT granting Manage Roles &
   Permissions. Uses the service-role key to create the auth user. */
/* GET /api/staff — the org's team ("Users & Assignment"), loaded with the
   SERVICE ROLE so a just-created member always appears. The browser RLS query
   (staff_read) only returns rows whose organization_id equals the viewer's own
   auth_org_id(); when a bootstrap/org-mismatch leaves a new row in a different
   org, that row is invisible in the client list even though it exists. Loading
   the list server-side, scoped explicitly to the caller's organization, makes
   the newly-created user show up reliably. Gated on user-view authority. */
export async function GET(req: Request) {
  const guard = await requirePermission(req, [
    "view_users", "manage_users", "edit_users", "add_user", "manage_roles", "assign_roles",
  ]);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user } = guard;

  const orgId = await orgIdForAuthUser(admin, user.id);
  if (!orgId) return NextResponse.json({ ok: true, members: [] });

  const { data, error } = await admin
    .from("staff")
    .select("*")
    .eq("organization_id", orgId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

  return NextResponse.json({ ok: true, members: (data ?? []).map((r) => rowToStaff(r)) });
}

export async function POST(req: Request) {
  const guard = await requirePermission(req, ["add_user", "create_users", "manage_users"]);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user, roleId: callerRoleId, permissions: callerPerms, orgId: callerOrg } = guard;
  // Roles are per company (0158): validate against the creator's own company.
  const perCompany = await hasCompanyKeys(admin);

  const body = await req.json();
  const {
    name, phone, email: rawEmail, hasLogin, password,
    roleId, branch, storeId, salaryType, salaryAmount, department, designation, createdBy,
    additionalStoreIds,
  } = body ?? {};

  const email = rawEmail ? normalizeEmail(rawEmail) : "";

  if (!name?.trim()) return NextResponse.json({ ok: false, reason: "missing_name" }, { status: 400 });
  if (hasLogin && !email) return NextResponse.json({ ok: false, reason: "missing_email" }, { status: 400 });
  if (hasLogin && !password) return NextResponse.json({ ok: false, reason: "missing_password" }, { status: 400 });
  if (!roleId || typeof roleId !== "string") return NextResponse.json({ ok: false, reason: "missing_role" }, { status: 400 });
  const hr = hrColumnsFromBody(body ?? {});
  if (!hr.ok) return NextResponse.json({ ok: false, reason: "invalid_hr", error: hr.error }, { status: 400 });

  // ── Role integrity: the assigned role MUST be a real role from the single
  //    source of truth (the roles table / Settings → Roles & Permissions). We
  //    never invent or hardcode permissions here. ──
  let roleQuery = admin.from("roles").select("id").eq("id", roleId);
  if (perCompany) roleQuery = roleQuery.eq("organization_id", callerOrg);
  const { data: roleRow } = await roleQuery.maybeSingle();
  if (!roleRow) return NextResponse.json({ ok: false, reason: "invalid_role" }, { status: 400 });

  // ── Privilege-escalation guard #1: only a true org/platform admin may assign
  //    an org-wide administration role. A Store Manager cannot mint an Owner,
  //    even by tampering with the request. ──
  if (ORG_ADMIN_ROLES.has(roleId) && !CAN_GRANT_ORG_ADMIN.has(callerRoleId)) {
    return NextResponse.json({ ok: false, reason: "forbidden_role" }, { status: 403 });
  }

  // ── Privilege-escalation guard #2 (capability-level): a creator without full
  //    delegation authority may only assign a role whose permission set is a
  //    subset of what they can themselves delegate. This prevents an Add-User
  //    delegate (e.g. Sales Manager with `add_user` but not `manage_roles`)
  //    from assigning a role that carries administrative capabilities they
  //    don't hold. Owners / full_access bypass this (they can delegate all). ──
  if (!callerCanDelegateAll(callerRoleId, callerPerms)) {
    let grantQuery = admin
      .from("role_permissions")
      .select("permission_key")
      .eq("role_id", roleId);
    if (perCompany) grantQuery = grantQuery.eq("organization_id", callerOrg);
    const { data: roleGrantRows } = await grantQuery;
    const roleKeys = (roleGrantRows ?? []).map((r) => r.permission_key as string);
    const beyond = keysBeyondAuthority(roleKeys, callerRoleId, callerPerms);
    if (beyond.length > 0) {
      return NextResponse.json(
        { ok: false, reason: "forbidden_role", error: "You can't assign a role with permissions beyond your own authority." },
        { status: 403 }
      );
    }
  }

  // Duplicate email check (whenever an email is supplied).
  if (email) {
    const { data: existing } = await admin.from("staff").select("id").ilike("email", escapeLike(email)).limit(1).maybeSingle();
    if (existing) return NextResponse.json({ ok: false, reason: "duplicate_email" }, { status: 409 });
  }

  // ── Plan limit: the free plan caps active users. Checked BEFORE any login is
  //    created so a blocked request leaves nothing behind. (DB trigger 0154 is
  //    the final guard.) ──
  {
    const limit = await checkPlanLimit(admin, callerOrg, "users");
    if (!limit.ok) return NextResponse.json(limit.body, { status: limit.status });
  }
  // Create the auth user if login is requested.
  //
  // IMPORTANT — orphaned-auth-user recovery: user creation is a non-atomic
  // two-step (create the Supabase Auth user, then insert the staff row). A
  // prior attempt that created the auth user but never committed the staff row
  // (a dropped response, a retried request, or a failure before rollback) leaves
  // an ORPHANED auth user. Without recovery, the next attempt hits "email
  // already registered" and the whole flow is wedged — exactly the reported
  // "it failed, and now it says the user already exists" bug. So when
  // createUser reports the email is taken, we look up that auth user: if it has
  // NO staff row, it's an orphan we safely reuse (and `createdAuthUser` stays
  // false so we don't delete a pre-existing login on a later rollback). If it
  // DOES already back a staff row, it's a genuine duplicate.
  let authUserId: string | null = null;
  let createdAuthUser = false; // did WE create it this request? (controls rollback)
  if (hasLogin) {
    const { data: created, error: authErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      // Carry the name the creator entered onto the auth user so it's present
      // from the very first login (not only after a manual profile edit).
      user_metadata: { name: name.trim() },
      // Marks which company is creating this login, so only that company may
      // recover it if the staff insert fails (orphan recovery below).
      app_metadata: { pending_staff_org: callerOrg },
    });
    if (authErr || !created.user) {
      const msg = authErr?.message ?? "";
      if (/registered|exists/i.test(msg)) {
        // Recover an orphaned auth user (created by a failed/retried attempt).
        const orphan = await findOrphanAuthUser(admin, email, callerOrg);
        if (orphan) {
          authUserId = orphan;
          createdAuthUser = false;
          // Reset the password + name to what the creator just entered so the
          // recovered login matches this request.
          await admin.auth.admin.updateUserById(orphan, {
            password, email_confirm: true, user_metadata: { name: name.trim() },
          }).catch(() => {});
        } else {
          // A real, in-use login already exists for this email.
          return NextResponse.json({ ok: false, reason: "duplicate_email" }, { status: 409 });
        }
      } else {
        return NextResponse.json({ ok: false, error: msg || "Could not create login." }, { status: 400 });
      }
    } else {
      authUserId = created.user.id;
      createdAuthUser = true;
    }
  }

  // Scope the new staff member to the creator's own company. (A creator always
  // has one: requirePermission refuses callers without a company.)
  const orgId: string = callerOrg;
  // Resolve the store (branch) this user belongs to. Prefer an explicit
  // storeId (a real branches.id — the robust binding used for store logins);
  // otherwise fall back to resolving the branch name label.
  let branchId: string | null;
  let branchName: string | null = branch ?? null;
  if (storeId) {
    const { data: br } = await admin
      .from("branches")
      .select("id, name, organization_id")
      .eq("id", storeId)
      .maybeSingle();
    // Only accept a store that belongs to the creator's organization.
    if (br && br.organization_id === orgId) {
      branchId = br.id as string;
      branchName = (br.name as string) ?? branchName;
    } else {
      branchId = await resolveBranchId(admin, orgId, branch ?? HQ_BRANCH);
    }
  } else {
    branchId = await resolveBranchId(admin, orgId, branch ?? HQ_BRANCH);
  }

  // ── Store-scope guard: a creator WITHOUT multi-store authority may only
  //    place the new user in a store they can themselves access (their own
  //    branch + active user_stores grants). This mirrors the DB's store
  //    isolation (auth_store_ids) so an Add-User delegate can't assign staff to
  //    a store they aren't authorized for by tampering with storeId/branch.
  //    Owners / full_access / multi_store_access bypass (they see all stores). ──
  if (branchId && !callerCanDelegateAll(callerRoleId, callerPerms) && !callerPerms.has("multi_store_access")) {
    const authorized = await creatorAuthorizedBranchIds(admin, user.id, orgId);
    if (authorized.size > 0 && !authorized.has(branchId)) {
      if (authUserId && createdAuthUser) await admin.auth.admin.deleteUser(authUserId).catch(() => {});
      return NextResponse.json(
        { ok: false, reason: "forbidden_store", error: "You can only add users to a store you're authorized to manage." },
        { status: 403 }
      );
    }
  }

  const { data: inserted, error: insErr } = await admin
    .from("staff")
    .insert({
      auth_user_id: authUserId,
      organization_id: orgId,
      branch_id: branchId,
      name: name.trim(),
      phone: phone?.trim() || null,
      email: email || null,
      role_id: roleId,
      branch: branchName,
      status: "active",
      login_enabled: Boolean(hasLogin),
      // Credential lifecycle: stamp when a login (password) was first set. We
      // never store the password — only when it was set. If the creator marks
      // it temporary, force a change at first login.
      last_password_changed_at: hasLogin ? new Date().toISOString() : null,
      password_reset_required: hasLogin && body?.temporary === true ? true : false,
      salary_type: salaryType ?? "monthly",
      salary_amount: Number(salaryAmount ?? 0),
      department: department ?? null,
      designation: designation ?? null,
      joining_date: new Date().toISOString().slice(0, 10),
      // Owners are not clocked unless asked; everyone else is included in attendance by default.
      track_attendance: !ORG_ADMIN_ROLES.has(roleId),
      ...hr.cols,
      created_by: createdBy ?? user.email ?? "System",
    })
    .select("*")
    .single();

  if (insErr || !inserted) {
    // Roll back the auth user so we don't leave an orphaned login — but only if
    // WE created it this request (never delete a pre-existing/recovered login).
    if (authUserId && createdAuthUser) await admin.auth.admin.deleteUser(authUserId).catch(() => {});
    const planErr = planLimitFromDbError(insErr?.message);
    if (planErr) return NextResponse.json(planErr, { status: 402 });
    if (/staff_employee_code_uq/i.test(insErr?.message ?? "")) {
      return NextResponse.json({ ok: false, reason: "duplicate_code", error: "That employee code is already used." }, { status: 409 });
    }
    if (/duplicate|unique/i.test(insErr?.message ?? "")) {
      return NextResponse.json({ ok: false, reason: "duplicate_email" }, { status: 409 });
    }
    return NextResponse.json({ ok: false, error: insErr?.message ?? "Insert failed." }, { status: 400 });
  }

  // Robust store binding: write an explicit user_stores grant so the user's
  // access is anchored to the store's branch_id (not just the fragile branch
  // name text match). This is the source of truth for "which stores can this
  // user enter". Best-effort: the table is optional (multi-store migration),
  // and the staff.branch/branch_id already scope the user, so we don't fail
  // the whole request if this insert can't run.
  if (branchId) {
    await admin
      .from("user_stores")
      .upsert(
        {
          organization_id: orgId,
          staff_id: inserted.id,
          branch_id: branchId,
          // Persist the assigned role on the grant too, so the user↔store↔role
          // relationship is fully relational (roleId, not text). This is the
          // per-store role for this user's access to this store.
          role_id: roleId,
          is_default: true,
          status: "active",
          created_by: (await orgStaffId(admin, user.id)) ?? null,
        },
        { onConflict: "staff_id,branch_id" }
      )
      .then(() => {}, () => {}); // ignore if user_stores isn't present

    // If this user's HOME store has no primary manager yet, make them its
    // primary manager so the store's "Manager & Access" isn't stuck on "No
    // primary manager assigned" while the user clearly has home access. Only
    // fills an EMPTY pointer — never overwrites an existing manager. Best-effort
    // (the manager_staff_id column is optional pre-0044).
    await admin
      .from("branches")
      .update({ manager_staff_id: inserted.id })
      .eq("id", branchId)
      .eq("organization_id", orgId)
      .is("manager_staff_id", null)
      .then(() => {}, () => {});
  }

  // ── Additional store access (multi-store) ──────────────────────────────────
  // Grant the user access to extra stores beyond their home branch. Each becomes
  // a non-default active user_stores row (same role as the home grant). These
  // are what let a user work leads / records across several stores. Validated:
  //   • only real stores in the creator's organization, and
  //   • a creator WITHOUT multi-store authority may only grant stores THEY can
  //     themselves access (same guard as the home store).
  if (Array.isArray(additionalStoreIds) && additionalStoreIds.length > 0 && branchId) {
    const requested = Array.from(new Set(
      additionalStoreIds.filter((x: unknown): x is string => typeof x === "string" && !!x && x !== branchId),
    ));
    if (requested.length > 0) {
      // Keep only real stores in this org.
      const { data: validBranches } = await admin
        .from("branches").select("id, organization_id").in("id", requested);
      let allowed = (validBranches ?? [])
        .filter((b) => b.organization_id === orgId)
        .map((b) => b.id as string);

      // Store-scope guard for a non-multi-store creator.
      if (!callerCanDelegateAll(callerRoleId, callerPerms) && !callerPerms.has("multi_store_access")) {
        const authorized = await creatorAuthorizedBranchIds(admin, user.id, orgId);
        if (authorized.size > 0) allowed = allowed.filter((id) => authorized.has(id));
      }

      if (allowed.length > 0) {
        const createdById = (await orgStaffId(admin, user.id)) ?? null;
        await admin
          .from("user_stores")
          .upsert(
            allowed.map((bid) => ({
              organization_id: orgId,
              staff_id: inserted.id,
              branch_id: bid,
              role_id: roleId,
              is_default: false,
              status: "active",
              created_by: createdById,
            })),
            { onConflict: "staff_id,branch_id" },
          )
          .then(() => {}, () => {}); // best-effort — table optional
      }
    }
  }

  // ── Activity log: write an EXPLICIT, correct audit entry for the creation ──
  //    The generic DB audit trigger (fn_audit) can't name either party here:
  //    this insert runs under the service role, so inside the trigger
  //    auth.uid() is null → the actor falls back to "System", and the trigger
  //    only records the new staff's UUID, never their name. So the feed would
  //    read "Employee insert (<uuid>)" by System — the exact bug reported.
  //    We know BOTH names server-side (the creator from their JWT, the new
  //    user from the name the owner just entered), so we stamp the audit row
  //    ourselves: actor = creator's real name, description = "<creator>
  //    created <new user>". This is correct the moment the user is created —
  //    no manual profile edit required.
  const creator = await creatorDisplay(admin, user.id, user.email ?? null);
  await admin
    .from("audit_log")
    .insert({
      organization_id: orgId,
      branch_id: branchId,
      module: "Employee",
      entity_type: "staff",
      record_id: inserted.id,
      action_type: "INSERT",
      action: "User Created",
      severity: "success",
      description: `${creator.name} created ${name.trim()}`,
      performed_by: creator.staffId,
      actor: creator.name,
      role: creator.roleLabel,
      branch: branchName,
      meta: { user: name.trim(), ...(email ? { email } : {}) },
    })
    .then(() => {}, () => {}); // best-effort — never fail creation on logging

  return NextResponse.json({ ok: true, member: rowToStaff(inserted) });
}

/** Find an ORPHANED Supabase Auth user for `email` — one that exists in Auth
 *  but has NO staff row pointing at it. Such a user is left behind by a failed
 *  or retried creation attempt and is safe to reuse. Returns the auth user id
 *  when it's a reusable orphan, or null when the email backs a real staff row
 *  (a genuine duplicate) or no auth user exists. */
async function findOrphanAuthUser(admin: SupabaseClient, email: string, orgId: string): Promise<string | null> {
  const authId = await authUserIdByEmail(admin, email);
  if (!authId) return null;
  // Is it already backing a staff row? Then it's a real duplicate, not an orphan.
  const { data: staffRow } = await admin
    .from("staff").select("id").eq("auth_user_id", authId).maybeSingle();
  if (staffRow) return null;
  // Logins are shared by every company on RepairOX. Only reuse a login that
  // THIS company started creating (a former employee of another company, or a
  // half-finished trial signup, must never be taken over by resetting its
  // password).
  const { data: u } = await admin.auth.admin.getUserById(authId);
  const pendingOrg = (u?.user?.app_metadata as Record<string, unknown> | undefined)?.pending_staff_org;
  return pendingOrg === orgId ? authId : null;
}

/** The staff.id for the signed-in auth user (creator), for created_by stamping. */
async function orgStaffId(admin: SupabaseClient, authUserId: string): Promise<string | null> {
  const { data } = await admin.from("staff").select("id").eq("auth_user_id", authUserId).maybeSingle();
  return (data?.id as string) ?? null;
}

/** Resolve the CREATOR's display identity for the activity log. The creation
 *  insert runs under the service role, so the DB audit trigger can't see who
 *  acted; we resolve the creator's real staff name (+ role label) here instead
 *  of letting it degrade to "System". Falls back to the auth email, then
 *  "System", so the log is always truthful. */
async function creatorDisplay(
  admin: SupabaseClient,
  authUserId: string,
  authEmail: string | null
): Promise<{ staffId: string | null; name: string; roleLabel: string | null }> {
  const { data: me } = await admin
    .from("staff")
    .select("id, name, role_id, organization_id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  let roleLabel: string | null = null;
  if (me?.role_id) {
    let q = admin.from("roles").select("label").eq("id", me.role_id);
    if (me.organization_id && (await hasCompanyKeys(admin))) q = q.eq("organization_id", me.organization_id);
    const { data: role } = await q.maybeSingle();
    roleLabel = (role?.label as string) ?? null;
  }
  return {
    staffId: (me?.id as string) ?? null,
    name: (me?.name as string)?.trim() || authEmail || "System",
    roleLabel,
  };
}

/** The set of branch ids the creator is authorized to place users in when they
 *  DON'T have multi-store authority: their own staff.branch_id plus any active
 *  user_stores grants. Mirrors the DB's auth_store_ids() for non-cross-branch
 *  users. Returns an empty set if the creator's own branch can't be resolved
 *  (in which case the caller skips the restriction to avoid a false lockout —
 *  DB RLS remains the backstop). */
async function creatorAuthorizedBranchIds(
  admin: SupabaseClient,
  authUserId: string,
  orgId: string
): Promise<Set<string>> {
  const out = new Set<string>();
  const { data: me } = await admin
    .from("staff")
    .select("id, branch_id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  if (me?.branch_id) out.add(me.branch_id as string);
  if (me?.id) {
    const { data: grants } = await admin
      .from("user_stores")
      .select("branch_id, status")
      .eq("staff_id", me.id)
      .eq("organization_id", orgId)
      .eq("status", "active");
    for (const g of grants ?? []) out.add(g.branch_id as string);
  }
  return out;
}
