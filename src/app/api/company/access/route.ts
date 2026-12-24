import { NextResponse } from "next/server";
import { requireUser } from "@/lib/account-security";
import { ADMIN_ROLES } from "@/lib/api-auth";
import { companyAccessState, hasCompanyLifecycle, isPlatformAdmin } from "@/lib/tenancy-server";
import { companyAccessMessage, daysUntil } from "@/lib/company-access";

export const dynamic = "force-dynamic";

/* GET /api/company/access — the signed-in user's company status, for the trial
   banner and the lock screen. Works even when the company is locked (that is
   the point), so it only needs a valid session. The DB write guard and
   requirePermission are the real enforcement; this only drives the UI. */
export async function GET(req: Request) {
  const guard = await requireUser(req);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user } = guard;

  const { data: staff } = await admin
    .from("staff").select("organization_id, role_id").eq("auth_user_id", user.id).maybeSingle();
  const orgId = (staff?.organization_id as string) ?? null;
  const platformAdmin = await isPlatformAdmin(admin, user.id);

  if (!orgId) {
    return NextResponse.json({ ok: true, state: "missing", message: companyAccessMessage("missing"), isPlatformAdmin: platformAdmin });
  }
  const state = await companyAccessState(admin, orgId);
  const lifecycle = await hasCompanyLifecycle(admin);
  const { data: org } = await admin
    .from("organizations")
    .select(lifecycle
      ? "name, plan, subscription_status, trial_ends_at, current_period_end, is_internal, suspended_reason"
      : "name, plan")
    .eq("id", orgId)
    .maybeSingle();
  const o = (org ?? {}) as Record<string, any>;
  let planName: string | null = null;
  if (o.plan) {
    const { data: plan } = await admin.from("plans").select("name").eq("id", o.plan).maybeSingle();
    planName = (plan?.name as string) ?? null;
  }
  const trialing = o.subscription_status === "trialing";
  return NextResponse.json({
    ok: true,
    state,
    message: companyAccessMessage(state),
    companyName: o.name ?? null,
    plan: o.plan ?? null,
    planName,
    subscriptionStatus: o.subscription_status ?? null,
    trialEndsAt: trialing ? o.trial_ends_at ?? null : null,
    trialDaysLeft: trialing ? daysUntil(o.trial_ends_at) : null,
    periodEndsAt: o.current_period_end ?? null,
    isInternal: !!o.is_internal || !lifecycle,
    suspendedReason: state === "suspended" ? o.suspended_reason ?? null : null,
    isOwner: ADMIN_ROLES.includes((staff?.role_id as string) ?? ""),
    isPlatformAdmin: platformAdmin,
  });
}
