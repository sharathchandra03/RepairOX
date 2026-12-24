import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { hasCompanyKeys, withOrg } from "@/lib/tenancy-server";

export const dynamic = "force-dynamic";

/* PUT /api/feature-visibility — upsert one or many feature visibility entries.
   Gated on permission administration (manage_roles) or the dedicated feature-
   visibility capability — configuring what roles can see IS a role-management
   concern.

   Body: { roleId, featureId, mode } — single update
     OR: { roleId, bulk: { [featureId]: mode } } — bulk update */
export async function PUT(req: Request) {
  const guard = await requirePermission(req, ["manage_roles", "settings_feature_visibility_manage"]);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, orgId } = guard;
  // Visibility rules belong to the caller's company (0158).
  const perCompany = await hasCompanyKeys(admin);
  const conflict = perCompany ? "organization_id,role_id,feature_id" : "role_id,feature_id";

  const body = await req.json();
  const { roleId, featureId, mode, bulk } = body;

  if (!roleId) return NextResponse.json({ ok: false, error: "Missing roleId." }, { status: 400 });

  if (bulk && typeof bulk === "object") {
    // Bulk upsert
    const rows = Object.entries(bulk)
      .filter(([, m]) => m !== "visible") // Only store non-default values
      .map(([fid, m]) => withOrg({ role_id: roleId, feature_id: fid, mode: m as string }, orgId, perCompany));

    // Delete any being set back to visible
    const toDelete = Object.entries(bulk)
      .filter(([, m]) => m === "visible")
      .map(([fid]) => fid);

    if (toDelete.length > 0) {
      let del = admin.from("feature_visibility")
        .delete()
        .eq("role_id", roleId)
        .in("feature_id", toDelete);
      if (perCompany) del = del.eq("organization_id", orgId);
      await del;
    }

    if (rows.length > 0) {
      const { error } = await admin.from("feature_visibility").upsert(rows, {
        onConflict: conflict,
      });
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }
  } else if (featureId && mode) {
    // Single upsert
    const { error } = await admin.from("feature_visibility").upsert(
      withOrg({ role_id: roleId, feature_id: featureId, mode }, orgId, perCompany),
      { onConflict: conflict }
    );
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  } else {
    return NextResponse.json({ ok: false, error: "Missing featureId/mode or bulk data." }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}

/* DELETE /api/feature-visibility — remove a visibility override (revert to "visible").
   Body: { roleId, featureId } */
export async function DELETE(req: Request) {
  const guard = await requirePermission(req, ["manage_roles", "settings_feature_visibility_manage"]);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, orgId } = guard;
  const { roleId, featureId } = await req.json();
  if (!roleId || !featureId) return NextResponse.json({ ok: false, error: "Missing roleId/featureId." }, { status: 400 });
  let del = admin.from("feature_visibility")
    .delete()
    .eq("role_id", roleId)
    .eq("feature_id", featureId);
  if (await hasCompanyKeys(admin)) del = del.eq("organization_id", orgId);
  await del;

  return NextResponse.json({ ok: true });
}
