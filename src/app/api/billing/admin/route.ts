import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { requirePlatformAdmin } from "@/lib/platform-server";
import { activatePlan } from "@/lib/billing-server";
export const dynamic = "force-dynamic";

/* POST /api/billing/admin — RepairOX platform staff only.
   Manual plan control for bank-transfer / offline customers and trial changes.
   body: { orgId, action: "activate" | "trial" | "downgrade", plan?, interval?, days? } */
export async function POST(req: Request) {
  // Platform staff = rows in platform_admins (0160), never a company role, so
  // no company owner can grant it to themselves. Before 0160 exists, the old
  // role check still applies.
  let admin;
  const platform = await requirePlatformAdmin(req);
  if (platform.ok) {
    admin = platform.admin;
  } else if (platform.status === 503) {
    const guard = await requirePermission(req, ["platform_admin"]);
    if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
    if (!["platform_owner", "developer_admin"].includes(guard.roleId)) {
      return NextResponse.json({ ok: false, error: "Platform staff only." }, { status: 403 });
    }
    admin = guard.admin;
  } else {
    return NextResponse.json({ ok: false, error: platform.error }, { status: platform.status });
  }
  const body = await req.json().catch(() => ({}));
  const orgId = String(body?.orgId ?? "");
  const days = Math.max(1, Math.min(3650, Number(body?.days ?? 30)));
  if (!orgId) return NextResponse.json({ ok: false, error: "orgId required." }, { status: 400 });
  const end = new Date(Date.now() + days * 86_400_000).toISOString();

  if (body.action === "activate") {
    const { data: plan } = await admin.from("plans").select("id").eq("id", String(body.plan ?? "")).maybeSingle();
    if (!plan) return NextResponse.json({ ok: false, error: "Unknown plan." }, { status: 400 });
    const { error } = await activatePlan(admin, orgId, {
      plan: plan.id as string, interval: body.interval === "yearly" ? "yearly" : "monthly", periodEnd: end, gateway: "manual",
    });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  } else if (body.action === "trial") {
    // An unknown plan id would read as "lapsed" and lock the company.
    const { data: trialPlan } = await admin.from("plans").select("id").eq("id", String(body.plan ?? "pro")).maybeSingle();
    if (!trialPlan || trialPlan.id === "free") return NextResponse.json({ ok: false, error: "Unknown plan." }, { status: 400 });
    const { error } = await admin.from("organizations").update({
      plan: trialPlan.id as string, subscription_status: "trialing", trial_ends_at: end,
    }).eq("id", orgId);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  } else if (body.action === "downgrade") {
    await admin.from("organizations").update({
      plan: "free", subscription_status: "active", current_period_end: null, trial_ends_at: null,
    }).eq("id", orgId);
  } else {
    return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
